import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { ensureDrizzleSchema } from '@t-amada/common';
import * as schema from './schema';
import { insurancePolicies } from './schema';
import { InsurancePlanType } from '../enums/insurance-plan-type.enum';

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
      title: 'Базовый медицинский полис',
      planType: InsurancePlanType.BASIC,
      coverageAmount: '2000000.00',
      coveredRisks: [
        'Экстренная медицинская помощь',
        'Амбулаторное лечение',
        'Медикаменты по назначению врача',
        'Медицинская транспортировка',
      ],
      exclusions: 'Хронические заболевания, солнечные ожоги, алкогольное опьянение',
      price: '75.00',
    },
    {
      title: 'Стандартная защита туриста',
      planType: InsurancePlanType.BASIC,
      coverageAmount: '3500000.00',
      coveredRisks: [
        'Экстренная медицинская помощь',
        'Амбулаторное и стационарное лечение',
        'Экстренная стоматология',
        'Медицинская эвакуация',
      ],
      exclusions: 'Хронические заболевания, экстремальные виды спорта без дополнительной опции',
      price: '75.00',
    },
    {
      title: 'Премиум Все Включено (Extended Shield)',
      planType: InsurancePlanType.EXTENDED,
      coverageAmount: '6000000.00',
      coveredRisks: [
        'Экстренная медицинская помощь в клиниках высшей категории',
        'Полная оплата медикаментов и высокотехнологичных обследований',
        'Экстренная стоматология до $1000',
        'Задержка и отмена рейса',
        'Утрата документов',
        'Юридическая поддержка за рубежом',
        'Досрочное возвращение близких родственников',
      ],
      exclusions: 'Умышленные противоправные действия, военные действия',
      price: '90.00',
    },
    {
      title: 'Экстрим & Активный спорт (Extended)',
      planType: InsurancePlanType.EXTENDED,
      coverageAmount: '5000000.00',
      coveredRisks: [
        'Экстренная медицинская помощь при спортивных травмах',
        'Поисково-спасательные операции и эвакуация вертолетом',
        'Горнолыжный спорт, сноубординг, трекинг и дайвинг',
        'Эвакуация и репатриация',
      ],
      exclusions: 'Профессиональные соревнования без персональной спортивной лицензии',
      price: '90.00',
    },
  ];

  try {
    await ensureDrizzleSchema({
      serviceName: 'insurance-service',
      anchorTable: 'insurance_policies',
      callerDir: __dirname,
      query: (sqlText) => pool.query(sqlText),
      migrate: (migrationsFolder) => migrate(db, { migrationsFolder }),
    });

    const [existingRenamed] = await db
      .select({ id: insurancePolicies.id })
      .from(insurancePolicies)
      .where(eq(insurancePolicies.title, 'Стандартная защита туриста'))
      .limit(1);

    if (existingRenamed) {
      await db
        .delete(insurancePolicies)
        .where(eq(insurancePolicies.title, 'Стандартная защита туриста и багажа'));
    } else {
      await db
        .update(insurancePolicies)
        .set({ title: 'Стандартная защита туриста' })
        .where(eq(insurancePolicies.title, 'Стандартная защита туриста и багажа'));
    }

    for (const policy of initialPolicies) {
      await db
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
    console.log('✅ [insurance-service] Seeding completed successfully!');
  } finally {
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('❌ [insurance-service] Seeding failed:', err);
  process.exit(1);
});
