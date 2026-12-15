import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, ilike, lte, ne, sql, SQL } from 'drizzle-orm';
import {
  BookingStatus,
  createDrizzleIdempotencyStore,
  executeIdempotent,
  HealthResponseDto,
} from '@t-amada/common';
import { DRIZZLE, DrizzleDB } from './db/database.module';
import { idempotencyKeys, transferBookings, vehicles } from './db/schema';
import { BookingResponseDto } from './dto/booking-response.dto';
import { CancelBookingResponseDto } from './dto/cancel-booking-response.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { SearchTransfersDto } from './dto/search-transfers.dto';
import { TransferResponseDto } from './dto/transfer-response.dto';

@Injectable()
export class AppService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  getHealth(): HealthResponseDto {
    return {
      status: 'ok',
      service: process.env.SERVICE_NAME || 'transfer-service',
      timestamp: new Date().toISOString(),
    };
  }

  async searchTransfers(query: SearchTransfersDto): Promise<TransferResponseDto[]> {
    const conditions: SQL[] = [gt(vehicles.capacity, 0)];

    if (query.city) {
      conditions.push(ilike(vehicles.city, `%${query.city.trim()}%`));
    }

    if (query.passengersCount !== undefined) {
      conditions.push(gte(vehicles.maxPassengers, query.passengersCount));
    }

    if (query.capacity !== undefined) {
      conditions.push(gte(vehicles.capacity, query.capacity));
    }

    if (query.routeType) {
      conditions.push(eq(vehicles.transferRouteType, query.routeType));
    }

    if (query.minPrice !== undefined) {
      conditions.push(gte(vehicles.price, query.minPrice.toString()));
    }

    if (query.maxPrice !== undefined) {
      conditions.push(lte(vehicles.price, query.maxPrice.toString()));
    }

    let selectQuery = this.db
      .select({
        id: vehicles.id,
        model: vehicles.model,
        city: vehicles.city,
        vehicleClass: vehicles.vehicleClass,
        vehicleTypeName: vehicles.vehicleTypeName,
        capacity: vehicles.capacity,
        maxPassengers: vehicles.maxPassengers,
        baggageCapacityInfo: vehicles.baggageCapacityInfo,
        transferRouteType: vehicles.transferRouteType,
        price: vehicles.price,
      })
      .from(vehicles)
      .where(and(...conditions));

    if (query.sortBy === 'price_asc') {
      selectQuery = selectQuery.orderBy(asc(vehicles.price)) as typeof selectQuery;
    } else if (query.sortBy === 'price_desc') {
      selectQuery = selectQuery.orderBy(desc(vehicles.price)) as typeof selectQuery;
    }

    return selectQuery;
  }

  async bookTransfer(dto: CreateBookingDto, idempotencyKey?: string): Promise<BookingResponseDto> {
    return this.db.transaction(async (tx) => {
      const { response } = await executeIdempotent<BookingResponseDto>({
        idempotencyKey,
        payload: dto,
        store: createDrizzleIdempotencyStore(tx, idempotencyKeys, eq),
        execute: async () => {
          const [updatedVehicle] = await tx
            .update(vehicles)
            .set({
              capacity: sql`${vehicles.capacity} - 1`,
            })
            .where(and(eq(vehicles.id, dto.resourceId), gte(vehicles.capacity, 1)))
            .returning();

          if (!updatedVehicle) {
            const [existingVehicle] = await tx
              .select({ id: vehicles.id })
              .from(vehicles)
              .where(eq(vehicles.id, dto.resourceId))
              .limit(1);

            if (!existingVehicle) {
              throw new NotFoundException('Vehicle not found');
            }

            throw new ConflictException('No available transfer capacity');
          }

          const destinationAddress = dto.destinationAddress.trim();
          if (!destinationAddress) {
            throw new BadRequestException('destinationAddress cannot be empty');
          }

          const outboundTime = new Date(dto.outboundTime);
          let returnTime: Date | null = null;

          if (updatedVehicle.transferRouteType === 'ROUND_TRIP') {
            if (!dto.returnTime) {
              throw new BadRequestException('returnTime is required for ROUND_TRIP transfers');
            }
            returnTime = new Date(dto.returnTime);
            if (returnTime <= outboundTime) {
              throw new BadRequestException('returnTime must be after outboundTime');
            }
          }

          const [booking] = await tx
            .insert(transferBookings)
            .values({
              vehicleId: dto.resourceId,
              bookingReference: dto.bookingReference,
              destinationAddress,
              outboundTime,
              returnTime,
              status: BookingStatus.CONFIRMED,
            })
            .returning();

          return {
            id: booking.id,
            bookingReference: booking.bookingReference,
            city: updatedVehicle.city,
            destinationAddress: booking.destinationAddress,
            outboundTime: booking.outboundTime,
            returnTime: booking.returnTime,
            status: booking.status,
            createdAt: booking.createdAt,
          };
        },
      });

      return response;
    });
  }

  async cancelTransfer(dto: CancelBookingDto): Promise<CancelBookingResponseDto> {
    return this.db.transaction(async (tx) => {
      const [cancelledBooking] = await tx
        .update(transferBookings)
        .set({
          status: BookingStatus.CANCELLED,
        })
        .where(
          and(
            eq(transferBookings.id, dto.bookingId),
            ne(transferBookings.status, BookingStatus.CANCELLED),
          ),
        )
        .returning();

      if (!cancelledBooking) {
        const [existingBooking] = await tx
          .select({ id: transferBookings.id, status: transferBookings.status })
          .from(transferBookings)
          .where(eq(transferBookings.id, dto.bookingId))
          .limit(1);

        if (!existingBooking) {
          throw new NotFoundException('Booking not found');
        }

        return {
          id: existingBooking.id,
          status: existingBooking.status,
          updatedAt: new Date().toISOString(),
        };
      }

      await tx
        .update(vehicles)
        .set({
          capacity: sql`${vehicles.capacity} + 1`,
        })
        .where(eq(vehicles.id, cancelledBooking.vehicleId));

      return {
        id: cancelledBooking.id,
        status: cancelledBooking.status,
        updatedAt: new Date().toISOString(),
      };
    });
  }
}
