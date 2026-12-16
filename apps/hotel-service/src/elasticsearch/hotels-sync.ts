import type { Client } from '@elastic/elasticsearch';
import { LoggerService } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { DrizzleDB } from '../db/database.module';
import { hotels, type Hotel, type HotelRoom } from '../db/schema';
import { HOTELS_INDEX, HOTELS_INDEX_DEFINITION, type HotelDocument } from './hotels-search.types';

export function buildHotelDocument(hotel: Hotel, rooms: HotelRoom[]): HotelDocument {
  const availableRooms =
    rooms.length > 0
      ? rooms.reduce((sum, r) => sum + Math.max(0, r.availableRooms), 0)
      : hotel.availableRooms;

  const hasBreakfast =
    hotel.hasBreakfast || rooms.some((r) => r.availableRooms > 0 && r.hasBreakfast);

  const hasFreeCancellation =
    hotel.hasFreeCancellation || rooms.some((r) => r.availableRooms > 0 && r.hasFreeCancellation);

  const cancellationPolicy =
    hotel.cancellationPolicy ?? (hasFreeCancellation ? 'Бесплатная отмена' : null);

  const availableRoomsWithPrice = rooms.filter((r) => r.availableRooms > 0);
  const maxAdultCapacity = availableRoomsWithPrice.reduce(
    (sum, r) => sum + r.availableRooms * r.capacityAdults,
    0,
  );
  const maxGuestCapacity = availableRoomsWithPrice.reduce(
    (sum, r) => sum + r.availableRooms * (r.capacityAdults + r.capacityChildren),
    0,
  );
  const minPricePerNight =
    availableRoomsWithPrice.length > 0
      ? Math.min(...availableRoomsWithPrice.map((r) => Number(r.pricePerNight)))
      : Number(hotel.pricePerNight);

  const allTags = Array.from(
    new Set([...(hotel.tags ?? []), ...rooms.flatMap((r) => r.tags ?? [])]),
  ).slice(0, 9);

  return {
    id: hotel.id,
    name: hotel.name,
    description: hotel.description,
    address: hotel.address,
    city: hotel.city,
    stars: hotel.stars,
    locationTag: hotel.locationTag,
    imageUrl: hotel.imageUrl,
    tags: allTags,
    hasBreakfast,
    hasFreeCancellation,
    cancellationPolicy,
    availableRooms,
    maxAdultCapacity,
    maxGuestCapacity,
    pricePerNight: minPricePerNight,
  };
}

export async function ensureHotelsIndex(
  client: Client,
  logger?: LoggerService | Console,
): Promise<void> {
  const exists = await client.indices.exists({ index: HOTELS_INDEX });
  if (!exists) {
    try {
      await client.indices.create(HOTELS_INDEX_DEFINITION);
      logger?.log?.(`Created Elasticsearch index: ${HOTELS_INDEX}`);
    } catch (error) {
      const message = (error as Error)?.message || '';
      if (!message.includes('resource_already_exists_exception')) {
        throw error;
      }
    }
    return;
  }

  try {
    await client.indices.putMapping({
      index: HOTELS_INDEX,
      properties: {
        maxAdultCapacity: { type: 'integer' },
        maxGuestCapacity: { type: 'integer' },
        cancellationPolicy: { type: 'keyword', ignore_above: 256 },
      },
    });
  } catch (error) {
    logger?.warn?.(
      `Failed to update Elasticsearch mapping for ${HOTELS_INDEX}: ${(error as Error)?.message}`,
    );
  }
}

export async function syncAllHotels(
  client: Client,
  db: DrizzleDB,
  logger?: LoggerService | Console,
): Promise<void> {
  await ensureHotelsIndex(client, logger);

  const allHotels = await db.query.hotels.findMany({
    with: {
      rooms: true,
    },
  });

  const documents: HotelDocument[] = allHotels.map((hotel) =>
    buildHotelDocument(hotel, hotel.rooms),
  );

  if (documents.length > 0) {
    const operations = documents.flatMap((doc) => [
      {
        index: {
          _index: HOTELS_INDEX,
          _id: doc.id,
        },
      },
      doc,
    ]);

    const bulkResponse = await client.bulk({
      refresh: true,
      operations,
    });

    if (bulkResponse.errors) {
      const errorCount = bulkResponse.items.filter((item) => {
        const action = Object.values(item)[0];
        return action && action.error;
      }).length;
      logger?.error?.(
        `Elasticsearch bulk indexing finished with ${errorCount} errors out of ${documents.length} hotels.`,
      );
    } else {
      logger?.log?.(
        `Successfully synced ${documents.length} hotels into Elasticsearch index "${HOTELS_INDEX}".`,
      );
    }

    await client.deleteByQuery({
      index: HOTELS_INDEX,
      refresh: true,
      query: {
        bool: {
          must_not: [
            {
              ids: {
                values: documents.map((d) => d.id),
              },
            },
          ],
        },
      },
    });
  }
}

export async function syncHotelById(
  client: Client,
  db: DrizzleDB,
  hotelId: string,
  logger?: LoggerService | Console,
): Promise<void> {
  await ensureHotelsIndex(client, logger);

  const hotel = await db.query.hotels.findFirst({
    where: eq(hotels.id, hotelId),
    with: {
      rooms: true,
    },
  });

  if (!hotel) {
    try {
      await client.delete({ index: HOTELS_INDEX, id: hotelId }, { ignore: [404] });
    } catch (error) {
      logger?.warn?.(
        `Failed to remove deleted hotel ${hotelId} from Elasticsearch: ${(error as Error)?.message}`,
      );
    }
    return;
  }

  const doc = buildHotelDocument(hotel, hotel.rooms);

  await client.index({
    index: HOTELS_INDEX,
    id: doc.id,
    document: doc,
    refresh: true,
  });

  logger?.log?.(
    `Updated hotel ${doc.name} (${doc.id}) in Elasticsearch: availableRooms=${doc.availableRooms}, pricePerNight=${doc.pricePerNight}`,
  );
}
