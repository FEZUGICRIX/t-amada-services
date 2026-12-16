import { ConflictException, InternalServerErrorException, Logger } from '@nestjs/common';

export interface BookingChaosConfig {
  priceChangeProbability: number;
  errorProbability: number;
  priceDeltaMinPercent: number;
  priceDeltaMaxPercent: number;
}

export interface BookingChaosOptions {
  config?: BookingChaosConfig;
  rng?: () => number;
}

export type BookingChaosOutcome = 'NONE' | 'ERROR' | 'PRICE_UP' | 'PRICE_DOWN';

export interface SimulatedPriceResult {
  price: string;
  priceChanged: boolean;
  outcome: 'NONE' | 'PRICE_UP' | 'PRICE_DOWN';
}

const DEFAULT_PRICE_CHANGE_PROBABILITY = 0.1;
const DEFAULT_ERROR_PROBABILITY = 0.1;
const DEFAULT_DELTA_MIN_PERCENT = 5;
const DEFAULT_DELTA_MAX_PERCENT = 15;

function parseNumberEnv(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function readBookingChaosConfig(
  env: Record<string, unknown> = process.env,
): BookingChaosConfig {
  return {
    priceChangeProbability: parseNumberEnv(
      env.BOOKING_PRICE_CHANGE_PROBABILITY,
      DEFAULT_PRICE_CHANGE_PROBABILITY,
    ),
    errorProbability: parseNumberEnv(env.BOOKING_ERROR_PROBABILITY, DEFAULT_ERROR_PROBABILITY),
    priceDeltaMinPercent: parseNumberEnv(
      env.BOOKING_PRICE_DELTA_MIN_PERCENT,
      DEFAULT_DELTA_MIN_PERCENT,
    ),
    priceDeltaMaxPercent: parseNumberEnv(
      env.BOOKING_PRICE_DELTA_MAX_PERCENT,
      DEFAULT_DELTA_MAX_PERCENT,
    ),
  };
}

export function rollBookingChaos(
  config: BookingChaosConfig,
  rng: () => number = Math.random,
): 'NONE' | 'ERROR' | 'PRICE_CHANGE' {
  const roll = rng();
  if (roll < config.errorProbability) {
    return 'ERROR';
  }
  if (roll < config.errorProbability + config.priceChangeProbability) {
    return 'PRICE_CHANGE';
  }
  return 'NONE';
}

export function throwSimulatedBookingError(params: {
  serviceName: string;
  bookingReference: string;
  logger?: Logger;
  rng?: () => number;
}): never {
  const { serviceName, bookingReference, logger, rng = Math.random } = params;
  const useConflict = rng() < 0.5;

  logger?.warn(
    `[BookingChaos] service=${serviceName} bookingReference=${bookingReference} outcome=ERROR status=${useConflict ? 409 : 500} oldPrice=n/a newPrice=n/a`,
  );

  if (useConflict) {
    throw new ConflictException('Simulated supplier conflict: resource is no longer available');
  }

  throw new InternalServerErrorException('Simulated supplier temporary error');
}

export function computeSimulatedPrice(params: {
  basePrice: number;
  serviceName: string;
  bookingReference: string;
  config: BookingChaosConfig;
  logger?: Logger;
  rng?: () => number;
  shouldChangePrice: boolean;
}): SimulatedPriceResult {
  const {
    basePrice,
    serviceName,
    bookingReference,
    config,
    logger,
    rng = Math.random,
    shouldChangePrice,
  } = params;

  const baseRounded = Math.max(0.01, Math.round(basePrice * 100) / 100);

  if (!shouldChangePrice) {
    return {
      price: baseRounded.toFixed(2),
      priceChanged: false,
      outcome: 'NONE',
    };
  }

  const minPercent = Math.min(config.priceDeltaMinPercent, config.priceDeltaMaxPercent);
  const maxPercent = Math.max(config.priceDeltaMinPercent, config.priceDeltaMaxPercent);
  const direction = rng() < 0.5 ? 1 : -1;
  const deltaPercent = minPercent + rng() * (maxPercent - minPercent);
  const factor = 1 + (direction * deltaPercent) / 100;

  let newPrice = Math.round(baseRounded * factor * 100) / 100;
  if (newPrice <= 0) {
    newPrice = 0.01;
  }

  if (newPrice === baseRounded) {
    newPrice =
      direction > 0
        ? Math.round((baseRounded + 0.01) * 100) / 100
        : baseRounded > 0.01
          ? Math.round((baseRounded - 0.01) * 100) / 100
          : 0.02;
  }

  const outcome: 'PRICE_UP' | 'PRICE_DOWN' = newPrice > baseRounded ? 'PRICE_UP' : 'PRICE_DOWN';

  logger?.warn(
    `[BookingChaos] service=${serviceName} bookingReference=${bookingReference} outcome=${outcome} oldPrice=${baseRounded.toFixed(2)} newPrice=${newPrice.toFixed(2)}`,
  );

  return {
    price: newPrice.toFixed(2),
    priceChanged: true,
    outcome,
  };
}
