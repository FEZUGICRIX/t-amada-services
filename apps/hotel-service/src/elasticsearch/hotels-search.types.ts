import type { estypes } from '@elastic/elasticsearch';
import type { SearchHotelsDto } from '../dto/search-hotels.dto';

export const HOTELS_INDEX = 'hotels';

export function resolveGuestRequirements(query: SearchHotelsDto): {
  requiredAdults: number;
  requiredGuests: number;
} | null {
  if (
    query.guestsCount === undefined &&
    query.adultsCount === undefined &&
    query.childrenCount === undefined &&
    query.infantsCount === undefined
  ) {
    return null;
  }

  return {
    requiredAdults: query.adultsCount ?? 0,
    requiredGuests:
      query.guestsCount ??
      (query.adultsCount ?? 1) + (query.childrenCount ?? 0) + (query.infantsCount ?? 0),
  };
}

export interface HotelDocument {
  id: string;
  name: string;
  description: string | null;
  address: string | null;
  city: string;
  stars: number;
  locationTag: string | null;
  imageUrl: string | null;
  tags: string[];
  hasBreakfast: boolean;
  hasFreeCancellation: boolean;
  availableRooms: number;
  maxAdultCapacity: number;
  maxGuestCapacity: number;
  pricePerNight: number;
}

export const HOTELS_INDEX_DEFINITION: estypes.IndicesCreateRequest = {
  index: HOTELS_INDEX,
  mappings: {
    properties: {
      id: {
        type: 'keyword',
      },
      name: {
        type: 'text',
        fields: {
          keyword: {
            type: 'keyword',
            ignore_above: 256,
          },
        },
      },
      city: {
        type: 'text',
        fields: {
          keyword: {
            type: 'keyword',
            ignore_above: 256,
          },
        },
      },
      locationTag: {
        type: 'text',
        fields: {
          keyword: {
            type: 'keyword',
            ignore_above: 256,
          },
        },
      },
      address: {
        type: 'text',
        fields: {
          keyword: {
            type: 'keyword',
            ignore_above: 256,
          },
        },
      },
      description: {
        type: 'text',
      },
      tags: {
        type: 'text',
        fields: {
          keyword: {
            type: 'keyword',
            ignore_above: 256,
          },
        },
      },
      imageUrl: {
        type: 'keyword',
        index: false,
      },
      stars: {
        type: 'integer',
      },
      availableRooms: {
        type: 'integer',
      },
      maxAdultCapacity: {
        type: 'integer',
      },
      maxGuestCapacity: {
        type: 'integer',
      },
      pricePerNight: {
        type: 'double',
      },
      hasBreakfast: {
        type: 'boolean',
      },
      hasFreeCancellation: {
        type: 'boolean',
      },
    },
  },
};
