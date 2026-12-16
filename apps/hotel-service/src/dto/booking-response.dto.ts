import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BookingStatus } from '@t-amada/common';

export class BookingRoomItemResponseDto {
  @ApiProperty({
    example: 'b1eebc99-9c0b-4ef8-bb6d-6bb9bd380a22',
    description: 'Booked room type identifier',
  })
  roomId: string;

  @ApiPropertyOptional({
    example: 'Стандарт двухместный',
    description: 'Room type name',
  })
  roomName?: string;

  @ApiProperty({
    example: 2,
    description: 'Number of booked rooms of this type',
  })
  quantity: number;

  @ApiProperty({
    example: '8500.00',
    description: 'Price per night for this room type',
  })
  pricePerNight: string;
}

export class BookingResponseDto {
  @ApiProperty({
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    description: 'Unique booking identifier',
  })
  id: string;

  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'Booking reference / step ID from orchestrator',
  })
  bookingReference: string;

  @ApiPropertyOptional({
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    nullable: true,
    description: 'Booked hotel identifier',
  })
  hotelId?: string | null;

  @ApiProperty({
    example: 'b1eebc99-9c0b-4ef8-bb6d-6bb9bd380a22',
    description: 'Primary booked room type identifier',
  })
  roomId: string;

  @ApiProperty({
    example: 2,
    description: 'Total number of rooms booked',
  })
  roomsCount: number;

  @ApiPropertyOptional({
    type: [BookingRoomItemResponseDto],
    description: 'Booked room types breakdown',
  })
  items?: BookingRoomItemResponseDto[];

  @ApiProperty({
    example: '2026-12-01',
    description: 'Check-in date (YYYY-MM-DD)',
  })
  checkIn: string;

  @ApiProperty({
    example: '2026-12-05',
    description: 'Check-out date (YYYY-MM-DD)',
  })
  checkOut: string;

  @ApiProperty({
    enum: BookingStatus,
    example: BookingStatus.CONFIRMED,
    description: 'Booking status',
  })
  status: BookingStatus;

  @ApiProperty({
    example: '2026-11-16T12:00:00.000Z',
    description: 'Booking creation timestamp',
  })
  createdAt: Date | string;

  @ApiProperty({
    example: '34000.00',
    description: 'Final total booking price formatted to 2 decimal places',
  })
  price: string;

  @ApiPropertyOptional({
    example: false,
    description: 'Whether the supplier price changed compared to the initial quote',
  })
  priceChanged?: boolean;
}
