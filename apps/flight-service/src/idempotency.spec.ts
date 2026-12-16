import 'dotenv/config';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { AppService } from './app.service';
import * as schema from './db/schema';
import { flightBookings, flights, idempotencyKeys } from './db/schema';
import { CitiesSearchService } from './elasticsearch/cities-search.service';

const ZERO_CHAOS = {
  config: {
    priceChangeProbability: 0,
    errorProbability: 0,
    priceDeltaMinPercent: 5,
    priceDeltaMaxPercent: 15,
  },
};

describe('flight-service booking idempotency (PostgreSQL integration)', () => {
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

  async function createTestFlight(availableSeats = 5): Promise<string> {
    const id = randomUUID();
    const flightNumber = `TEST-${id.slice(0, 8).toUpperCase()}`;
    await db.insert(flights).values({
      id,
      flightNumber,
      airlineCode: 'SU',
      airlineName: 'Test Airlines',
      departureCity: 'Москва',
      arrivalCity: 'Сочи',
      departureAirport: 'SVO',
      arrivalAirport: 'AER',
      departureTime: new Date(Date.now() + 86_400_000),
      arrivalTime: new Date(Date.now() + 90_000_000),
      availableSeats,
      price: '10000.00',
    });
    createdFlightIds.push(id);
    return id;
  }

  it('replays sequential POST /book with same Idempotency-Key without double-deducting quota', async () => {
    const flightId = await createTestFlight(5);
    const key = `seq-${randomUUID()}`;
    createdKeys.push(key);

    const dto = {
      resourceId: flightId,
      bookingReference: `step-${randomUUID()}`,
      adultsCount: 2,
      childrenCount: 0,
      infantsCount: 0,
    };

    const first = await service.bookFlight(dto, key, ZERO_CHAOS);
    const second = await service.bookFlight(dto, key, ZERO_CHAOS);

    assert.equal(second.id, first.id);
    assert.equal(second.bookingReference, first.bookingReference);

    const [flightRow] = await db.select().from(flights).where(eq(flights.id, flightId));
    assert.equal(flightRow.availableSeats, 3);

    const bookingRows = await db
      .select()
      .from(flightBookings)
      .where(eq(flightBookings.flightId, flightId));
    assert.equal(bookingRows.length, 1);
  });

  it('handles concurrent Promise.all POST /book with same Idempotency-Key safely', async () => {
    const flightId = await createTestFlight(5);
    const key = `race-${randomUUID()}`;
    createdKeys.push(key);

    const dto = {
      resourceId: flightId,
      bookingReference: `step-${randomUUID()}`,
      adultsCount: 2,
      childrenCount: 0,
      infantsCount: 0,
    };

    const [first, second] = await Promise.all([
      service.bookFlight(dto, key, ZERO_CHAOS),
      service.bookFlight(dto, key, ZERO_CHAOS),
    ]);

    assert.equal(first.id, second.id);

    const [flightRow] = await db.select().from(flights).where(eq(flights.id, flightId));
    assert.equal(flightRow.availableSeats, 3);

    const bookingRows = await db
      .select()
      .from(flightBookings)
      .where(eq(flightBookings.flightId, flightId));
    assert.equal(bookingRows.length, 1);
  });

  it('throws 409 Conflict when same Idempotency-Key is reused with different payload', async () => {
    const flightId = await createTestFlight(5);
    const key = `mismatch-${randomUUID()}`;
    createdKeys.push(key);
    const bookingReference = `step-${randomUUID()}`;

    await service.bookFlight(
      {
        resourceId: flightId,
        bookingReference,
        adultsCount: 1,
      },
      key,
      ZERO_CHAOS,
    );

    await assert.rejects(
      () =>
        service.bookFlight(
          {
            resourceId: flightId,
            bookingReference,
            adultsCount: 2,
          },
          key,
          ZERO_CHAOS,
        ),
      (err: unknown) =>
        err instanceof Error &&
        err.name === 'ConflictException' &&
        (err as { getStatus?: () => number }).getStatus?.() === 409,
    );
  });

  it('does not cache errors (409/404) and allows retry with same Idempotency-Key after quota restore', async () => {
    const flightId = await createTestFlight(0);
    const key = `retry-${randomUUID()}`;
    createdKeys.push(key);

    const dto = {
      resourceId: flightId,
      bookingReference: `step-${randomUUID()}`,
      adultsCount: 1,
    };

    await assert.rejects(() => service.bookFlight(dto, key, ZERO_CHAOS), ConflictException);

    const missingKey = `notfound-${randomUUID()}`;
    createdKeys.push(missingKey);
    await assert.rejects(
      () =>
        service.bookFlight(
          {
            resourceId: randomUUID(),
            bookingReference: `step-${randomUUID()}`,
            adultsCount: 1,
          },
          missingKey,
          ZERO_CHAOS,
        ),
      NotFoundException,
    );

    const cachedAfterError = await db
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.key, key));
    assert.equal(cachedAfterError.length, 0);

    await db.update(flights).set({ availableSeats: 2 }).where(eq(flights.id, flightId));

    const retried = await service.bookFlight(dto, key, ZERO_CHAOS);
    assert.equal(retried.bookingReference, dto.bookingReference);

    const [flightRow] = await db.select().from(flights).where(eq(flights.id, flightId));
    assert.equal(flightRow.availableSeats, 1);
  });

  it('allows same bookingReference with different Idempotency-Key (resource replacement)', async () => {
    const flightId1 = await createTestFlight(5);
    const flightId2 = await createTestFlight(5);
    const sharedBookingReference = `step-${randomUUID()}`;
    const key1 = `epoch1-${randomUUID()}`;
    const key2 = `epoch2-${randomUUID()}`;
    createdKeys.push(key1, key2);

    const first = await service.bookFlight(
      { resourceId: flightId1, bookingReference: sharedBookingReference, adultsCount: 1 },
      key1,
      ZERO_CHAOS,
    );
    const second = await service.bookFlight(
      { resourceId: flightId2, bookingReference: sharedBookingReference, adultsCount: 1 },
      key2,
      ZERO_CHAOS,
    );

    assert.notEqual(first.id, second.id);
    assert.equal(first.bookingReference, sharedBookingReference);
    assert.equal(second.bookingReference, sharedBookingReference);
  });
});
