import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, ilike, inArray, lte, or, sql, SQL } from 'drizzle-orm';
import { BookingStatus, HealthResponseDto } from '@t-amada/common';
import { DRIZZLE, DrizzleDB } from './db/database.module';
import { hotelBookings, hotelRooms, hotels } from './db/schema';
import { BookingResponseDto } from './dto/booking-response.dto';
import { CancelBookingResponseDto } from './dto/cancel-booking-response.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { GetHotelRoomsDto } from './dto/get-hotel-rooms.dto';
import { HotelResponseDto } from './dto/hotel-response.dto';
import { HotelRoomResponseDto } from './dto/hotel-room-response.dto';
import { SearchHotelsDto } from './dto/search-hotels.dto';
import { HotelsSearchService } from './elasticsearch/hotels-search.service';

@Injectable()
export class AppService {
  private readonly logger = new Logger(AppService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly hotelsSearchService: HotelsSearchService,
  ) {}

  getHealth(): HealthResponseDto {
    return {
      status: 'ok',
      service: process.env.SERVICE_NAME || 'hotel-service',
      timestamp: new Date().toISOString(),
    };
  }

  async searchHotels(query: SearchHotelsDto): Promise<HotelResponseDto[]> {
    const nightsCount = this.resolveNights(query.checkIn, query.checkOut);

    let hotelsList: HotelResponseDto[];

    try {
      hotelsList = await this.hotelsSearchService.searchHotels(query);
    } catch (error) {
      this.logger.warn(
        `Elasticsearch hotel search failed: ${(error as Error)?.message}. Falling back to PostgreSQL query.`,
      );
      hotelsList = await this.searchHotelsFromDb(query);
    }

    if (nightsCount === undefined) return hotelsList;

    return hotelsList.map((hotel) => ({
      ...hotel,
      totalPrice: (Number(hotel.pricePerNight) * nightsCount).toFixed(2),
    }));
  }

  private async searchHotelsFromDb(query: SearchHotelsDto): Promise<HotelResponseDto[]> {
    const conditions: SQL[] = [gt(hotels.availableRooms, 0)];

    if (query.minRooms !== undefined) {
      conditions.push(gte(hotels.availableRooms, query.minRooms));
    }

    if (query.city) {
      conditions.push(ilike(hotels.city, `%${query.city.trim()}%`));
    }

    if (query.name) {
      conditions.push(ilike(hotels.name, `%${query.name.trim()}%`));
    }

    if (query.stars && query.stars.length > 0) {
      conditions.push(inArray(hotels.stars, query.stars));
    }

    if (query.hasBreakfast !== undefined) {
      if (query.hasBreakfast) {
        conditions.push(
          or(
            eq(hotels.hasBreakfast, true),
            sql`exists (
              select 1 from hotel_rooms
              where hotel_rooms.hotel_id = ${hotels.id}
                and hotel_rooms.available_rooms > 0
                and hotel_rooms.has_breakfast = true
            )`,
          )!,
        );
      } else {
        conditions.push(
          and(
            eq(hotels.hasBreakfast, false),
            sql`not exists (
              select 1 from hotel_rooms
              where hotel_rooms.hotel_id = ${hotels.id}
                and hotel_rooms.available_rooms > 0
                and hotel_rooms.has_breakfast = true
            )`,
          )!,
        );
      }
    }

    if (query.hasFreeCancellation !== undefined) {
      if (query.hasFreeCancellation) {
        conditions.push(
          sql`exists (
            select 1 from hotel_rooms
            where hotel_rooms.hotel_id = ${hotels.id}
              and hotel_rooms.available_rooms > 0
              and hotel_rooms.has_free_cancellation = true
          )`,
        );
      } else {
        conditions.push(
          sql`not exists (
            select 1 from hotel_rooms
            where hotel_rooms.hotel_id = ${hotels.id}
              and hotel_rooms.available_rooms > 0
              and hotel_rooms.has_free_cancellation = true
          )`,
        );
      }
    }

    const minPrice = query.minPrice;
    if (minPrice !== undefined) {
      conditions.push(gte(hotels.pricePerNight, minPrice.toString()));
    }

    const maxPrice = query.maxPrice ?? query.maxPricePerNight;
    if (maxPrice !== undefined) {
      conditions.push(lte(hotels.pricePerNight, maxPrice.toString()));
    }

    let selectQuery = this.db
      .select({
        id: hotels.id,
        name: hotels.name,
        description: hotels.description,
        address: hotels.address,
        city: hotels.city,
        stars: hotels.stars,
        locationTag: hotels.locationTag,
        imageUrl: hotels.imageUrl,
        tags: hotels.tags,
        hasBreakfast: hotels.hasBreakfast,
        availableRooms: hotels.availableRooms,
        pricePerNight: hotels.pricePerNight,
      })
      .from(hotels)
      .where(and(...conditions));

    if (query.sortBy === 'price_asc') {
      selectQuery = selectQuery.orderBy(asc(hotels.pricePerNight)) as typeof selectQuery;
    } else if (query.sortBy === 'price_desc') {
      selectQuery = selectQuery.orderBy(desc(hotels.pricePerNight)) as typeof selectQuery;
    }

    return selectQuery;
  }

  async getHotelRooms(hotelId: string, query?: GetHotelRoomsDto): Promise<HotelRoomResponseDto[]> {
    const [hotel] = await this.db
      .select({ id: hotels.id })
      .from(hotels)
      .where(eq(hotels.id, hotelId))
      .limit(1);

    if (!hotel) {
      throw new NotFoundException('Hotel not found');
    }

    const nightsCount = this.resolveNights(query?.checkIn, query?.checkOut);

    const rooms = await this.db
      .select({
        id: hotelRooms.id,
        hotelId: hotelRooms.hotelId,
        name: hotelRooms.name,
        imageUrl: hotelRooms.imageUrl,
        capacityAdults: hotelRooms.capacityAdults,
        capacityChildren: hotelRooms.capacityChildren,
        hasBreakfast: hotelRooms.hasBreakfast,
        hasFreeCancellation: hotelRooms.hasFreeCancellation,
        tags: hotelRooms.tags,
        availableRooms: hotelRooms.availableRooms,
        pricePerNight: hotelRooms.pricePerNight,
      })
      .from(hotelRooms)
      .where(and(eq(hotelRooms.hotelId, hotelId), gt(hotelRooms.availableRooms, 0)));

    if (nightsCount === undefined) return rooms;

    return rooms.map((room) => ({
      ...room,
      totalPrice: (Number(room.pricePerNight) * nightsCount).toFixed(2),
    }));
  }

  async bookHotel(dto: CreateBookingDto): Promise<BookingResponseDto> {
    const roomsCount = dto.roomsCount ?? 1;

    this.resolveNights(dto.checkIn, dto.checkOut);

    let hotelIdToSync: string | undefined;

    const booking = await this.db.transaction(async (tx) => {
      const [room] = await tx
        .select()
        .from(hotelRooms)
        .where(eq(hotelRooms.id, dto.resourceId))
        .for('update')
        .limit(1);

      if (!room) {
        throw new NotFoundException('Hotel room not found');
      }

      if (room.availableRooms < roomsCount) {
        throw new ConflictException('Not enough available rooms');
      }

      hotelIdToSync = room.hotelId;

      await tx
        .update(hotelRooms)
        .set({
          availableRooms: sql`${hotelRooms.availableRooms} - ${roomsCount}`,
        })
        .where(eq(hotelRooms.id, dto.resourceId));

      await tx
        .update(hotels)
        .set({
          availableRooms: sql`greatest(0, ${hotels.availableRooms} - ${roomsCount})`,
        })
        .where(eq(hotels.id, room.hotelId));

      const [newBooking] = await tx
        .insert(hotelBookings)
        .values({
          hotelId: room.hotelId,
          roomId: room.id,
          roomsCount,
          bookingReference: dto.bookingReference,
          checkIn: dto.checkIn,
          checkOut: dto.checkOut,
          status: BookingStatus.CONFIRMED,
        })
        .returning();

      return {
        id: newBooking.id,
        bookingReference: newBooking.bookingReference,
        roomId: newBooking.roomId!,
        roomsCount: newBooking.roomsCount,
        checkIn: newBooking.checkIn,
        checkOut: newBooking.checkOut,
        status: newBooking.status,
        createdAt: newBooking.createdAt,
      };
    });

    if (hotelIdToSync) {
      try {
        await this.hotelsSearchService.syncHotelById(hotelIdToSync);
      } catch (err) {
        this.logger.error(
          `Failed to sync hotel ${hotelIdToSync} in Elasticsearch after booking: ${(err as Error)?.message}`,
        );
      }
    }

    return booking;
  }

  async cancelHotel(dto: CancelBookingDto): Promise<CancelBookingResponseDto> {
    let hotelIdToSync: string | undefined;

    const cancelResult = await this.db.transaction(async (tx) => {
      const [booking] = await tx
        .select()
        .from(hotelBookings)
        .where(eq(hotelBookings.id, dto.bookingId))
        .for('update')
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

      hotelIdToSync = booking.hotelId ?? undefined;
      const restoreCount = booking.roomsCount ?? 1;

      if (booking.roomId) {
        const [room] = await tx
          .select({ hotelId: hotelRooms.hotelId })
          .from(hotelRooms)
          .where(eq(hotelRooms.id, booking.roomId))
          .limit(1);

        if (room && !hotelIdToSync) {
          hotelIdToSync = room.hotelId;
        }

        await tx
          .update(hotelRooms)
          .set({
            availableRooms: sql`${hotelRooms.availableRooms} + ${restoreCount}`,
          })
          .where(eq(hotelRooms.id, booking.roomId));
      }

      if (hotelIdToSync) {
        await tx
          .update(hotels)
          .set({
            availableRooms: sql`${hotels.availableRooms} + ${restoreCount}`,
          })
          .where(eq(hotels.id, hotelIdToSync));
      }

      await tx
        .update(hotelBookings)
        .set({
          status: BookingStatus.CANCELLED,
        })
        .where(eq(hotelBookings.id, booking.id));

      return {
        id: booking.id,
        status: BookingStatus.CANCELLED,
        updatedAt: new Date().toISOString(),
      };
    });

    if (hotelIdToSync) {
      try {
        await this.hotelsSearchService.syncHotelById(hotelIdToSync);
      } catch (err) {
        this.logger.error(
          `Failed to sync hotel ${hotelIdToSync} in Elasticsearch after cancellation: ${(err as Error)?.message}`,
        );
      }
    }

    return cancelResult;
  }

  private resolveNights(checkIn?: string, checkOut?: string): number | undefined {
    if (checkIn && checkOut) {
      const today = new Date().toISOString().slice(0, 10);
      if (checkIn < today) {
        throw new BadRequestException('checkIn date cannot be in the past');
      }

      const inTime = new Date(`${checkIn}T00:00:00Z`).getTime();
      const outTime = new Date(`${checkOut}T00:00:00Z`).getTime();
      const nights = Math.round((outTime - inTime) / 86_400_000);

      if (!Number.isFinite(nights) || nights <= 0) {
        throw new BadRequestException('checkOut must be after checkIn');
      }
      return nights;
    }
    if (checkIn || checkOut) {
      throw new BadRequestException('Both checkIn and checkOut must be provided');
    }
    return undefined;
  }
}
