import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';

export class BookingRoomDto {
  @ApiPropertyOptional({
    example: 'b1eebc99-9c0b-4ef8-bb6d-6bb9bd380a22',
    description: 'Room type UUID in hotel-service (hotel_rooms.id)',
  })
  @IsOptional()
  @IsUUID(4, { message: 'roomId must be a UUID' })
  roomId?: string;

  @ApiPropertyOptional({
    example: 'b1eebc99-9c0b-4ef8-bb6d-6bb9bd380a22',
    description: 'Room variant identifier from orchestrator (can hold hotel_rooms.id UUID)',
  })
  @IsOptional()
  @IsString()
  variantId?: string;

  @ApiPropertyOptional({
    example: 'Стандарт двухместный',
    description: 'Room category / name in hotel catalog',
  })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Number of rooms of this type (default 1)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity?: number;
}

export class CreateBookingDto {
  @ApiProperty({
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    description: 'UUID of the hotel (hotels.id)',
  })
  @IsUUID(4, { message: 'resourceId must be a UUID' })
  @IsNotEmpty()
  resourceId: string;

  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'Booking reference / step ID from the saga orchestrator',
  })
  @IsNotEmpty({ message: 'bookingReference should not be empty' })
  @IsString()
  bookingReference: string;

  @ApiProperty({
    type: [BookingRoomDto],
    description: 'List of rooms to book within the hotel (1 or more items)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => BookingRoomDto)
  rooms: BookingRoomDto[];

  @ApiProperty({
    example: '2026-12-10',
    description: 'Check-in date (YYYY-MM-DD)',
  })
  @IsNotEmpty({ message: 'checkIn is required' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'checkIn must be in YYYY-MM-DD format',
  })
  checkIn: string;

  @ApiProperty({
    example: '2026-12-15',
    description: 'Check-out date (YYYY-MM-DD)',
  })
  @IsNotEmpty({ message: 'checkOut is required' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'checkOut must be in YYYY-MM-DD format',
  })
  checkOut: string;
}
