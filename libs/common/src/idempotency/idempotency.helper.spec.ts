import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  computeRequestHash,
  executeIdempotent,
  extractIdempotencyKey,
  IdempotencyRecord,
  IdempotencyStore,
} from './idempotency.helper';

describe('idempotency.helper', () => {
  describe('extractIdempotencyKey', () => {
    it('returns undefined when header is missing or blank', () => {
      assert.equal(extractIdempotencyKey(undefined), undefined);
      assert.equal(extractIdempotencyKey({}), undefined);
      assert.equal(extractIdempotencyKey({ 'idempotency-key': '   ' }), undefined);
    });

    it('extracts and trims case-insensitive header', () => {
      assert.equal(extractIdempotencyKey({ 'idempotency-key': '  key-123  ' }), 'key-123');
      assert.equal(extractIdempotencyKey({ 'Idempotency-Key': 'key-456' }), 'key-456');
      assert.equal(extractIdempotencyKey({ 'idempotency-key': ['key-arr', 'ignored'] }), 'key-arr');
    });

    it('throws BadRequestException when key exceeds 100 characters', () => {
      const longKey = 'a'.repeat(101);
      assert.throws(
        () => extractIdempotencyKey({ 'idempotency-key': longKey }),
        BadRequestException,
      );
    });
  });

  describe('computeRequestHash', () => {
    it('produces a 64-char SHA-256 hex digest independent of object key order', () => {
      const hash1 = computeRequestHash({
        b: 2,
        a: 1,
        nested: { y: 'hello', x: [1, 2, 3] },
        ignored: undefined,
      });
      const hash2 = computeRequestHash({
        a: 1,
        nested: { x: [1, 2, 3], y: 'hello' },
        b: 2,
      });

      assert.equal(hash1.length, 64);
      assert.equal(hash1, hash2);
    });

    it('produces different hashes for different payloads', () => {
      const hash1 = computeRequestHash({ resourceId: 'r1', passengersCount: 1 });
      const hash2 = computeRequestHash({ resourceId: 'r1', passengersCount: 2 });
      assert.notEqual(hash1, hash2);
    });
  });

  describe('executeIdempotent', () => {
    function createInMemoryStore(): {
      store: IdempotencyStore;
      records: Map<string, IdempotencyRecord>;
    } {
      const records = new Map<string, IdempotencyRecord>();
      const store: IdempotencyStore = {
        async acquire(key, requestHash) {
          const existing = records.get(key);
          if (existing) {
            return existing;
          }
          records.set(key, { key, requestHash, responseStatus: 200, responseBody: {} });
          return null;
        },
        async save(key, responseStatus, responseBody) {
          const existing = records.get(key);
          if (existing) {
            existing.responseStatus = responseStatus;
            existing.responseBody = responseBody;
          }
        },
      };
      return { store, records };
    }

    it('executes directly without caching when idempotencyKey is omitted', async () => {
      const { store, records } = createInMemoryStore();
      let calls = 0;

      const res1 = await executeIdempotent({
        payload: { a: 1 },
        store,
        execute: async () => ({ id: `booking-${++calls}` }),
      });
      const res2 = await executeIdempotent({
        payload: { a: 1 },
        store,
        execute: async () => ({ id: `booking-${++calls}` }),
      });

      assert.equal(res1.replayed, false);
      assert.equal(res2.replayed, false);
      assert.equal(res1.response.id, 'booking-1');
      assert.equal(res2.response.id, 'booking-2');
      assert.equal(records.size, 0);
    });

    it('caches and replays response for identical key and payload', async () => {
      const { store } = createInMemoryStore();
      let calls = 0;

      const first = await executeIdempotent({
        idempotencyKey: 'idem-1',
        payload: { resourceId: 'r1', count: 2 },
        store,
        execute: async () => ({ id: `booking-${++calls}` }),
      });
      const second = await executeIdempotent({
        idempotencyKey: 'idem-1',
        payload: { count: 2, resourceId: 'r1' },
        store,
        execute: async () => ({ id: `booking-${++calls}` }),
      });

      assert.equal(first.replayed, false);
      assert.equal(second.replayed, true);
      assert.deepEqual(second.response, first.response);
      assert.equal(calls, 1);
    });

    it('throws ConflictException when key is reused with different payload', async () => {
      const { store } = createInMemoryStore();

      await executeIdempotent({
        idempotencyKey: 'idem-2',
        payload: { resourceId: 'r1', count: 1 },
        store,
        execute: async () => ({ id: 'booking-1' }),
      });

      await assert.rejects(
        () =>
          executeIdempotent({
            idempotencyKey: 'idem-2',
            payload: { resourceId: 'r1', count: 2 },
            store,
            execute: async () => ({ id: 'booking-2' }),
          }),
        ConflictException,
      );
    });
  });
});
