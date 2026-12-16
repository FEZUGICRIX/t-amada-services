import 'dotenv/config';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { AppService } from './app.service';
import * as schema from './db/schema';
import { flightBookings, flights, idempotencyKeys } from './db/schema';
import { CitiesSearchService } from './elasticsearch/cities-search.service';

describe('flight-service booking price & instability simulation (PostgreSQL integration)', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let service: AppService;
  const createdFlightIds: string[] = [];
  const createdKeys: string[] = [];

  before(() => {
    const connectionString = process.env.DATABASE_URL;
    assert.ok(connectionString, 'DATABASE_URL must be defined for integration tests');
    pool = new Pool({ connectionString });
    db = drizzle(pool, { schema });
    service = new AppService(db, {} as CitiesSearchService);
  });

  after(async () => {
    if (createdKeys.length > 0) {
      await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, createdKeys));
    }
    if (createdFlightIds.length > 0) {
      await db.delete(flights).where(inArray(flights.id, createdFlightIds));
    }
    await pool.end();
  });

  async function createTestFlight(price = '10000.00', availableSeats = 5): Promise<string> {
    const id = randomUUID();
    await db.insert(flights).values({
      id,
      flightNumber: `CHAOS-${id.slice(0, 8).toUpperCase()}`,
      airlineCode: 'SU',
      airlineName: 'Test Airlines',
      departureCity: 'Москва',
      arrivalCity: 'Сочи',
      departureAirport: 'SVO',
      arrivalAirport: 'AER',
      departureTime: new Date(Date.now() + 86_400_000),
      arrivalTime: new Date(Date.now() + 90_000_000),
      availableSeats,
      price,
    });
    createdFlightIds.push(id);
    return id;
  }

  it('returns exact calculated price and priceChanged=false when probabilities are 0', async () => {
    const flightId = await createTestFlight('10000.00', 5);
    const result = await service.bookFlight(
      {
        resourceId: flightId,
        bookingReference: `ref-${randomUUID()}`,
        adultsCount: 1,
        childrenCount: 1,
      },
      undefined,
      {
        config: {
          priceChangeProbability: 0,
          errorProbability: 0,
          priceDeltaMinPercent: 5,
          priceDeltaMaxPercent: 15,
        },
      },
    );

    // 1 * 10000 + 1 * 10000 * 0.7 = 17000.00
    assert.equal(result.price, '17000.00');
    assert.equal(result.priceChanged, false);
    assert.equal(result.status, 'CONFIRMED');
  });

  it('simulates PRICE_UP and PRICE_DOWN and caches changed price under Idempotency-Key', async () => {
    const flightId = await createTestFlight('10000.00', 10);
    const upKey = `up-${randomUUID()}`;
    const downKey = `down-${randomUUID()}`;
    createdKeys.push(upKey, downKey);

    const priceOnlyConfig = {
      priceChangeProbability: 1,
      errorProbability: 0,
      priceDeltaMinPercent: 10,
      priceDeltaMaxPercent: 10,
    };

    // roll=0.1 -> PRICE_CHANGE, direction=0.1 -> +1 (10% up -> 11000.00)
    const upCalls = [0.1, 0.1, 0.5];
    let upIdx = 0;
    const upDto = {
      resourceId: flightId,
      bookingReference: `ref-${randomUUID()}`,
      adultsCount: 1,
    };
    const upResult = await service.bookFlight(upDto, upKey, {
      config: priceOnlyConfig,
      rng: () => upCalls[upIdx++],
    });
    assert.equal(upResult.price, '11000.00');
    assert.equal(upResult.priceChanged, true);

    // Replay with same Idempotency-Key must return exact same changed price without re-rolling
    const replayed = await service.bookFlight(upDto, upKey, {
      config: {
        priceChangeProbability: 0,
        errorProbability: 1,
        priceDeltaMinPercent: 5,
        priceDeltaMaxPercent: 15,
      },
    });
    assert.equal(replayed.id, upResult.id);
    assert.equal(replayed.price, '11000.00');
    assert.equal(replayed.priceChanged, true);

    // roll=0.1 -> PRICE_CHANGE, direction=0.9 -> -1 (10% down -> 9000.00)
    const downCalls = [0.1, 0.9, 0.5];
    let downIdx = 0;
    const downResult = await service.bookFlight(
      {
        resourceId: flightId,
        bookingReference: `ref-${randomUUID()}`,
        adultsCount: 1,
      },
      downKey,
      {
        config: priceOnlyConfig,
        rng: () => downCalls[downIdx++],
      },
    );
    assert.equal(downResult.price, '9000.00');
    assert.equal(downResult.priceChanged, true);
  });

  it('throws simulated error before quota deduction, does not cache key, and allows retry', async () => {
    const flightId = await createTestFlight('10000.00', 5);
    const key = `err-${randomUUID()}`;
    createdKeys.push(key);
    const dto = {
      resourceId: flightId,
      bookingReference: `ref-${randomUUID()}`,
      adultsCount: 2,
    };

    const errorCalls = [0.05, 0.2]; // roll < 1.0 -> ERROR, < 0.5 -> 409 Conflict
    let idx = 0;
    await assert.rejects(
      () =>
        service.bookFlight(dto, key, {
          config: {
            priceChangeProbability: 0,
            errorProbability: 1,
            priceDeltaMinPercent: 5,
            priceDeltaMaxPercent: 15,
          },
          rng: () => errorCalls[idx++],
        }),
      (err: unknown) => err instanceof Error && err.name === 'ConflictException',
    );

    const [flightAfterErr] = await db.select().from(flights).where(eq(flights.id, flightId));
    assert.equal(flightAfterErr.availableSeats, 5);

    const bookingsAfterErr = await db
      .select()
      .from(flightBookings)
      .where(eq(flightBookings.flightId, flightId));
    assert.equal(bookingsAfterErr.length, 0);

    const keysAfterErr = await db
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.key, key));
    assert.equal(keysAfterErr.length, 0);

    // Retry with same Idempotency-Key succeeds
    const retried = await service.bookFlight(dto, key, {
      config: {
        priceChangeProbability: 0,
        errorProbability: 0,
        priceDeltaMinPercent: 5,
        priceDeltaMaxPercent: 15,
      },
    });
    assert.equal(retried.price, '20000.00');
    assert.equal(retried.priceChanged, false);
  });
});
