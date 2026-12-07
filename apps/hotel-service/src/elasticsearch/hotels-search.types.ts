import type { estypes } from '@elastic/elasticsearch';
import type { SearchHotelsDto } from '../dto/search-hotels.dto';

export const HOTELS_INDEX = 'hotels';

export function resolveGuestRequirements(query: SearchHotelsDto): {
  requiredGuests: number;
} | null {
  if (
    query.guestsCount === undefined &&
    query.adultsCount === undefined &&
    query.childrenCount === undefined
  ) {
    return null;
  }

  return {
    requiredGuests: query.guestsCount ?? (query.adultsCount ?? 1) + (query.childrenCount ?? 0),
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
  cancellationPolicy: string | null;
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
      cancellationPolicy: {
        type: 'keyword',
        ignore_above: 256,
      },
    },
  },
};
