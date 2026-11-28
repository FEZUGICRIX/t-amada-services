import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client, estypes } from '@elastic/elasticsearch';
import { DRIZZLE, DrizzleDB } from '../db/database.module';
import { HotelResponseDto } from '../dto/hotel-response.dto';
import { SearchHotelsDto } from '../dto/search-hotels.dto';
import { HOTELS_INDEX, resolveGuestRequirements, type HotelDocument } from './hotels-search.types';
import { syncAllHotels, syncHotelById } from './hotels-sync';

@Injectable()
export class HotelsSearchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HotelsSearchService.name);
  private readonly client: Client;
  private readonly elasticsearchUrl: string;

  constructor(
    private readonly configService: ConfigService,
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
  ) {
    this.elasticsearchUrl = this.configService.get<string>(
      'ELASTICSEARCH_URL',
      'http://localhost:9200',
    );
    this.client = new Client({
      node: this.elasticsearchUrl,
      maxRetries: 2,
      requestTimeout: 3000,
    });
  }

  async onModuleInit(): Promise<void> {
    try {
      this.logger.log(
        `Connecting to Elasticsearch at ${this.elasticsearchUrl} and syncing hotels index...`,
      );
      await this.syncAllHotels();
    } catch (error) {
      this.logger.warn(
        `Elasticsearch is currently unavailable or still warming up (${(error as Error)?.message}). Continuing startup; fallback to PostgreSQL will be used.`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.client.close();
      this.logger.log('Elasticsearch client connection closed.');
    } catch (error) {
      this.logger.warn(`Error closing Elasticsearch client: ${(error as Error)?.message}`);
    }
  }

  async syncAllHotels(): Promise<void> {
    await syncAllHotels(this.client, this.db, this.logger);
  }

  async syncHotelById(hotelId: string): Promise<void> {
    await syncHotelById(this.client, this.db, hotelId, this.logger);
  }

  async searchHotels(query: SearchHotelsDto): Promise<HotelResponseDto[]> {
    const must: estypes.QueryDslQueryContainer[] = [];
    const filter: estypes.QueryDslQueryContainer[] = [];

    // 1. Mandatory availability filter: range on availableRooms (gte: minRooms ?? 1)
    const minRooms = query.minRooms && query.minRooms > 0 ? query.minRooms : 1;
    filter.push({
      range: {
        availableRooms: {
          gte: minRooms,
        },
      },
    });

    const guestRequirements = resolveGuestRequirements(query);
    if (guestRequirements) {
      if (guestRequirements.requiredGuests > 0) {
        filter.push({
          range: {
            maxGuestCapacity: {
              gte: guestRequirements.requiredGuests,
            },
          },
        });
      }
      if (guestRequirements.requiredAdults > 0) {
        filter.push({
          range: {
            maxAdultCapacity: {
              gte: guestRequirements.requiredAdults,
            },
          },
        });
      }
    }

    // 2. Search by name (if provided): multi_match with fuzziness: AUTO
    if (query.name?.trim()) {
      must.push({
        multi_match: {
          query: query.name.trim(),
          fields: ['name^3', 'address', 'tags^2', 'locationTag'],
          fuzziness: 'AUTO',
        },
      });
    }

    // 3. Filter by city (if provided): match with fuzziness: AUTO
    if (query.city?.trim()) {
      filter.push({
        match: {
          city: {
            query: query.city.trim(),
            fuzziness: 'AUTO',
          },
        },
      });
    }

    // 4. Exact filters
    if (query.stars && query.stars.length > 0) {
      filter.push({
        terms: {
          stars: query.stars,
        },
      });
    }

    if (query.hasBreakfast !== undefined) {
      filter.push({
        term: {
          hasBreakfast: query.hasBreakfast,
        },
      });
    }

    if (query.hasFreeCancellation !== undefined) {
      filter.push({
        term: {
          hasFreeCancellation: query.hasFreeCancellation,
        },
      });
    }

    // 5. Price range
    const minPrice = query.minPrice;
    const maxPrice = query.maxPrice ?? query.maxPricePerNight;
    if (minPrice !== undefined || maxPrice !== undefined) {
      const priceRange: { gte?: number; lte?: number } = {};
      if (minPrice !== undefined) priceRange.gte = minPrice;
      if (maxPrice !== undefined) priceRange.lte = maxPrice;
      filter.push({
        range: {
          pricePerNight: priceRange,
        },
      });
    }

    // 6. Sorting
    const sort: estypes.Sort = [];
    if (query.sortBy === 'price_asc') {
      sort.push({ pricePerNight: { order: 'asc' } });
    } else if (query.sortBy === 'price_desc') {
      sort.push({ pricePerNight: { order: 'desc' } });
    } else if (query.name?.trim()) {
      sort.push({ _score: { order: 'desc' } }, { stars: { order: 'desc' } });
    } else {
      sort.push({ stars: { order: 'desc' } }, { pricePerNight: { order: 'asc' } });
    }

    const boolQuery: estypes.QueryDslBoolQuery = {};
    if (must.length > 0) {
      boolQuery.must = must;
    } else {
      boolQuery.must = [{ match_all: {} }];
    }
    if (filter.length > 0) {
      boolQuery.filter = filter;
    }

    const searchResponse = await this.client.search<HotelDocument>({
      index: HOTELS_INDEX,
      size: 500,
      query: {
        bool: boolQuery,
      },
      sort,
    });

    return searchResponse.hits.hits
      .map((hit) => hit._source)
      .filter((doc): doc is HotelDocument => Boolean(doc))
      .map((doc) => ({
        id: doc.id,
        name: doc.name,
        description: doc.description,
        address: doc.address,
        city: doc.city,
        stars: doc.stars,
        locationTag: doc.locationTag,
        imageUrl: doc.imageUrl,
        tags: doc.tags,
        hasBreakfast: doc.hasBreakfast,
        availableRooms: doc.availableRooms,
        pricePerNight: doc.pricePerNight.toFixed(2),
      }));
  }
}
