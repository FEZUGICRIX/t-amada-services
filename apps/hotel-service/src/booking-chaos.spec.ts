import 'dotenv/config';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { AppService } from './app.service';
import * as schema from './db/schema';
import { hotelBookings, hotelRooms, hotels, idempotencyKeys } from './db/schema';
import { HotelsSearchService } from './elasticsearch/hotels-search.service';

describe('hotel-service booking price & instability simulation (PostgreSQL integration)', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let service: AppService;
  const createdHotelIds: string[] = [];
  const createdKeys: string[] = [];

  before(() => {
    const connectionString = process.env.DATABASE_URL;
    assert.ok(connectionString, 'DATABASE_URL must be defined for integration tests');
    pool = new Pool({ connectionString });
    db = drizzle(pool, { schema });
    const mockSearch = {
      searchHotels: async () => [],
      syncHotelById: async () => undefined,
    } as unknown as HotelsSearchService;
    service = new AppService(db, mockSearch);
  });

  after(async () => {
    if (createdKeys.length > 0) {
      await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, createdKeys));
    }
    if (createdHotelIds.length > 0) {
      await db.delete(hotels).where(inArray(hotels.id, createdHotelIds));
    }
    await pool.end();
  });

  async function createTestHotel(pricePerNight = '5000.00', availableRooms = 5) {
    const hotelId = randomUUID();
    const roomId = randomUUID();
    await db.insert(hotels).values({
      id: hotelId,
      name: `Test Hotel ${hotelId.slice(0, 8)}`,
      city: 'Сочи',
      availableRooms,
      pricePerNight,
    });
    await db.insert(hotelRooms).values({
      id: roomId,
      hotelId,
      name: 'Standard Room',
      availableRooms,
      pricePerNight,
    });
    createdHotelIds.push(hotelId);
    return { hotelId, roomId };
  }

  function futureDates(nights: number): { checkIn: string; checkOut: string } {
    const start = new Date(Date.now() + 7 * 86_400_000);
    const end = new Date(start.getTime() + nights * 86_400_000);
    return {
      checkIn: start.toISOString().slice(0, 10),
      checkOut: end.toISOString().slice(0, 10),
    };
  }

  it('returns exact calculated price and priceChanged=false when probabilities are 0', async () => {
    const { hotelId, roomId } = await createTestHotel('5000.00', 5);
    const { checkIn, checkOut } = futureDates(3);

    const result = await service.bookHotel(
      {
        resourceId: hotelId,
        bookingReference: `ref-${randomUUID()}`,
        rooms: [{ roomId, quantity: 2 }],
        checkIn,
        checkOut,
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

    // 5000 * 2 rooms * 3 nights = 30000.00
    assert.equal(result.price, '30000.00');
    assert.equal(result.priceChanged, false);
    assert.equal(result.status, 'CONFIRMED');
  });

  it('simulates PRICE_UP and PRICE_DOWN for hotel bookings', async () => {
    const { hotelId, roomId } = await createTestHotel('5000.00', 10);
    const { checkIn, checkOut } = futureDates(2);
    const priceOnlyConfig = {
      priceChangeProbability: 1,
      errorProbability: 0,
      priceDeltaMinPercent: 10,
      priceDeltaMaxPercent: 10,
    };

    // 5000 * 1 * 2 = 10000 -> +10% = 11000.00
    const upCalls = [0.1, 0.1, 0.5];
    let upIdx = 0;
    const up = await service.bookHotel(
      {
        resourceId: hotelId,
        bookingReference: `ref-${randomUUID()}`,
        rooms: [{ roomId, quantity: 1 }],
        checkIn,
        checkOut,
      },
      undefined,
      { config: priceOnlyConfig, rng: () => upCalls[upIdx++] },
    );
    assert.equal(up.price, '11000.00');
    assert.equal(up.priceChanged, true);

    // 5000 * 1 * 2 = 10000 -> -10% = 9000.00
    const downCalls = [0.1, 0.9, 0.5];
    let downIdx = 0;
    const down = await service.bookHotel(
      {
        resourceId: hotelId,
        bookingReference: `ref-${randomUUID()}`,
        rooms: [{ roomId, quantity: 1 }],
        checkIn,
        checkOut,
      },
      undefined,
      { config: priceOnlyConfig, rng: () => downCalls[downIdx++] },
    );
    assert.equal(down.price, '9000.00');
    assert.equal(down.priceChanged, true);
  });

  it('throws simulated error before room quota deduction and does not cache Idempotency-Key', async () => {
    const { hotelId, roomId } = await createTestHotel('5000.00', 5);
    const { checkIn, checkOut } = futureDates(2);
    const key = `hotel-err-${randomUUID()}`;
    createdKeys.push(key);

    const errCalls = [0.05, 0.8]; // ERROR -> 500 InternalServerErrorException
    let idx = 0;
    await assert.rejects(
      () =>
        service.bookHotel(
          {
            resourceId: hotelId,
            bookingReference: `ref-${randomUUID()}`,
            rooms: [{ roomId, quantity: 2 }],
            checkIn,
            checkOut,
          },
          key,
          {
            config: {
              priceChangeProbability: 0,
              errorProbability: 1,
              priceDeltaMinPercent: 5,
              priceDeltaMaxPercent: 15,
            },
            rng: () => errCalls[idx++],
          },
        ),
      (err: unknown) => err instanceof Error && err.name === 'InternalServerErrorException',
    );

    const [roomRow] = await db.select().from(hotelRooms).where(eq(hotelRooms.id, roomId));
    assert.equal(roomRow.availableRooms, 5);

    const bookingRows = await db
      .select()
      .from(hotelBookings)
      .where(eq(hotelBookings.hotelId, hotelId));
    assert.equal(bookingRows.length, 0);

    const cachedKeys = await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, key));
    assert.equal(cachedKeys.length, 0);
  });
});
