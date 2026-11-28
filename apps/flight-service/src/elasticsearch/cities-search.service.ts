import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from '@elastic/elasticsearch';
import { DRIZZLE, DrizzleDB } from '../db/database.module';
import { CityResponseDto } from '../dto/city-response.dto';
import { SearchCitiesDto } from '../dto/search-cities.dto';
import { CityDocument, FLIGHT_CITIES_INDEX } from './cities-search.types';
import { syncCitiesIndex } from './cities-sync';

@Injectable()
export class CitiesSearchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CitiesSearchService.name);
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
        `Connecting to Elasticsearch at ${this.elasticsearchUrl} and syncing cities index...`,
      );
      await this.syncCitiesIndex();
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

  async syncCitiesIndex(): Promise<void> {
    await syncCitiesIndex(this.client, this.db, this.logger);
  }

  async searchCities(dto: SearchCitiesDto): Promise<CityResponseDto[]> {
    const limit = dto.limit && dto.limit > 0 ? dto.limit : 10;
    const search = dto.query?.trim();

    if (!search) {
      const searchResponse = await this.client.search<CityDocument>({
        index: FLIGHT_CITIES_INDEX,
        size: limit,
        query: { match_all: {} },
        sort: [{ popularity: { order: 'desc' } }, { 'name.keyword': { order: 'asc' } }],
      });

      return searchResponse.hits.hits
        .map((hit) => hit._source)
        .filter((doc): doc is CityDocument => Boolean(doc))
        .map((doc) => ({
          name: doc.name,
          country: doc.country || 'Россия',
        }));
    }

    const searchResponse = await this.client.search<CityDocument>({
      index: FLIGHT_CITIES_INDEX,
      size: limit,
      query: {
        bool: {
          should: [
            {
              multi_match: {
                query: search,
                fields: ['name^3', 'aliases^2', 'airports^3'],
                fuzziness: 'AUTO',
              },
            },
            {
              match_phrase_prefix: {
                name: {
                  query: search,
                  boost: 2,
                },
              },
            },
          ],
          minimum_should_match: 1,
        },
      },
      sort: [
        { _score: { order: 'desc' } },
        { popularity: { order: 'desc' } },
        { 'name.keyword': { order: 'asc' } },
      ],
    });

    return searchResponse.hits.hits
      .map((hit) => hit._source)
      .filter((doc): doc is CityDocument => Boolean(doc))
      .map((doc) => ({
        name: doc.name,
        country: doc.country || 'Россия',
      }));
  }
}
