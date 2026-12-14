import 'dotenv/config';
import { eq, notInArray } from 'drizzle-orm';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { ensureDrizzleSchema } from '@t-amada/common';
import * as schema from './schema';
import { insurancePolicies } from './schema';
import { InsurancePlanType } from '../enums/insurance-plan-type.enum';

const LEGACY_TITLE_RENAMES: ReadonlyArray<{ from: string; to: string }> = [
  { from: 'Базовый медицинский полис', to: 'Базовая защита' },
  { from: 'Премиум Все Включено (Extended Shield)', to: 'Расширенная защита' },
];

async function seed() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not defined in environment variables');
  }

  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema });

  console.log('🌱 [insurance-service] Seeding initial insurance policies...');

  const initialPolicies = [
    {
      title: 'Базовая защита',
      planType: InsurancePlanType.BASIC,
      coverageAmount: '600000.00',
      coveredRisks: ['Врач и лекарства'],
      exclusions: 'Хронические заболевания, солнечные ожоги, алкогольное опьянение',
      price: '75.00',
    },
    {
      title: 'Расширенная защита',
      planType: InsurancePlanType.EXTENDED,
      coverageAmount: '1000000.00',
      coveredRisks: ['Врач и лекарства', 'Задержка рейса от 2 часов'],
      exclusions: 'Умышленные противоправные действия, военные действия',
      price: '90.00',
    },
  ];

  const targetTitles = initialPolicies.map((policy) => policy.title);

  try {
    await ensureDrizzleSchema({
      serviceName: 'insurance-service',
      anchorTable: 'insurance_policies',
      callerDir: __dirname,
      query: (sqlText) => pool.query(sqlText),
      migrate: (migrationsFolder) => migrate(db, { migrationsFolder }),
    });

    await db.transaction(async (tx) => {
      for (const { from, to } of LEGACY_TITLE_RENAMES) {
        const [existingTarget] = await tx
          .select({ id: insurancePolicies.id })
          .from(insurancePolicies)
          .where(eq(insurancePolicies.title, to))
          .limit(1);

        if (!existingTarget) {
          await tx
            .update(insurancePolicies)
            .set({ title: to })
            .where(eq(insurancePolicies.title, from));
        }
      }

      await tx.delete(insurancePolicies).where(notInArray(insurancePolicies.title, targetTitles));

      for (const policy of initialPolicies) {
        await tx
          .insert(insurancePolicies)
          .values(policy)
          .onConflictDoUpdate({
            target: insurancePolicies.title,
            set: {
              planType: policy.planType,
              coverageAmount: policy.coverageAmount,
              coveredRisks: policy.coveredRisks,
              exclusions: policy.exclusions,
              price: policy.price,
            },
          });
      }
    });
    console.log('✅ [insurance-service] Seeding completed successfully!');
  } finally {
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('❌ [insurance-service] Seeding failed:', err);
  process.exit(1);
});
