import 'dotenv/config';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { ensureDrizzleSchema } from '@t-amada/common';
import * as schema from './schema';
import { vehicles, type NewVehicle } from './schema';

interface CityTransferConfig {
  city: string;
  baseMultiplier: number;
}

const TRANSFER_CITIES: CityTransferConfig[] = [
  { city: 'Сочи', baseMultiplier: 1.0 },
  { city: 'Москва', baseMultiplier: 1.35 },
  { city: 'Санкт-Петербург', baseMultiplier: 1.2 },
  { city: 'Екатеринбург', baseMultiplier: 0.9 },
  { city: 'Калининград', baseMultiplier: 0.95 },
  { city: 'Тюмень', baseMultiplier: 0.9 },
  { city: 'Казань', baseMultiplier: 0.95 },
];

function formatPrice(base: number, multiplier: number): string {
  const rounded = Math.round((base * multiplier) / 50) * 50;
  return rounded.toFixed(2);
}

function buildCityVehicles(cfg: CityTransferConfig): NewVehicle[] {
  const m = cfg.baseMultiplier;
  return [
    {
      model: 'Skoda Octavia (Standard)',
      city: cfg.city,
      vehicleClass: 'STANDARD',
      vehicleTypeName: 'Седан',
      capacity: 4,
      maxPassengers: 4,
      baggageCapacityInfo: '2 больших чемодана',
      transferRouteType: 'ONE_WAY',
      price: formatPrice(1500, m),
    },
    {
      model: 'Toyota Camry (Comfort+)',
      city: cfg.city,
      vehicleClass: 'STANDARD',
      vehicleTypeName: 'Седан',
      capacity: 4,
      maxPassengers: 4,
      baggageCapacityInfo: '3 чемодана, просторный салон',
      transferRouteType: 'ONE_WAY',
      price: formatPrice(2200, m),
    },
    {
      model: 'Skoda Octavia (Standard)',
      city: cfg.city,
      vehicleClass: 'STANDARD',
      vehicleTypeName: 'Седан',
      capacity: 4,
      maxPassengers: 4,
      baggageCapacityInfo: '2 больших чемодана',
      transferRouteType: 'ROUND_TRIP',
      price: formatPrice(2800, m),
    },
    {
      model: 'Mercedes-Benz E-Class (Business)',
      city: cfg.city,
      vehicleClass: 'STANDARD',
      vehicleTypeName: 'Премиум-седан',
      capacity: 3,
      maxPassengers: 3,
      baggageCapacityInfo: '2 места багажа + ручная кладь',
      transferRouteType: 'ROUND_TRIP',
      price: formatPrice(3800, m),
    },
    {
      model: 'Hyundai H-1 (Family Minivan)',
      city: cfg.city,
      vehicleClass: 'MINIVAN',
      vehicleTypeName: 'Минивэн',
      capacity: 7,
      maxPassengers: 7,
      baggageCapacityInfo: 'до 6 чемоданов, детские кресла по запросу',
      transferRouteType: 'ONE_WAY',
      price: formatPrice(3000, m),
    },
    {
      model: 'Mercedes-Benz V-Class (VIP Minivan)',
      city: cfg.city,
      vehicleClass: 'MINIVAN',
      vehicleTypeName: 'Минивэн',
      capacity: 6,
      maxPassengers: 6,
      baggageCapacityInfo: 'увеличенный багажник, 6 мест багажа',
      transferRouteType: 'ONE_WAY',
      price: formatPrice(5600, m),
    },
    {
      model: 'Hyundai H-1 (Family Minivan)',
      city: cfg.city,
      vehicleClass: 'MINIVAN',
      vehicleTypeName: 'Минивэн',
      capacity: 7,
      maxPassengers: 7,
      baggageCapacityInfo: 'до 6 чемоданов, детские кресла по запросу',
      transferRouteType: 'ROUND_TRIP',
      price: formatPrice(5400, m),
    },
    {
      model: 'Mercedes-Benz V-Class (VIP Minivan)',
      city: cfg.city,
      vehicleClass: 'MINIVAN',
      vehicleTypeName: 'Минивэн',
      capacity: 6,
      maxPassengers: 6,
      baggageCapacityInfo: 'увеличенный багажник, 6 мест багажа',
      transferRouteType: 'ROUND_TRIP',
      price: formatPrice(9800, m),
    },
  ];
}

async function seed() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not defined in environment variables');
  }

  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema });

  const initialVehicles = TRANSFER_CITIES.flatMap(buildCityVehicles);

  console.log(
    `🌱 [transfer-service] Seeding ${initialVehicles.length} vehicles across ${TRANSFER_CITIES.length} cities...`,
  );

  try {
    await ensureDrizzleSchema({
      serviceName: 'transfer-service',
      anchorTable: 'vehicles',
      callerDir: __dirname,
      query: (sqlText) => pool.query(sqlText),
      migrate: (migrationsFolder) => migrate(db, { migrationsFolder }),
    });

    for (const vehicle of initialVehicles) {
      await db
        .insert(vehicles)
        .values(vehicle)
        .onConflictDoUpdate({
          target: [vehicles.model, vehicles.city, vehicles.transferRouteType],
          set: {
            vehicleClass: vehicle.vehicleClass,
            vehicleTypeName: vehicle.vehicleTypeName,
            capacity: vehicle.capacity,
            maxPassengers: vehicle.maxPassengers,
            baggageCapacityInfo: vehicle.baggageCapacityInfo,
            price: vehicle.price,
          },
        });
    }
    console.log('✅ [transfer-service] Seeding completed successfully!');
  } finally {
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('❌ [transfer-service] Seeding failed:', err);
  process.exit(1);
});
