import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsIn, IsInt, IsOptional, Matches, Min } from 'class-validator';
import { InsurancePlanType } from '../enums/insurance-plan-type.enum';

export class SearchInsurancesDto {
  @ApiPropertyOptional({
    description: 'Insurance tier plan type',
    enum: InsurancePlanType,
    example: InsurancePlanType.BASIC,
  })
  @IsOptional()
  @IsEnum(InsurancePlanType)
  planType?: InsurancePlanType;

  @ApiPropertyOptional({
    description: 'Trip start date (inclusive, YYYY-MM-DD)',
    example: '2026-11-22',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'startDate must be in YYYY-MM-DD format',
  })
  startDate?: string;

  @ApiPropertyOptional({
    description: 'Trip end date (inclusive, YYYY-MM-DD)',
    example: '2026-11-27',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'endDate must be in YYYY-MM-DD format',
  })
  endDate?: string;

  @ApiPropertyOptional({
    description: 'Trip duration in days (used when startDate and endDate are not provided)',
    example: 6,
    default: 1,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  daysCount?: number;

  @ApiPropertyOptional({
    description: 'Number of adult passengers (12+ years, rate 1.0)',
    example: 2,
    default: 1,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  adultsCount?: number = 1;

  @ApiPropertyOptional({
    description: 'Number of child passengers (2–11 years inclusive, rate 0.7)',
    example: 0,
    default: 0,
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  childrenCount?: number = 0;

  @ApiPropertyOptional({
    description: 'Number of infant passengers (under 2 years, free)',
    example: 0,
    default: 0,
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  infantsCount?: number = 0;

  @ApiPropertyOptional({
    description: 'Sorting criteria by price',
    enum: ['price_asc', 'price_desc', 'default'],
    default: 'default',
    example: 'price_asc',
  })
  @IsOptional()
  @IsIn(['price_asc', 'price_desc', 'default'])
  sortBy?: 'price_asc' | 'price_desc' | 'default' = 'default';
}
