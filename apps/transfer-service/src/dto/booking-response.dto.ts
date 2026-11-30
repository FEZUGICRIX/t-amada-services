import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BaseBookingResponseDto } from '@t-amada/common';

export class BookingResponseDto extends BaseBookingResponseDto {
  @ApiProperty({
    example: 'Сочи',
    description: 'City where the transfer operates',
  })
  city: string;

  @ApiProperty({
    example: 'г. Сочи, ул. Голубая, 1А (Radisson Blu Resort & Congress Centre)',
    description: 'Destination hotel or drop-off address',
  })
  destinationAddress: string;

  @ApiProperty({
    example: '2026-12-10T09:45:00.000Z',
    description: 'Outbound transfer timestamp (airport to hotel, ISO 8601)',
  })
  outboundTime: Date | string;

  @ApiPropertyOptional({
    example: '2026-12-15T08:30:00.000Z',
    nullable: true,
    description: 'Return transfer timestamp (hotel to airport, ISO 8601; null for ONE_WAY)',
  })
  returnTime?: Date | string | null;
}

export class TransferBookingResponseDto extends BookingResponseDto {}
