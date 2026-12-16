import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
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
import { flightBookings, flights, idempotencyKeys } from './db/schema';
import { BookingResponseDto } from './dto/booking-response.dto';
import { CancelBookingResponseDto } from './dto/cancel-booking-response.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CityResponseDto } from './dto/city-response.dto';
import { BookFlightDto } from './dto/create-booking.dto';
import { FlightResponseDto } from './dto/flight-response.dto';
import { SearchCitiesDto } from './dto/search-cities.dto';
import { SearchFlightsDto } from './dto/search-flights.dto';
import { CitiesSearchService } from './elasticsearch/cities-search.service';
import { POPULAR_CITIES } from './elasticsearch/city-metadata';

const MIN_DEPARTURE_LEAD_HOURS = 2;
const MIN_DEPARTURE_LEAD_MS = MIN_DEPARTURE_LEAD_HOURS * 60 * 60 * 1000;

@Injectable()
export class AppService {
  private readonly logger = new Logger(AppService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly citiesSearchService: CitiesSearchService,
  ) {}

  getHealth(): HealthResponseDto {
    return {
      status: 'ok',
      service: process.env.SERVICE_NAME || 'flight-service',
      timestamp: new Date().toISOString(),
    };
  }

  async getCities(query: SearchCitiesDto): Promise<CityResponseDto[]> {
    try {
      return await this.citiesSearchService.searchCities(query);
    } catch (error) {
      this.logger.warn(
        `Elasticsearch cities search failed: ${(error as Error)?.message}. Falling back to PostgreSQL query.`,
      );
      return this.getCitiesFromDb(query);
    }
  }

  private async getCitiesFromDb(query: SearchCitiesDto): Promise<CityResponseDto[]> {
    const limit = query.limit && query.limit > 0 ? query.limit : 10;
    const search = query.query?.trim();
    const pattern = search ? `%${search.replace(/[%_\\]/g, '\\$&')}%` : undefined;

    const dep = this.db
      .select({ name: flights.departureCity })
      .from(flights)
      .where(pattern ? ilike(flights.departureCity, pattern) : undefined);

    const arr = this.db
      .select({ name: flights.arrivalCity })
      .from(flights)
      .where(pattern ? ilike(flights.arrivalCity, pattern) : undefined);

    const dbCities = (await dep.union(arr))
      .map((r) => r.name.trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'ru'));

    const matchingPopular = POPULAR_CITIES.filter(
      (city) => !search || city.toLowerCase().includes(search.toLowerCase()),
    );

    const uniqueCities = new Map<string, string>();
    for (const city of [...matchingPopular, ...dbCities]) {
      const key = city.toLowerCase();
      if (!uniqueCities.has(key)) uniqueCities.set(key, city);
    }

    return Array.from(uniqueCities.values())
      .slice(0, limit)
      .map((name) => ({ name, country: 'Россия' }));
  }

  async searchFlights(query: SearchFlightsDto): Promise<FlightResponseDto[]> {
    const adultsCount = query.adultsCount ?? 1;
    const childrenCount = query.childrenCount ?? 0;
    const seatsNeeded = adultsCount + childrenCount;
    const minDepartureTime = new Date(Date.now() + MIN_DEPARTURE_LEAD_MS);

    const conditions: SQL[] = [
      gte(flights.availableSeats, seatsNeeded > 0 ? seatsNeeded : 1),
      gte(flights.departureTime, minDepartureTime),
    ];

    if (query.minSeats !== undefined) {
      conditions.push(gte(flights.availableSeats, query.minSeats));
    }

    if (query.origin) {
      const pattern = `%${query.origin.trim()}%`;
      conditions.push(
        or(ilike(flights.departureCity, pattern), ilike(flights.departureAirport, pattern))!,
      );
    }

    if (query.destination) {
      const pattern = `%${query.destination.trim()}%`;
      conditions.push(
        or(ilike(flights.arrivalCity, pattern), ilike(flights.arrivalAirport, pattern))!,
      );
    }

    if (query.stops === 'direct') {
      conditions.push(eq(flights.stopsCount, 0));
    } else if (query.stops === 'with-stops') {
      conditions.push(gt(flights.stopsCount, 0));
    }

    if (query.maxStops !== undefined) {
      conditions.push(lte(flights.stopsCount, query.maxStops));
    }

    if (query.date) {
      const datePart = query.date.includes('T') ? query.date.split('T')[0] : query.date;
      const startOfDay = new Date(`${datePart}T00:00:00.000+03:00`);
      const endOfDay = new Date(`${datePart}T23:59:59.999+03:00`);

      conditions.push(gte(flights.departureTime, startOfDay));
      conditions.push(lte(flights.departureTime, endOfDay));
    }

    if (query.flightClass) {
      conditions.push(eq(flights.flightClass, query.flightClass));
    }

    if (query.airlines && query.airlines.length > 0) {
      const airlineCodes = Array.from(
        new Set([...query.airlines, ...query.airlines.map((a) => a.toUpperCase())]),
      );
      conditions.push(
        or(
          inArray(flights.airlineCode, airlineCodes),
          inArray(flights.airlineName, query.airlines),
        )!,
      );
    }

    if (query.hasBaggage !== undefined) {
      conditions.push(eq(flights.hasBaggage, query.hasBaggage));
    }

    if (query.minPrice !== undefined) {
      conditions.push(gte(flights.price, query.minPrice.toString()));
    }

    if (query.maxPrice !== undefined) {
      conditions.push(lte(flights.price, query.maxPrice.toString()));
    }

    let orderByClause: SQL;
    if (query.sortBy === 'price_asc') {
      orderByClause = asc(flights.price);
    } else if (query.sortBy === 'price_desc') {
      orderByClause = desc(flights.price);
    } else {
      orderByClause = asc(flights.departureTime);
    }

    const results = await this.db
      .select({
        id: flights.id,
        flightNumber: flights.flightNumber,
        airlineCode: flights.airlineCode,
        airlineName: flights.airlineName,
        departureCity: flights.departureCity,
        arrivalCity: flights.arrivalCity,
        departureAirport: flights.departureAirport,
        arrivalAirport: flights.arrivalAirport,
        departureTime: flights.departureTime,
        arrivalTime: flights.arrivalTime,
        departureUtcOffsetMinutes: flights.departureUtcOffsetMinutes,
        arrivalUtcOffsetMinutes: flights.arrivalUtcOffsetMinutes,
        stopsCount: flights.stopsCount,
        stops: flights.stops,
        segmentMinutes: flights.segmentMinutes,
        hasBaggage: flights.hasBaggage,
        baggageWeightKg: flights.baggageWeightKg,
        flightClass: flights.flightClass,
        flightType: flights.flightType,
        availableSeats: flights.availableSeats,
        price: flights.price,
      })
      .from(flights)
      .where(and(...conditions))
      .orderBy(orderByClause);

    return results.map((flight) => {
      const departureDate = new Date(flight.departureTime);
      const arrivalDate = new Date(flight.arrivalTime);
      const durationMinutes = Math.round((arrivalDate.getTime() - departureDate.getTime()) / 60000);

      const depLocalMs = departureDate.getTime() + flight.departureUtcOffsetMinutes * 60_000;
      const arrLocalMs = arrivalDate.getTime() + flight.arrivalUtcOffsetMinutes * 60_000;
      const depCalendarDay = Math.floor(depLocalMs / 86_400_000);
      const arrCalendarDay = Math.floor(arrLocalMs / 86_400_000);
      const arrivalDayOffset = Math.max(0, arrCalendarDay - depCalendarDay);

      const segmentMinutes =
        flight.stopsCount === 0 && (!flight.segmentMinutes || flight.segmentMinutes.length === 0)
          ? [durationMinutes]
          : (flight.segmentMinutes ?? []);

      const basePrice = Number(flight.price);
      const totalPriceValue = adultsCount * basePrice + childrenCount * basePrice * 0.7;
      const totalPrice = totalPriceValue.toFixed(2);

      return {
        ...flight,
        durationMinutes,
        arrivalDayOffset,
        segmentMinutes,
        stops: flight.stops ?? [],
        totalPrice,
      };
    });
  }

  async bookFlight(
    dto: BookFlightDto,
    idempotencyKey?: string,
    chaosOptions?: BookingChaosOptions,
  ): Promise<BookingResponseDto> {
    const adultsCount =
      dto.adultsCount !== undefined
        ? dto.adultsCount
        : dto.passengersCount !== undefined
          ? dto.passengersCount
          : 1;
    const childrenCount = dto.childrenCount ?? 0;
    const infantsCount = dto.infantsCount ?? 0;
    const seatsToDeduct = adultsCount + childrenCount;
    const chaosConfig = chaosOptions?.config ?? readBookingChaosConfig();
    const chaosRng = chaosOptions?.rng ?? Math.random;

    return this.db.transaction(async (tx) => {
      const { response } = await executeIdempotent<BookingResponseDto>({
        idempotencyKey,
        payload: dto,
        store: createDrizzleIdempotencyStore(tx, idempotencyKeys, eq),
        execute: async () => {
          const chaosOutcome = rollBookingChaos(chaosConfig, chaosRng);
          if (chaosOutcome === 'ERROR') {
            throwSimulatedBookingError({
              serviceName: 'flight-service',
              bookingReference: dto.bookingReference,
              logger: this.logger,
              rng: chaosRng,
            });
          }

          const [updatedFlight] = await tx
            .update(flights)
            .set({
              availableSeats: sql`${flights.availableSeats} - ${seatsToDeduct}`,
            })
            .where(and(eq(flights.id, dto.resourceId), gte(flights.availableSeats, seatsToDeduct)))
            .returning();

          if (!updatedFlight) {
            const [existingFlight] = await tx
              .select({ id: flights.id })
              .from(flights)
              .where(eq(flights.id, dto.resourceId))
              .limit(1);

            if (!existingFlight) {
              throw new NotFoundException('Flight not found');
            }

            throw new ConflictException('Not enough available seats');
          }

          const [booking] = await tx
            .insert(flightBookings)
            .values({
              flightId: dto.resourceId,
              bookingReference: dto.bookingReference,
              passengersCount: seatsToDeduct,
              flightClass: dto.flightClass ?? updatedFlight.flightClass,
              status: BookingStatus.CONFIRMED,
            })
            .returning();

          const unitPrice = Number(updatedFlight.price);
          const basePrice = adultsCount * unitPrice + childrenCount * unitPrice * 0.7;
          const { price, priceChanged } = computeSimulatedPrice({
            basePrice,
            serviceName: 'flight-service',
            bookingReference: dto.bookingReference,
            config: chaosConfig,
            logger: this.logger,
            rng: chaosRng,
            shouldChangePrice: chaosOutcome === 'PRICE_CHANGE',
          });

          return {
            id: booking.id,
            bookingReference: booking.bookingReference,
            status: booking.status,
            passengersCount: booking.passengersCount,
            flightClass: booking.flightClass,
            adultsCount,
            childrenCount,
            infantsCount,
            price,
            priceChanged,
            createdAt: booking.createdAt,
          };
        },
      });

      return response;
    });
  }

  async cancelFlight(dto: CancelBookingDto): Promise<CancelBookingResponseDto> {
    return this.db.transaction(async (tx) => {
      const [cancelledBooking] = await tx
        .update(flightBookings)
        .set({
          status: BookingStatus.CANCELLED,
        })
        .where(
          and(
            eq(flightBookings.id, dto.bookingId),
            ne(flightBookings.status, BookingStatus.CANCELLED),
          ),
        )
        .returning();

      if (!cancelledBooking) {
        const [existingBooking] = await tx
          .select({ id: flightBookings.id, status: flightBookings.status })
          .from(flightBookings)
          .where(eq(flightBookings.id, dto.bookingId))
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

      const seatsToRestore = cancelledBooking.passengersCount ?? 1;

      await tx
        .update(flights)
        .set({
          availableSeats: sql`${flights.availableSeats} + ${seatsToRestore}`,
        })
        .where(eq(flights.id, cancelledBooking.flightId));

      return {
        id: cancelledBooking.id,
        status: cancelledBooking.status,
        updatedAt: new Date().toISOString(),
      };
    });
  }
}
