import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, SQL } from 'drizzle-orm';
import {
  BookingStatus,
  createDrizzleIdempotencyStore,
  executeIdempotent,
  HealthResponseDto,
} from '@t-amada/common';
import { DRIZZLE, DrizzleDB } from './db/database.module';
import { idempotencyKeys, insuranceBookings, insurancePolicies } from './db/schema';
import { BookingResponseDto } from './dto/booking-response.dto';
import { CancelBookingResponseDto } from './dto/cancel-booking-response.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { InsuranceResponseDto } from './dto/insurance-response.dto';
import { SearchInsurancesDto } from './dto/search-insurances.dto';

const MS_PER_DAY = 86_400_000;
const CHILD_PRICE_COEFFICIENT = 0.7;

@Injectable()
export class AppService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  getHealth(): HealthResponseDto {
    return {
      status: 'ok',
      service: process.env.SERVICE_NAME || 'insurance-service',
      timestamp: new Date().toISOString(),
    };
  }

  async searchInsurances(query: SearchInsurancesDto): Promise<InsuranceResponseDto[]> {
    const daysCount = this.resolveDaysCount(query);
    const adultsCount = query.adultsCount ?? 1;
    const childrenCount = query.childrenCount ?? 0;

    const conditions: SQL[] = [];

    if (query.planType) {
      conditions.push(eq(insurancePolicies.planType, query.planType));
    }

    let selectQuery = this.db
      .select({
        id: insurancePolicies.id,
        title: insurancePolicies.title,
        planType: insurancePolicies.planType,
        coverageAmount: insurancePolicies.coverageAmount,
        coveredRisks: insurancePolicies.coveredRisks,
        exclusions: insurancePolicies.exclusions,
        price: insurancePolicies.price,
      })
      .from(insurancePolicies);

    if (conditions.length > 0) {
      selectQuery = selectQuery.where(and(...conditions)) as typeof selectQuery;
    }

    if (query.sortBy === 'price_asc') {
      selectQuery = selectQuery.orderBy(asc(insurancePolicies.price)) as typeof selectQuery;
    } else if (query.sortBy === 'price_desc') {
      selectQuery = selectQuery.orderBy(desc(insurancePolicies.price)) as typeof selectQuery;
    }

    const policies = await selectQuery;

    return policies.map((policy) => {
      const basePrice = policy.price;
      const dailyRate = Number(basePrice);
      const totalPrice = this.calculateTotalPrice(dailyRate, daysCount, adultsCount, childrenCount);

      return {
        ...policy,
        basePrice,
        totalPrice,
      };
    });
  }

  private resolveDaysCount(query: SearchInsurancesDto): number {
    if (query.startDate && query.endDate) {
      const startMs = Date.parse(`${query.startDate}T00:00:00.000Z`);
      const endMs = Date.parse(`${query.endDate}T00:00:00.000Z`);

      if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
        throw new BadRequestException('Invalid startDate or endDate');
      }

      if (endMs < startMs) {
        throw new BadRequestException('endDate must be greater than or equal to startDate');
      }

      return Math.floor((endMs - startMs) / MS_PER_DAY) + 1;
    }

    if (query.startDate || query.endDate) {
      throw new BadRequestException('Both startDate and endDate must be provided together');
    }

    return query.daysCount ?? 1;
  }

  private calculateTotalPrice(
    dailyRate: number,
    daysCount: number,
    adultsCount: number,
    childrenCount: number,
  ): string {
    const passengerFactor = adultsCount + CHILD_PRICE_COEFFICIENT * childrenCount;
    const totalCents = Math.round(dailyRate * 100 * daysCount * passengerFactor);
    return (totalCents / 100).toFixed(2);
  }

  async bookInsurance(dto: CreateBookingDto, idempotencyKey?: string): Promise<BookingResponseDto> {
    return this.db.transaction(async (tx) => {
      const { response } = await executeIdempotent<BookingResponseDto>({
        idempotencyKey,
        payload: dto,
        store: createDrizzleIdempotencyStore(tx, idempotencyKeys, eq),
        execute: async () => {
          const [policy] = await tx
            .select()
            .from(insurancePolicies)
            .where(eq(insurancePolicies.id, dto.resourceId))
            .limit(1);

          if (!policy) {
            throw new NotFoundException('Insurance policy not found');
          }

          const [booking] = await tx
            .insert(insuranceBookings)
            .values({
              policyId: dto.resourceId,
              bookingReference: dto.bookingReference,
              status: BookingStatus.CONFIRMED,
            })
            .returning();

          return {
            id: booking.id,
            bookingReference: booking.bookingReference,
            status: booking.status,
            createdAt: booking.createdAt,
          };
        },
      });

      return response;
    });
  }

  async cancelInsurance(dto: CancelBookingDto): Promise<CancelBookingResponseDto> {
    return this.db.transaction(async (tx) => {
      const [booking] = await tx
        .select()
        .from(insuranceBookings)
        .where(eq(insuranceBookings.id, dto.bookingId))
        .limit(1);

      if (!booking) {
        throw new NotFoundException('Booking not found');
      }

      if (booking.status === BookingStatus.CANCELLED) {
        return {
          id: booking.id,
          status: booking.status,
          updatedAt: new Date().toISOString(),
        };
      }

      await tx
        .update(insuranceBookings)
        .set({
          status: BookingStatus.CANCELLED,
        })
        .where(eq(insuranceBookings.id, booking.id));

      return {
        id: booking.id,
        status: BookingStatus.CANCELLED,
        updatedAt: new Date().toISOString(),
      };
    });
  }
}
