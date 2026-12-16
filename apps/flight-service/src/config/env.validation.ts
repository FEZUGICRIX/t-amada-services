import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3001),
  SERVICE_NAME: z.string().default('flight-service'),
  API_PREFIX: z.string().default('api/v1/flight'),
  DATABASE_URL: z.string().url(),
  ELASTICSEARCH_URL: z.string().url().default('http://localhost:9200'),
  BOOKING_PRICE_CHANGE_PROBABILITY: z.coerce.number().min(0).max(1).default(0.1),
  BOOKING_ERROR_PROBABILITY: z.coerce.number().min(0).max(1).default(0.1),
  BOOKING_PRICE_DELTA_MIN_PERCENT: z.coerce.number().min(0).max(100).default(5),
  BOOKING_PRICE_DELTA_MAX_PERCENT: z.coerce.number().min(0).max(100).default(15),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>) {
  const result = envSchema.safeParse(config);

  if (!result.success) {
    const formattedErrors = JSON.stringify(result.error.format(), null, 2);
    throw new Error(`Environment validation failed for flight-service:\n${formattedErrors}`);
  }

  return {
    ...config,
    ...result.data,
  };
}
