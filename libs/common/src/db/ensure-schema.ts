import * as fs from 'fs';
import * as path from 'path';

export interface EnsureDrizzleSchemaOptions {
  serviceName: string;
  anchorTable: string;
  callerDir: string;
  query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
  migrate: (migrationsFolder: string) => Promise<void>;
}

function resolveMigrationsFolder(serviceName: string, callerDir: string): string | null {
  const candidates = [
    path.resolve(callerDir, '../../drizzle'),
    path.resolve(process.cwd(), 'apps', serviceName, 'drizzle'),
    path.resolve(process.cwd(), 'drizzle'),
  ];

  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

/**
 * Ensures database schema exists before seeding.
 * Runs Drizzle migrations on a fresh database or one managed via Drizzle migrations,
 * while safely skipping auto-migration if tables were created via `drizzle-kit push`.
 */
export async function ensureDrizzleSchema(options: EnsureDrizzleSchemaOptions): Promise<void> {
  const { serviceName, anchorTable, callerDir, query, migrate } = options;
  const migrationsFolder = resolveMigrationsFolder(serviceName, callerDir);

  if (!migrationsFolder) {
    console.warn(
      `⚠️ [${serviceName}] Drizzle migrations folder not found, skipping migration check.`,
    );
    return;
  }

  const tableCheck = await query(
    `SELECT to_regclass('public.${anchorTable}') AS anchor_table, to_regclass('drizzle.__drizzle_migrations') AS migrations_table`,
  );
  const row = tableCheck.rows[0] ?? {};
  const hasAnchorTable = Boolean(row.anchor_table);
  const hasMigrationsTable = Boolean(row.migrations_table);

  if (hasAnchorTable) {
    if (!hasMigrationsTable) {
      console.log(
        `ℹ️ [${serviceName}] Schema already exists without Drizzle migration history; skipping auto-migrate.`,
      );
      return;
    }

    const countResult = await query(
      `SELECT count(*)::int AS cnt FROM drizzle.__drizzle_migrations`,
    );
    const appliedCount = Number(countResult.rows[0]?.cnt ?? 0);
    if (appliedCount === 0) {
      console.log(
        `ℹ️ [${serviceName}] Schema already exists with empty Drizzle migration history; skipping auto-migrate.`,
      );
      return;
    }
  }

  console.log(`🗄️ [${serviceName}] Applying Drizzle migrations from ${migrationsFolder}...`);
  await migrate(migrationsFolder);
  console.log(`✅ [${serviceName}] Migrations are up to date.`);
}
