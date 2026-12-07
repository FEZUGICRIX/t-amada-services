import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class HotelResponseDto {
  @ApiProperty({
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    description: 'Unique hotel identifier',
  })
  id: string;

  @ApiProperty({
    example: 'Radisson Blu Resort & Congress Centre',
    description: 'Hotel name',
  })
  name: string;

  @ApiPropertyOptional({
    example:
      'Премиальный курортный отель на первой береговой линии с собственным пляжем, бассейнами и спа-комплексом.',
    nullable: true,
    description: 'Hotel detailed description',
  })
  description?: string | null;

  @ApiPropertyOptional({
    example: 'ул. Голубая, 1А',
    nullable: true,
    description: 'Physical address of the hotel',
  })
  address?: string | null;

  @ApiProperty({
    example: 'Сочи',
    description: 'City where the hotel is located',
  })
  city: string;

  @ApiProperty({
    example: 5,
    minimum: 1,
    maximum: 5,
    description: 'Hotel star rating (1 to 5)',
  })
  stars: number;

  @ApiPropertyOptional({
    example: 'Первая линия, 100 м до моря',
    description: 'Key location description / tag',
  })
  locationTag?: string | null;

  @ApiPropertyOptional({
    example: 'https://images.unsplash.com/photo-1566073771259-6a8506099945',
    description: 'Hotel photo URL',
  })
  imageUrl?: string | null;

  @ApiProperty({
    example: ['Бассейн', 'Wi-Fi', 'Первая линия', 'Спа'],
    type: [String],
    description: 'List of hotel amenities and features',
  })
  tags: string[];

  @ApiProperty({
    example: true,
    description: 'Whether breakfast is included in room price',
  })
  hasBreakfast: boolean;

  @ApiProperty({
    example: true,
    description: 'Whether free cancellation is available',
  })
  hasFreeCancellation: boolean;

  @ApiPropertyOptional({
    example: 'Бесплатная отмена',
    nullable: true,
    description: 'Human-readable cancellation policy',
  })
  cancellationPolicy?: string | null;

  @ApiProperty({
    example: 50,
    description: 'Available rooms of this type',
  })
  availableRooms: number;

  @ApiProperty({
    example: '9500.00',
    description: 'Price per night in currency units',
  })
  pricePerNight: string;

  @ApiPropertyOptional({
    example: '47500.00',
    description: 'Calculated total price for the stay period',
  })
  totalPrice?: string;
}
