import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InsurancePlanType } from '../enums/insurance-plan-type.enum';

export class InsuranceResponseDto {
  @ApiProperty({
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    description: 'Unique policy identifier',
  })
  id: string;

  @ApiProperty({
    example: 'Стандартная медицинская страховка',
    description: 'Insurance policy name/title',
  })
  title: string;

  @ApiProperty({
    example: InsurancePlanType.BASIC,
    enum: InsurancePlanType,
    description: 'Insurance tier plan type',
  })
  planType: InsurancePlanType;

  @ApiProperty({
    example: '2000000.00',
    description: 'Maximum coverage limit in currency units',
  })
  coverageAmount: string;

  @ApiProperty({
    example: ['Экстренная медицинская помощь', 'Лекарства', 'Экстренная стоматология'],
    type: [String],
    description: 'List of covered risks and medical situations',
  })
  coveredRisks: string[];

  @ApiPropertyOptional({
    example: 'Хронические заболевания, солнечные ожоги, экстремальный спорт',
    description: 'List of exclusions and non-covered events',
  })
  exclusions?: string | null;

  @ApiProperty({
    example: '75.00',
    description: 'Daily insurance rate per adult passenger in currency units',
  })
  price: string;

  @ApiPropertyOptional({
    example: '75.00',
    description: 'Base daily rate per adult passenger',
  })
  basePrice?: string;

  @ApiProperty({
    example: '900.00',
    description:
      'Calculated total price: dailyRate * daysCount * (adultsCount + 0.7 * childrenCount)',
  })
  totalPrice: string;
}
