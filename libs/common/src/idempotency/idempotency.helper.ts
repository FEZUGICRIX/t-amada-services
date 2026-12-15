import { BadRequestException, ConflictException } from '@nestjs/common';
import { createHash } from 'crypto';

export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
export const MAX_IDEMPOTENCY_KEY_LENGTH = 100;

export interface IdempotencyRecord {
  key: string;
  requestHash: string;
  responseStatus: number;
  responseBody: unknown;
}

export interface IdempotencyStore {
  /**
   * Attempts to acquire the idempotency key inside the current DB transaction.
   * Returns `null` if the key was newly acquired by this transaction,
   * or the existing committed `IdempotencyRecord` if another transaction already completed it.
   */
  acquire(key: string, requestHash: string): Promise<IdempotencyRecord | null>;

  /**
   * Persists the final response status and body for the acquired idempotency key
   * before the DB transaction commits.
   */
  save(key: string, responseStatus: number, responseBody: unknown): Promise<void>;
}

export interface ExecuteIdempotentOptions<T> {
  idempotencyKey?: string;
  payload: unknown;
  store: IdempotencyStore;
  execute: () => Promise<T>;
}

export interface ExecuteIdempotentResult<T> {
  response: T;
  replayed: boolean;
}

/**
 * Extracts and validates the `Idempotency-Key` header from HTTP request headers.
 * Returns `undefined` when the header is absent or empty.
 */
export function extractIdempotencyKey(
  headers: Record<string, string | string[] | undefined> | undefined,
): string | undefined {
  if (!headers) {
    return undefined;
  }

  const rawValue = headers['idempotency-key'] ?? headers[IDEMPOTENCY_KEY_HEADER];
  if (rawValue === undefined) {
    return undefined;
  }

  const value = Array.isArray(rawValue) ? rawValue[0] : rawValue;
  if (typeof value !== 'string') {
    throw new BadRequestException('Idempotency-Key header must be a string');
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  if (trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new BadRequestException(
      `Idempotency-Key header must not exceed ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
    );
  }

  return trimmed;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }

  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }

  return value;
}

/**
 * Computes a deterministic SHA-256 hex digest (64 chars) of the normalized request payload.
 */
export function computeRequestHash(payload: unknown): string {
  const canonicalJson = JSON.stringify(canonicalizeValue(payload));
  return createHash('sha256').update(canonicalJson).digest('hex');
}

/**
 * Executes a booking operation with idempotency protection inside an active DB transaction.
 * When `idempotencyKey` is omitted, executes directly without caching.
 */
export async function executeIdempotent<T>(
  options: ExecuteIdempotentOptions<T>,
): Promise<ExecuteIdempotentResult<T>> {
  const { idempotencyKey, payload, store, execute } = options;

  if (!idempotencyKey) {
    const response = await execute();
    return { response, replayed: false };
  }

  const requestHash = computeRequestHash(payload);
  const existing = await store.acquire(idempotencyKey, requestHash);

  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new ConflictException(
        'Idempotency-Key was already used with a different request payload',
      );
    }

    return {
      response: existing.responseBody as T,
      replayed: true,
    };
  }

  const response = await execute();
  const serializableBody = JSON.parse(JSON.stringify(response)) as T;
  await store.save(idempotencyKey, 200, serializableBody);

  return {
    response,
    replayed: false,
  };
}

/**
 * Creates a Drizzle-backed IdempotencyStore scoped to an active transaction.
 */
export function createDrizzleIdempotencyStore(
  tx: any,
  table: any,
  eq: (col: any, val: any) => any,
): IdempotencyStore {
  return {
    async acquire(key: string, requestHash: string): Promise<IdempotencyRecord | null> {
      const inserted = await tx
        .insert(table)
        .values({
          key,
          requestHash,
          responseStatus: 200,
          responseBody: {},
        })
        .onConflictDoNothing({ target: table.key })
        .returning({ key: table.key });

      if (inserted.length > 0) {
        return null;
      }

      const [existing] = await tx
        .select({
          key: table.key,
          requestHash: table.requestHash,
          responseStatus: table.responseStatus,
          responseBody: table.responseBody,
        })
        .from(table)
        .where(eq(table.key, key))
        .limit(1);

      return existing ?? null;
    },

    async save(key: string, responseStatus: number, responseBody: unknown): Promise<void> {
      await tx.update(table).set({ responseStatus, responseBody }).where(eq(table.key, key));
    },
  };
}
