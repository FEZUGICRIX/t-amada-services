import type { estypes } from '@elastic/elasticsearch';

export const FLIGHT_CITIES_INDEX = 'flight_cities';

export interface CityDocument {
  name: string;
  country: string;
  airports: string[];
  aliases: string[];
  isPopular: boolean;
  popularity: number;
}

export const FLIGHT_CITIES_INDEX_DEFINITION: estypes.IndicesCreateRequest = {
  index: FLIGHT_CITIES_INDEX,
  mappings: {
    properties: {
      name: {
        type: 'text',
        fields: {
          keyword: {
            type: 'keyword',
            ignore_above: 256,
          },
        },
      },
      country: {
        type: 'keyword',
      },
      airports: {
        type: 'text',
        fields: {
          keyword: {
            type: 'keyword',
            ignore_above: 256,
          },
        },
      },
      aliases: {
        type: 'text',
      },
      isPopular: {
        type: 'boolean',
      },
      popularity: {
        type: 'integer',
      },
    },
  },
};
