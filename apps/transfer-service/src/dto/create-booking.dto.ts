import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BaseCreateBookingDto } from '@t-amada/common';
import { IsDateString, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class BookTransferDto extends BaseCreateBookingDto {
  @ApiProperty({
    example: 'г. Сочи, ул. Голубая, 1А (Radisson Blu Resort & Congress Centre)',
    description: 'Destination hotel or drop-off address within the vehicle city',
  })
  @IsString()
  @IsNotEmpty({ message: 'destinationAddress is required' })
  @MaxLength(255)
  destinationAddress: string;

  @ApiProperty({
    example: '2026-12-10T12:45:00+03:00',
    description: 'Outbound transfer timestamp (airport to hotel, ISO 8601)',
  })
  @IsNotEmpty({ message: 'outboundTime is required' })
  @IsDateString({}, { message: 'outboundTime must be a valid ISO 8601 date string' })
  outboundTime: string;

  @ApiPropertyOptional({
    example: '2026-12-15T11:30:00+03:00',
    nullable: true,
    description:
      'Return transfer timestamp (hotel to airport, ISO 8601; required for ROUND_TRIP, null/omitted for ONE_WAY)',
  })
  @IsOptional()
  @IsDateString({}, { message: 'returnTime must be a valid ISO 8601 date string' })
  returnTime?: string | null;
}

export class CreateBookingDto extends BookTransferDto {}

export class CreateTransferBookingDto extends BookTransferDto {}
