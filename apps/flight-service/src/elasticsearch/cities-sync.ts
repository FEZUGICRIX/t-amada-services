import type { Client } from '@elastic/elasticsearch';
import { LoggerService } from '@nestjs/common';
import { flights } from '../db/schema';
import type { DrizzleDB } from '../db/database.module';
import {
  CityDocument,
  FLIGHT_CITIES_INDEX,
  FLIGHT_CITIES_INDEX_DEFINITION,
} from './cities-search.types';
import { CITY_ALIASES, POPULAR_CITIES, POPULAR_CITY_WEIGHTS } from './city-metadata';

export async function syncCitiesIndex(
  client: Client,
  db: DrizzleDB,
  logger?: LoggerService | Console,
): Promise<void> {
  const indexExists = await client.indices.exists({ index: FLIGHT_CITIES_INDEX });

  if (!indexExists) {
    try {
      await client.indices.create(FLIGHT_CITIES_INDEX_DEFINITION);
      logger?.log?.(`Created Elasticsearch index: ${FLIGHT_CITIES_INDEX}`);
    } catch (error) {
      const message = (error as Error)?.message || '';
      if (!message.includes('resource_already_exists_exception')) {
        throw error;
      }
    }
  }

  const dep = db
    .select({
      city: flights.departureCity,
      airport: flights.departureAirport,
    })
    .from(flights);

  const arr = db
    .select({
      city: flights.arrivalCity,
      airport: flights.arrivalAirport,
    })
    .from(flights);

  const rows = await dep.union(arr);

  const cityAirportsMap = new Map<string, Set<string>>();

  for (const row of rows) {
    const city = row.city?.trim();
    const airport = row.airport?.trim().toUpperCase();
    if (!city) continue;

    if (!cityAirportsMap.has(city)) {
      cityAirportsMap.set(city, new Set());
    }
    if (airport) {
      cityAirportsMap.get(city)!.add(airport);
    }
  }

  // Ensure popular destinations are included even if no flights exist yet
  for (const popularCity of POPULAR_CITIES) {
    if (!cityAirportsMap.has(popularCity)) {
      cityAirportsMap.set(popularCity, new Set());
    }
  }

  const cityDocs: CityDocument[] = Array.from(cityAirportsMap.entries()).map(
    ([cityName, airportSet]) => {
      const airports = Array.from(airportSet);
      const aliases = Array.from(new Set([...(CITY_ALIASES[cityName] ?? []), ...airports]));
      const popularity = POPULAR_CITY_WEIGHTS[cityName] ?? 0;

      return {
        name: cityName,
        country: 'Россия',
        airports,
        aliases,
        isPopular: popularity > 0,
        popularity,
      };
    },
  );

  if (cityDocs.length > 0) {
    const operations = cityDocs.flatMap((doc) => [
      {
        index: {
          _index: FLIGHT_CITIES_INDEX,
          _id: doc.name.toLowerCase().trim(),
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
        `Elasticsearch bulk indexing finished with ${errorCount} errors out of ${cityDocs.length} cities.`,
      );
    } else {
      logger?.log?.(
        `Successfully synced ${cityDocs.length} cities into Elasticsearch index "${FLIGHT_CITIES_INDEX}".`,
      );
    }
  }
}
