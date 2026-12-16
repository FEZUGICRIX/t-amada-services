import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, ilike, inArray, lte, ne, or, sql, SQL } from 'drizzle-orm';
import {
  BookingChaosOptions,
  BookingStatus,
  computeSimulatedPrice,
  createDrizzleIdempotencyStore,
  executeIdempotent,
  HealthResponseDto,
  readBookingChaosConfig,
  rollBookingChaos,
  throwSimulatedBookingError,
} from '@t-amada/common';
import { DRIZZLE, DrizzleDB } from './db/database.module';
import { hotelBookings, hotelRooms, hotels, idempotencyKeys, type HotelRoom } from './db/schema';
import { BookingResponseDto, BookingRoomItemResponseDto } from './dto/booking-response.dto';
import { CancelBookingResponseDto } from './dto/cancel-booking-response.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { GetHotelRoomsDto } from './dto/get-hotel-rooms.dto';
import { HotelResponseDto } from './dto/hotel-response.dto';
import { HotelRoomResponseDto } from './dto/hotel-room-response.dto';
import { SearchHotelsDto } from './dto/search-hotels.dto';
import { HotelsSearchService } from './elasticsearch/hotels-search.service';
import { resolveGuestRequirements } from './elasticsearch/hotels-search.types';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type DrizzleTx = Parameters<Parameters<DrizzleDB['transaction']>[0]>[0];
type RequestedRoomQuantity = { roomId: string; quantity: number };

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

    const guestRequirements = resolveGuestRequirements(query);
    if (guestRequirements && guestRequirements.requiredGuests > 0) {
      conditions.push(
        sql`coalesce((
          select sum(hotel_rooms.available_rooms * (hotel_rooms.capacity_adults + hotel_rooms.capacity_children))
          from hotel_rooms
          where hotel_rooms.hotel_id = ${hotels.id}
            and hotel_rooms.available_rooms > 0
        ), 0) >= ${guestRequirements.requiredGuests}`,
      );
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
          or(
            eq(hotels.hasFreeCancellation, true),
            sql`exists (
              select 1 from hotel_rooms
              where hotel_rooms.hotel_id = ${hotels.id}
                and hotel_rooms.available_rooms > 0
                and hotel_rooms.has_free_cancellation = true
            )`,
          )!,
        );
      } else {
        conditions.push(
          and(
            eq(hotels.hasFreeCancellation, false),
            sql`not exists (
              select 1 from hotel_rooms
              where hotel_rooms.hotel_id = ${hotels.id}
                and hotel_rooms.available_rooms > 0
                and hotel_rooms.has_free_cancellation = true
            )`,
          )!,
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
        hasFreeCancellation: hotels.hasFreeCancellation,
        cancellationPolicy: hotels.cancellationPolicy,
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
        category: hotelRooms.category,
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

    return rooms.map((room) => ({
      ...room,
      totalCapacity: room.capacityAdults + room.capacityChildren,
      ...(nightsCount !== undefined
        ? { totalPrice: (Number(room.pricePerNight) * nightsCount).toFixed(2) }
        : {}),
    }));
  }

  async bookHotel(
    dto: CreateBookingDto,
    idempotencyKey?: string,
    chaosOptions?: BookingChaosOptions,
  ): Promise<BookingResponseDto> {
    const nightsCount = this.resolveNights(dto.checkIn, dto.checkOut) ?? 1;
    const chaosConfig = chaosOptions?.config ?? readBookingChaosConfig();
    const chaosRng = chaosOptions?.rng ?? Math.random;

    let hotelIdToSync: string | undefined;

    const booking = await this.db.transaction(async (tx) => {
      const { response } = await executeIdempotent<BookingResponseDto>({
        idempotencyKey,
        payload: dto,
        store: createDrizzleIdempotencyStore(tx, idempotencyKeys, eq),
        execute: async () => {
          const chaosOutcome = rollBookingChaos(chaosConfig, chaosRng);
          if (chaosOutcome === 'ERROR') {
            throwSimulatedBookingError({
              serviceName: 'hotel-service',
              bookingReference: dto.bookingReference,
              logger: this.logger,
              rng: chaosRng,
            });
          }

          const requestedItems = await this.resolveRequestedRooms(tx, dto);
          const totalRoomsCount = requestedItems.reduce((sum, item) => sum + item.quantity, 0);
          const sortedItems = [...requestedItems].sort((a, b) => a.roomId.localeCompare(b.roomId));
          const roomById = new Map<string, HotelRoom>();

          for (const item of sortedItems) {
            const [updatedRoom] = await tx
              .update(hotelRooms)
              .set({ availableRooms: sql`${hotelRooms.availableRooms} - ${item.quantity}` })
              .where(
                and(
                  eq(hotelRooms.id, item.roomId),
                  eq(hotelRooms.hotelId, dto.resourceId),
                  gte(hotelRooms.availableRooms, item.quantity),
                ),
              )
              .returning();

            if (!updatedRoom) {
              const [existingRoom] = await tx
                .select({ id: hotelRooms.id, hotelId: hotelRooms.hotelId })
                .from(hotelRooms)
                .where(eq(hotelRooms.id, item.roomId))
                .limit(1);

              if (!existingRoom) {
                throw new NotFoundException('Hotel room not found');
              }

              if (existingRoom.hotelId !== dto.resourceId) {
                throw new BadRequestException(
                  'Booked rooms do not belong to the specified hotel resourceId',
                );
              }

              throw new ConflictException('Not enough available rooms');
            }

            roomById.set(item.roomId, updatedRoom);
          }

          const hotelId = dto.resourceId;
          hotelIdToSync = hotelId;

          await tx
            .update(hotels)
            .set({
              availableRooms: sql`greatest(0, ${hotels.availableRooms} - ${totalRoomsCount})`,
            })
            .where(eq(hotels.id, hotelId));

          const responseItems: BookingRoomItemResponseDto[] = requestedItems.map((item) => {
            const room = roomById.get(item.roomId)!;
            return {
              roomId: room.id,
              roomName: room.name,
              quantity: item.quantity,
              pricePerNight: room.pricePerNight,
            };
          });

          const [newBooking] = await tx
            .insert(hotelBookings)
            .values({
              hotelId,
              roomId: requestedItems[0].roomId,
              roomsCount: totalRoomsCount,
              items: responseItems,
              bookingReference: dto.bookingReference,
              checkIn: dto.checkIn,
              checkOut: dto.checkOut,
              status: BookingStatus.CONFIRMED,
            })
            .returning();

          const basePrice =
            responseItems.reduce(
              (sum, item) => sum + Number(item.pricePerNight) * item.quantity,
              0,
            ) * nightsCount;

          const { price, priceChanged } = computeSimulatedPrice({
            basePrice,
            serviceName: 'hotel-service',
            bookingReference: dto.bookingReference,
            config: chaosConfig,
            logger: this.logger,
            rng: chaosRng,
            shouldChangePrice: chaosOutcome === 'PRICE_CHANGE',
          });

          return {
            id: newBooking.id,
            bookingReference: newBooking.bookingReference,
            hotelId: newBooking.hotelId,
            roomId: newBooking.roomId!,
            roomsCount: newBooking.roomsCount,
            items: newBooking.items,
            checkIn: newBooking.checkIn,
            checkOut: newBooking.checkOut,
            status: newBooking.status,
            price,
            priceChanged,
            createdAt: newBooking.createdAt,
          };
        },
      });

      return response;
    });

    if (hotelIdToSync) {
      await this.syncHotelIndex(hotelIdToSync, 'booking');
    }
    return booking;
  }

  async cancelHotel(dto: CancelBookingDto): Promise<CancelBookingResponseDto> {
    let hotelIdToSync: string | undefined;

    const cancelResult = await this.db.transaction(async (tx) => {
      const [cancelledBooking] = await tx
        .update(hotelBookings)
        .set({ status: BookingStatus.CANCELLED })
        .where(
          and(
            eq(hotelBookings.id, dto.bookingId),
            ne(hotelBookings.status, BookingStatus.CANCELLED),
          ),
        )
        .returning();

      if (!cancelledBooking) {
        const [existingBooking] = await tx
          .select({ id: hotelBookings.id, status: hotelBookings.status })
          .from(hotelBookings)
          .where(eq(hotelBookings.id, dto.bookingId))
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

      hotelIdToSync = cancelledBooking.hotelId ?? undefined;

      const toRestore: RequestedRoomQuantity[] =
        cancelledBooking.items?.length > 0
          ? cancelledBooking.items.map((item) => ({ roomId: item.roomId, quantity: item.quantity }))
          : cancelledBooking.roomId
            ? [{ roomId: cancelledBooking.roomId, quantity: cancelledBooking.roomsCount ?? 1 }]
            : [];

      if (toRestore.length > 0) {
        const sortedToRestore = [...toRestore].sort((a, b) => a.roomId.localeCompare(b.roomId));
        for (const item of sortedToRestore) {
          const [restoredRoom] = await tx
            .update(hotelRooms)
            .set({ availableRooms: sql`${hotelRooms.availableRooms} + ${item.quantity}` })
            .where(eq(hotelRooms.id, item.roomId))
            .returning({ hotelId: hotelRooms.hotelId });

          if (!hotelIdToSync && restoredRoom) {
            hotelIdToSync = restoredRoom.hotelId;
          }
        }
      }

      const totalRestoreCount =
        toRestore.length > 0
          ? toRestore.reduce((sum, item) => sum + item.quantity, 0)
          : (cancelledBooking.roomsCount ?? 1);

      if (hotelIdToSync) {
        await tx
          .update(hotels)
          .set({ availableRooms: sql`${hotels.availableRooms} + ${totalRestoreCount}` })
          .where(eq(hotels.id, hotelIdToSync));
      }

      return {
        id: cancelledBooking.id,
        status: cancelledBooking.status,
        updatedAt: new Date().toISOString(),
      };
    });

    await this.syncHotelIndex(hotelIdToSync, 'cancellation');
    return cancelResult;
  }

  private async resolveRequestedRooms(
    tx: DrizzleTx,
    dto: CreateBookingDto,
  ): Promise<RequestedRoomQuantity[]> {
    const aggregated = new Map<string, number>();
    let hotelRoomsCache: { id: string; name: string }[] | undefined;

    for (const roomDetail of dto.rooms) {
      let resolvedRoomId =
        roomDetail.roomId ??
        (roomDetail.variantId && UUID_REGEX.test(roomDetail.variantId)
          ? roomDetail.variantId
          : undefined);

      if (!resolvedRoomId && roomDetail.category?.trim()) {
        hotelRoomsCache ??= await tx
          .select({ id: hotelRooms.id, name: hotelRooms.name })
          .from(hotelRooms)
          .where(eq(hotelRooms.hotelId, dto.resourceId));

        const normalizedCategory = roomDetail.category.trim().toLowerCase();
        resolvedRoomId = hotelRoomsCache.find(
          (candidate) => candidate.name.trim().toLowerCase() === normalizedCategory,
        )?.id;
      }

      if (!resolvedRoomId) {
        throw new BadRequestException(
          'Each entry in rooms[] must reference a valid roomId, UUID variantId, or matching room category',
        );
      }

      aggregated.set(
        resolvedRoomId,
        (aggregated.get(resolvedRoomId) ?? 0) + (roomDetail.quantity ?? 1),
      );
    }

    return Array.from(aggregated.entries(), ([roomId, quantity]) => ({ roomId, quantity }));
  }

  private async syncHotelIndex(hotelId: string | undefined, action: string): Promise<void> {
    if (!hotelId) return;
    try {
      await this.hotelsSearchService.syncHotelById(hotelId);
    } catch (err) {
      this.logger.error(
        `Failed to sync hotel ${hotelId} in Elasticsearch after ${action}: ${(err as Error)?.message}`,
      );
    }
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
