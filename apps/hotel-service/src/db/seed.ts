import 'dotenv/config';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { and, eq, notExists, notInArray } from 'drizzle-orm';
import { Client } from '@elastic/elasticsearch';
import { ensureDrizzleSchema } from '@t-amada/common';
import * as schema from './schema';
import { hotelBookings, hotelRooms, hotels, type HotelRoomCategory } from './schema';
import { syncAllHotels } from '../elasticsearch/hotels-sync';

interface RoomSeed {
  name: string;
  category: HotelRoomCategory;
  imageUrl: string;
  capacityAdults: number;
  capacityChildren: number;
  hasBreakfast: boolean;
  hasFreeCancellation: boolean;
  tags: string[];
  availableRooms: number;
  pricePerNight: string;
}

interface HotelSeedInput {
  name: string;
  description: string;
  address: string;
  city: string;
  stars: number;
  locationTag: string;
  imageUrl: string;
  tags: string[];
  hasBreakfast?: boolean;
  hasFreeCancellation: boolean;
  cancellationPolicy: string;
}

const roomTemplates: Record<string, RoomSeed[]> = {
  // ==========================================
  // Сочи (5 отелей: 3*, 4*, 5*)
  // ==========================================
  'Radisson Blu Resort & Congress Centre': [
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1611892440504-42a792e24d32',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: ['Wi-Fi', 'Кондиционер', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 20,
      pricePerNight: '8500.00',
    },
    {
      name: 'Стандарт с завтраком',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1590490360182-c33d57733427',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Wi-Fi', 'Завтрак включён', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 15,
      pricePerNight: '9500.00',
    },
    {
      name: 'Люкс семейный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1578683010236-d716f9a3f461',
      capacityAdults: 2,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Вид на море', 'Балкон', 'Завтрак включён', 'Гостиная зона', 'Кофемашина'],
      availableRooms: 15,
      pricePerNight: '14500.00',
    },
    {
      name: 'Представительский люкс на 5 гостей',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1587985064135-0571b93b16a7',
      capacityAdults: 4,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Две спальни', 'Терраса', 'Завтрак включён', 'Гостиная зона', 'Кофемашина'],
      availableRooms: 6,
      pricePerNight: '24000.00',
    },
  ],
  'Grand Hotel Polyana': [
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304',
      capacityAdults: 2,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Вид на горы', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 15,
      pricePerNight: '12000.00',
    },
    {
      name: 'Улучшенный комфорт',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1618773928121-c32242e63f39',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Балкон', 'Smart TV', 'Сейф', 'Мини-холодильник', 'Фен'],
      availableRooms: 10,
      pricePerNight: '14000.00',
    },
    {
      name: 'Люкс семейный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1591088398332-8a7791972843',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Панорамный вид', 'Две спальни', 'Гостиная зона', 'Кофемашина', 'Халат и тапочки'],
      availableRooms: 10,
      pricePerNight: '22000.00',
    },
  ],
  'Marriott Krasnaya Polyana': [
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Вид на горы', 'King size кровать', 'Завтрак включён', 'Smart TV', 'Сейф'],
      availableRooms: 10,
      pricePerNight: '16000.00',
    },
    {
      name: 'Люкс семейный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1596394516093-501ba68a0ba6',
      capacityAdults: 2,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: [
        'Балкон с видом на горы',
        'Гостиная зона',
        'Завтрак включён',
        'Кофемашина',
        'Халат и тапочки',
      ],
      availableRooms: 8,
      pricePerNight: '25000.00',
    },
    {
      name: 'Президентский люкс',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1587985064135-0571b93b16a7',
      capacityAdults: 4,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Панорамная терраса', 'Джакузи', 'Завтрак включён', 'Гостиная зона', 'Кофемашина'],
      availableRooms: 7,
      pricePerNight: '45000.00',
    },
  ],
  'Bridge Resort Sochi': [
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1609766857041-ed402ea8069a',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Wi-Fi', 'Кондиционер', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 20,
      pricePerNight: '6500.00',
    },
    {
      name: 'Стандарт комфорт',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1584132967334-10e028bd69f7',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Балкон', 'Smart TV', 'Сейф', 'Мини-холодильник', 'Фен'],
      availableRooms: 10,
      pricePerNight: '7800.00',
    },
    {
      name: 'Люкс семейный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1590381105924-c72589b9ef3f',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Две комнаты', 'Вид на море', 'Гостиная зона', 'Кофемашина', 'Халат и тапочки'],
      availableRooms: 10,
      pricePerNight: '12000.00',
    },
  ],
  'City Park Hotel Sochi': [
    {
      name: 'Эконом одноместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1598928636135-d146006ff4be',
      capacityAdults: 1,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: ['Wi-Fi', 'Кондиционер', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 25,
      pricePerNight: '3200.00',
    },
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1595576508898-0ad5c879a061',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: ['Балкон', 'Рядом набережная', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 30,
      pricePerNight: '3900.00',
    },
    {
      name: 'Семейный двухкомнатный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1611048267451-e6ed903d4a38',
      capacityAdults: 3,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: ['Кухонный уголок', 'Для семьи', 'Гостиная зона', 'Кофемашина', 'Халат и тапочки'],
      availableRooms: 12,
      pricePerNight: '6400.00',
    },
  ],

  // ==========================================
  // Москва (4 отеля: 3*, 3*, 4*, 5*)
  // ==========================================
  'Cosmos Moscow Hotel': [
    {
      name: 'Эконом одноместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1598928636135-d146006ff4be',
      capacityAdults: 1,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: ['Wi-Fi', 'Односпальная кровать', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 50,
      pricePerNight: '3500.00',
    },
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1595576508898-0ad5c879a061',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: ['Wi-Fi', 'Кондиционер', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 40,
      pricePerNight: '4500.00',
    },
    {
      name: 'Стандарт с завтраком',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1611048267451-e6ed903d4a38',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Вид на ВДНХ', 'Завтрак включён', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 30,
      pricePerNight: '5800.00',
    },
    {
      name: 'Люкс семейный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1590381105924-c72589b9ef3f',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Гостиная', 'Панорамный вид', 'Завтрак включён', 'Гостиная зона', 'Кофемашина'],
      availableRooms: 12,
      pricePerNight: '9200.00',
    },
  ],
  'Izmailovo Beta Hotel': [
    {
      name: 'Стандарт одноместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1598928636135-d146006ff4be',
      capacityAdults: 1,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Wi-Fi', 'Рабочая зона', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 35,
      pricePerNight: '2900.00',
    },
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1609766857041-ed402ea8069a',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Метро рядом', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 45,
      pricePerNight: '3600.00',
    },
    {
      name: 'Семейный трёхместный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1591088398332-8a7791972843',
      capacityAdults: 3,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Две комнаты', 'Для семьи', 'Гостиная зона', 'Кофемашина', 'Халат и тапочки'],
      availableRooms: 15,
      pricePerNight: '5900.00',
    },
  ],
  'Novotel Moscow City': [
    {
      name: 'Стандарт без завтрака',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1611892440504-42a792e24d32',
      capacityAdults: 2,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Москва-Сити', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 25,
      pricePerNight: '8900.00',
    },
    {
      name: 'Супериор с завтраком',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1618773928121-c32242e63f39',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: true,
      hasFreeCancellation: false,
      tags: ['Панорамные окна', 'Завтрак включён', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 20,
      pricePerNight: '11200.00',
    },
    {
      name: 'Люкс Бизнес',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1578683010236-d716f9a3f461',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: false,
      tags: ['Фитнес и хамам', 'Гостиная зона', 'Завтрак включён', 'Кофемашина', 'Халат и тапочки'],
      availableRooms: 10,
      pricePerNight: '18500.00',
    },
  ],
  'Four Seasons Hotel Moscow': [
    {
      name: 'Делюкс с видом на город',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Кремль рядом', 'Мраморная ванная', 'Завтрак включён', 'Smart TV', 'Сейф'],
      availableRooms: 12,
      pricePerNight: '28000.00',
    },
    {
      name: 'Премьер Люкс',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1596394516093-501ba68a0ba6',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: [
        'Вид на Манежную площадь',
        'Спа-доступ',
        'Завтрак включён',
        'Гостиная зона',
        'Кофемашина',
      ],
      availableRooms: 6,
      pricePerNight: '48000.00',
    },
  ],

  // ==========================================
  // Санкт-Петербург (3 отеля: 3*, 4*, 5*)
  // ==========================================
  'Grand Hotel Europe': [
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1611892440504-42a792e24d32',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: ['Исторический интерьер', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 15,
      pricePerNight: '13000.00',
    },
    {
      name: 'Делюкс с завтраком',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1590490360182-c33d57733427',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Мраморная ванна', 'Завтрак включён', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 10,
      pricePerNight: '16500.00',
    },
    {
      name: 'Люкс с видом на площадь Искусств',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1578683010236-d716f9a3f461',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: [
        'Вид на площадь Искусств',
        'Гостиная',
        'Завтрак включён',
        'Гостиная зона',
        'Кофемашина',
      ],
      availableRooms: 5,
      pricePerNight: '28000.00',
    },
  ],
  'Azimut Hotel Saint-Petersburg': [
    {
      name: 'Смарт стандарт',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1609766857041-ed402ea8069a',
      capacityAdults: 2,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Панорамный вид', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 30,
      pricePerNight: '5200.00',
    },
    {
      name: 'Комфорт комфорт',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1584132967334-10e028bd69f7',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Вид на Фонтанку', 'Smart TV', 'Сейф', 'Мини-холодильник', 'Фен'],
      availableRooms: 22,
      pricePerNight: '6700.00',
    },
    {
      name: 'Семейный полулюкс',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1591088398332-8a7791972843',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Две спальные зоны', 'Гостиная', 'Гостиная зона', 'Кофемашина', 'Халат и тапочки'],
      availableRooms: 10,
      pricePerNight: '10800.00',
    },
  ],
  'Ibis St. Petersburg Centre': [
    {
      name: 'Стандарт одноместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1598928636135-d146006ff4be',
      capacityAdults: 1,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Московский вокзал', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 28,
      pricePerNight: '3400.00',
    },
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1595576508898-0ad5c879a061',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Кондиционер', 'Звукоизоляция', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 32,
      pricePerNight: '4100.00',
    },
    {
      name: 'Улучшенный семейный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1611048267451-e6ed903d4a38',
      capacityAdults: 3,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Диван-кровать', 'В центре', 'Гостиная зона', 'Кофемашина', 'Халат и тапочки'],
      availableRooms: 8,
      pricePerNight: '6900.00',
    },
  ],

  // ==========================================
  // Екатеринбург (3 отеля: 3*, 4*, 5*)
  // ==========================================
  'Hyatt Regency Ekaterinburg': [
    {
      name: 'Стандарт King',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: ['King size кровать', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 20,
      pricePerNight: '8900.00',
    },
    {
      name: 'Клубный номер с завтраком',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1618773928121-c32242e63f39',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Доступ в Regency Club', 'Вид на набережную', 'Завтрак включён', 'Smart TV', 'Сейф'],
      availableRooms: 15,
      pricePerNight: '11500.00',
    },
    {
      name: 'Представительский люкс',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1591088398332-8a7791972843',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: [
        'Панорамный вид на городской пруд',
        'Гостиная',
        'Завтрак включён',
        'Гостиная зона',
        'Кофемашина',
      ],
      availableRooms: 10,
      pricePerNight: '19000.00',
    },
  ],
  'Novotel Ekaterinburg Centre': [
    {
      name: 'Стандарт без завтрака',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1609766857041-ed402ea8069a',
      capacityAdults: 2,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: ['Центр города', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 24,
      pricePerNight: '5400.00',
    },
    {
      name: 'Супериор комфорт',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1584132967334-10e028bd69f7',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: ['Рабочий стол', 'Smart TV', 'Сейф', 'Мини-холодильник', 'Фен'],
      availableRooms: 18,
      pricePerNight: '6900.00',
    },
    {
      name: 'Люкс семейный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1590381105924-c72589b9ef3f',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: [
        'Просторная гостиная',
        'Халаты и тапочки',
        'Гостиная зона',
        'Кофемашина',
        'Халат и тапочки',
      ],
      availableRooms: 8,
      pricePerNight: '11200.00',
    },
  ],
  'Marins Park Hotel Ekaterinburg': [
    {
      name: 'Стандарт одноместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1598928636135-d146006ff4be',
      capacityAdults: 1,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Рядом с ж/д вокзалом', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 30,
      pricePerNight: '3100.00',
    },
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1595576508898-0ad5c879a061',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Кондиционер', 'Smart TV', 'Сейф', 'Мини-холодильник', 'Фен'],
      availableRooms: 35,
      pricePerNight: '3800.00',
    },
    {
      name: 'Семейный с двумя кроватями',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1611048267451-e6ed903d4a38',
      capacityAdults: 3,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Две комнаты', 'Для семьи', 'Гостиная зона', 'Кофемашина', 'Халат и тапочки'],
      availableRooms: 10,
      pricePerNight: '6200.00',
    },
  ],

  // ==========================================
  // Калининград (3 отеля: 3*, 4*, 5*)
  // ==========================================
  'Crystal House Suite Hotel & SPA': [
    {
      name: 'Супериор с завтраком',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Вид на Нижнее озеро', 'Спа включен', 'Завтрак включён', 'Smart TV', 'Сейф'],
      availableRooms: 16,
      pricePerNight: '13500.00',
    },
    {
      name: 'Люкс с террасой',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1596394516093-501ba68a0ba6',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Терраса', 'Панорамное остекление', 'Завтрак включён', 'Гостиная зона', 'Кофемашина'],
      availableRooms: 8,
      pricePerNight: '21500.00',
    },
  ],
  'Mercure Kaliningrad': [
    {
      name: 'Стандарт без завтрака',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1611892440504-42a792e24d32',
      capacityAdults: 2,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Верхнее озеро', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 22,
      pricePerNight: '6200.00',
    },
    {
      name: 'Привилегия с завтраком',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1590490360182-c33d57733427',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: true,
      hasFreeCancellation: false,
      tags: ['Вид на озеро', 'Завтрак включён', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 16,
      pricePerNight: '7900.00',
    },
    {
      name: 'Люкс семейный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1578683010236-d716f9a3f461',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: false,
      tags: ['Диван-кровать', 'Балкон', 'Завтрак включён', 'Гостиная зона', 'Кофемашина'],
      availableRooms: 8,
      pricePerNight: '12400.00',
    },
  ],
  'Hotel Kaliningrad': [
    {
      name: 'Стандарт одноместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1598928636135-d146006ff4be',
      capacityAdults: 1,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Центр города', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 25,
      pricePerNight: '3300.00',
    },
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1595576508898-0ad5c879a061',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Ленинский проспект', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 30,
      pricePerNight: '4100.00',
    },
    {
      name: 'Полулюкс семейный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1611048267451-e6ed903d4a38',
      capacityAdults: 3,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Гостиная зона', 'Для семьи', 'Кофемашина', 'Халат и тапочки', 'Сейф'],
      availableRooms: 10,
      pricePerNight: '6500.00',
    },
  ],

  // ==========================================
  // Тюмень (3 отеля: 3*, 4*, 4*)
  // ==========================================
  'DoubleTree by Hilton Tyumen': [
    {
      name: 'Стандарт King',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: ['Центр Тюмени', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 20,
      pricePerNight: '6800.00',
    },
    {
      name: 'Делюкс с завтраком',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1618773928121-c32242e63f39',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Фитнес-зал', 'Завтрак включён', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 15,
      pricePerNight: '8400.00',
    },
    {
      name: 'Люкс семейный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1591088398332-8a7791972843',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Гостиная', 'Панорамный вид', 'Завтрак включён', 'Гостиная зона', 'Кофемашина'],
      availableRooms: 7,
      pricePerNight: '13900.00',
    },
  ],
  'Eurasia Business Hotel': [
    {
      name: 'Бизнес стандарт',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1609766857041-ed402ea8069a',
      capacityAdults: 2,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Исторический центр', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 18,
      pricePerNight: '5900.00',
    },
    {
      name: 'Премиум со спа',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1590381105924-c72589b9ef3f',
      capacityAdults: 3,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Спа-центр', 'Гостиная зона', 'Кофемашина', 'Халат и тапочки', 'Сейф'],
      availableRooms: 10,
      pricePerNight: '10500.00',
    },
  ],
  'Vostok Hotel Tyumen': [
    {
      name: 'Стандарт одноместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1598928636135-d146006ff4be',
      capacityAdults: 1,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Уютный номер', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 30,
      pricePerNight: '2800.00',
    },
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1595576508898-0ad5c879a061',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Рядом парк', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 32,
      pricePerNight: '3500.00',
    },
    {
      name: 'Семейный комфорт',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1611048267451-e6ed903d4a38',
      capacityAdults: 3,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Две комнаты', 'Для семьи', 'Гостиная зона', 'Кофемашина', 'Халат и тапочки'],
      availableRooms: 10,
      pricePerNight: '5600.00',
    },
  ],

  // ==========================================
  // Казань (3 отеля: 3*, 4*, 5*)
  // ==========================================
  'Kazan Palace by Tasigo': [
    {
      name: 'Супериор с завтраком',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Историческое здание', 'Спа и бассейн', 'Завтрак включён', 'Smart TV', 'Сейф'],
      availableRooms: 18,
      pricePerNight: '12900.00',
    },
    {
      name: 'Гранд Люкс',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1596394516093-501ba68a0ba6',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Гостиная', 'Панорамные окна', 'Завтрак включён', 'Гостиная зона', 'Кофемашина'],
      availableRooms: 8,
      pricePerNight: '23500.00',
    },
  ],
  'Courtyard by Marriott Kazan Kremlin': [
    {
      name: 'Стандарт без завтрака',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1611892440504-42a792e24d32',
      capacityAdults: 2,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: true,
      tags: ['У Казанского Кремля', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 24,
      pricePerNight: '6400.00',
    },
    {
      name: 'Делюкс с завтраком',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1590490360182-c33d57733427',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Вид на Кремль', 'Завтрак включён', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 18,
      pricePerNight: '8100.00',
    },
    {
      name: 'Люкс семейный',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1578683010236-d716f9a3f461',
      capacityAdults: 3,
      capacityChildren: 2,
      hasBreakfast: true,
      hasFreeCancellation: true,
      tags: ['Две комнаты', 'Терраса', 'Завтрак включён', 'Гостиная зона', 'Кофемашина'],
      availableRooms: 8,
      pricePerNight: '13200.00',
    },
  ],
  'Ibis Kazan Centre': [
    {
      name: 'Стандарт одноместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1598928636135-d146006ff4be',
      capacityAdults: 1,
      capacityChildren: 0,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Улица Баумана', 'Wi-Fi', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 28,
      pricePerNight: '3200.00',
    },
    {
      name: 'Стандарт двухместный',
      category: 'STANDARD',
      imageUrl: 'https://images.unsplash.com/photo-1595576508898-0ad5c879a061',
      capacityAdults: 2,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Центр Казани', 'Кондиционер', 'Smart TV', 'Сейф', 'Мини-холодильник'],
      availableRooms: 34,
      pricePerNight: '3900.00',
    },
    {
      name: 'Семейный номер',
      category: 'SUITE',
      imageUrl: 'https://images.unsplash.com/photo-1611048267451-e6ed903d4a38',
      capacityAdults: 3,
      capacityChildren: 1,
      hasBreakfast: false,
      hasFreeCancellation: false,
      tags: ['Диван-кровать', 'Для семьи', 'Гостиная зона', 'Кофемашина', 'Халат и тапочки'],
      availableRooms: 10,
      pricePerNight: '6100.00',
    },
  ],
};

const initialHotelsInput: HotelSeedInput[] = [
  // Сочи
  {
    name: 'Radisson Blu Resort & Congress Centre',
    description:
      'Роскошный курортный отель на первой линии черноморского побережья с собственным пляжем, открытыми бассейнами и спа-центром Pace Health Club.',
    address: 'ул. Голубая, 1А',
    city: 'Сочи',
    stars: 5,
    locationTag: 'Первая линия, 100 м до моря',
    imageUrl: 'https://images.unsplash.com/photo-1566073771259-6a8506099945',
    tags: ['Бассейн', 'Спа', 'Первая линия'],
    hasFreeCancellation: true,
    cancellationPolicy: 'Бесплатная отмена',
  },
  {
    name: 'Grand Hotel Polyana',
    description:
      'Флагманский отель в живописной долине реки Ачипсе посреди Кавказских гор, окруженный реликтовым лесом, с 50-метровым олимпийским бассейном.',
    address: 'ул. Ачипсинская, 16',
    city: 'Сочи',
    stars: 5,
    locationTag: 'Красная Поляна, у подъемников',
    imageUrl: 'https://images.unsplash.com/photo-1582719508461-905c673771fd',
    tags: ['Бассейн', 'Спа', 'Ресторан'],
    hasFreeCancellation: false,
    cancellationPolicy: 'Отмена с комиссией 10%',
  },
  {
    name: 'Marriott Krasnaya Polyana',
    description:
      'Пятизвездочный премиальный отель в самом центре круглогодичного горного курорта с прямым выходом к канатной дороге и спа-комплексом Soul Spa.',
    address: 'наб. Времена Года, 1',
    city: 'Сочи',
    stars: 5,
    locationTag: 'Центр курорта Горки Город',
    imageUrl: 'https://images.unsplash.com/photo-1542314831-068cd1dbfeeb',
    tags: ['Спа', 'Ski-in/Ski-out', 'Крытый бассейн'],
    hasFreeCancellation: true,
    cancellationPolicy: 'Бесплатная отмена за 48 часов',
  },
  {
    name: 'Bridge Resort Sochi',
    description:
      'Семейный санаторно-курортный комплекс в Имеретинской низменности с комплексом бассейнов, собственным галечным пляжем и развитой анимацией.',
    address: 'ул. Фигурная, 45',
    city: 'Сочи',
    stars: 4,
    locationTag: 'Имеретинская низменность, 300 м до моря',
    imageUrl: 'https://images.unsplash.com/photo-1571896349842-33c89424de2d',
    tags: ['Семейный отдых', 'Бассейн', 'Собственный пляж'],
    hasFreeCancellation: false,
    cancellationPolicy: 'Без возврата при отмене',
  },
  {
    name: 'City Park Hotel Sochi',
    description:
      'Уютный городской отель в центральной части Сочи рядом с Приморской набережной, Зимним театром и парком Дендрарий.',
    address: 'Морской пер., 2',
    city: 'Сочи',
    stars: 3,
    locationTag: 'Центр Сочи, 150 м до моря',
    imageUrl: 'https://images.unsplash.com/photo-1520250497591-112f2f40a3f4',
    tags: ['Центр города', 'Wi-Fi', 'Близко к пляжу'],
    hasFreeCancellation: true,
    cancellationPolicy: 'Бесплатная отмена',
  },

  // Москва
  {
    name: 'Cosmos Moscow Hotel',
    description:
      'Легендарный отель в шаговой доступности от ВДНХ и парка Останкино, предлагающий современные комфортные номера для деловых поездок и отдыха.',
    address: 'пр-т Мира, 150',
    city: 'Москва',
    stars: 3,
    locationTag: 'ВДНХ, 200 м до метро',
    imageUrl: 'https://images.unsplash.com/photo-1520250497591-112f2f40a3f4',
    tags: ['Wi-Fi', 'Метро рядом', 'Ресторан'],
    hasFreeCancellation: true,
    cancellationPolicy: 'Бесплатная отмена за 48 часов',
  },
  {
    name: 'Izmailovo Beta Hotel',
    description:
      'Популярный гостиничный комплекс рядом с Измайловским кремлем и парком, с удобным выездом в центр Москвы по Арбатско-Покровской линии.',
    address: 'Измайловское ш., 71, корп. 2Б',
    city: 'Москва',
    stars: 3,
    locationTag: 'Партизанская, 100 м до метро',
    imageUrl: 'https://images.unsplash.com/photo-1564501049412-61c2a3083791',
    tags: ['Метро рядом', 'Wi-Fi', 'Бюджетный выбор'],
    hasFreeCancellation: false,
    cancellationPolicy: 'Без возврата при отмене',
  },
  {
    name: 'Novotel Moscow City',
    description:
      'Современный 4-звездочный бизнес-отель в деловом квартале Москва-Сити с прямым доступом к торговому центру Афимолл и метро.',
    address: 'Пресненская наб., 2',
    city: 'Москва',
    stars: 4,
    locationTag: 'Москва-Сити, деловой центр',
    imageUrl: 'https://images.unsplash.com/photo-1551882547-ff40c63fe5fa',
    tags: ['Деловой центр', 'Фитнес', 'Ресторан'],
    hasFreeCancellation: false,
    cancellationPolicy: 'Отмена с комиссией 10%',
  },
  {
    name: 'Four Seasons Hotel Moscow',
    description:
      'Флагманский пятизвездочный отель в самом сердце столицы в нескольких шагах от Кремля, Большого театра и Красной площади.',
    address: 'ул. Охотный Ряд, 2',
    city: 'Москва',
    stars: 5,
    locationTag: 'Манежная площадь, 100 м до Кремля',
    imageUrl: 'https://images.unsplash.com/photo-1542314831-068cd1dbfeeb',
    tags: ['Люкс', 'Спа', 'Крытый бассейн'],
    hasFreeCancellation: true,
    cancellationPolicy: 'Бесплатная отмена',
  },

  // Санкт-Петербург
  {
    name: 'Grand Hotel Europe',
    description:
      'Старейший гранд-отель Санкт-Петербурга с вековой историей и изысканной архитектурой в стиле ар-нуво рядом с Русским музеем и филармонией.',
    address: 'ул. Михайловская, 1/7',
    city: 'Санкт-Петербург',
    stars: 5,
    locationTag: 'Невский проспект, 200 м до Эрмитажа',
    imageUrl: 'https://images.unsplash.com/photo-1551882547-ff40c63fe5fa',
    tags: ['Историческое здание', 'В центре города', 'Спа'],
    hasFreeCancellation: true,
    cancellationPolicy: 'Бесплатная отмена за 48 часов',
  },
  {
    name: 'Azimut Hotel Saint-Petersburg',
    description:
      'Высотный городской отель на берегу реки Фонтанки с панорамным рестораном на 18 этаже и видом на исторический центр Петербурга.',
    address: 'Лермонтовский пр-т, 43/1',
    city: 'Санкт-Петербург',
    stars: 4,
    locationTag: 'Набережная Фонтанки, 10 мин до центра',
    imageUrl: 'https://images.unsplash.com/photo-1571896349842-33c89424de2d',
    tags: ['Панорамный вид', 'Фитнес', 'Ресторан'],
    hasFreeCancellation: false,
    cancellationPolicy: 'Отмена с комиссией 10%',
  },
  {
    name: 'Ibis St. Petersburg Centre',
    description:
      'Комфортабельный европейский отель 3 звезды в 5 минутах ходьбы от Невского проспекта, Московского вокзала и станции метро Площадь Восстания.',
    address: 'Лиговский пр-т, 54',
    city: 'Санкт-Петербург',
    stars: 3,
    locationTag: 'Лиговский проспект, 5 мин до Невского',
    imageUrl: 'https://images.unsplash.com/photo-1564501049412-61c2a3083791',
    tags: ['Рядом вокзал', 'Wi-Fi', 'Центр города'],
    hasFreeCancellation: false,
    cancellationPolicy: 'Без возврата при отмене',
  },

  // Екатеринбург
  {
    name: 'Hyatt Regency Ekaterinburg',
    description:
      'Премиальный пятизвездочный отель на берегу городского пруда в деловом центре Екатеринбурга с панорамным фитнес-центром The Myst Club.',
    address: 'ул. Бориса Ельцина, 8',
    city: 'Екатеринбург',
    stars: 5,
    locationTag: 'Набережная Рабочей Молодёжи, центр',
    imageUrl: 'https://images.unsplash.com/photo-1566073771259-6a8506099945',
    tags: ['Центр города', 'Бассейн', 'Спа'],
    hasFreeCancellation: true,
    cancellationPolicy: 'Бесплатная отмена',
  },
  {
    name: 'Novotel Ekaterinburg Centre',
    description:
      'Современный отель сети Accor в деловом и культурном центре Екатеринбурга рядом с Плотинкой, музеями и главными прогулочными улицами.',
    address: 'ул. Энгельса, 7',
    city: 'Екатеринбург',
    stars: 4,
    locationTag: 'Деловой центр, 5 мин до Плотинки',
    imageUrl: 'https://images.unsplash.com/photo-1551882547-ff40c63fe5fa',
    tags: ['Фитнес', 'Хаммам', 'Ресторан'],
    hasFreeCancellation: true,
    cancellationPolicy: 'Бесплатная отмена за 48 часов',
  },
  {
    name: 'Marins Park Hotel Ekaterinburg',
    description:
      'Удобный городской отель напротив железнодорожного вокзала и станции метро Уральская для транзитных путешественников и семейного отдыха.',
    address: 'ул. Челюскинцев, 106',
    city: 'Екатеринбург',
    stars: 3,
    locationTag: 'Площадь Привокзальная, 2 мин до метро',
    imageUrl: 'https://images.unsplash.com/photo-1520250497591-112f2f40a3f4',
    tags: ['Рядом вокзал', 'Wi-Fi', 'Парковка'],
    hasFreeCancellation: false,
    cancellationPolicy: 'Отмена с комиссией 10%',
  },

  // Калининград
  {
    name: 'Crystal House Suite Hotel & SPA',
    description:
      'Пятизвездочный бутик-отель класса люкс на берегу Нижнего озера с авторским спа-комплексом, крытым бассейном и террасой с видом на город.',
    address: 'ул. Сергеева, 4',
    city: 'Калининград',
    stars: 5,
    locationTag: 'Набережная Нижнего озера, центр',
    imageUrl: 'https://images.unsplash.com/photo-1566073771259-6a8506099945',
    tags: ['Спа', 'Бассейн', 'Вид на озеро'],
    hasFreeCancellation: true,
    cancellationPolicy: 'Бесплатная отмена',
  },
  {
    name: 'Mercure Kaliningrad',
    description:
      'Стильный четырехзвездочный отель на берегу живописного Верхнего озера в пешей доступности от Музея Янтаря и парка Юность.',
    address: 'Озёрный пр-д, 2',
    city: 'Калининград',
    stars: 4,
    locationTag: 'Верхнее озеро, 500 м до Музея Янтаря',
    imageUrl: 'https://images.unsplash.com/photo-1571896349842-33c89424de2d',
    tags: ['Набережная', 'Ресторан', 'Фитнес'],
    hasFreeCancellation: false,
    cancellationPolicy: 'Отмена с комиссией 10%',
  },
  {
    name: 'Hotel Kaliningrad',
    description:
      'Классический городской отель в самом центре Калининграда на Ленинском проспекте, в шаговой доступности от острова Канта и Кафедрального собора.',
    address: 'Ленинский пр-т, 81',
    city: 'Калининград',
    stars: 3,
    locationTag: 'Центр, 10 мин до острова Канта',
    imageUrl: 'https://images.unsplash.com/photo-1564501049412-61c2a3083791',
    tags: ['Центр города', 'Wi-Fi', 'Бюджетный выбор'],
    hasFreeCancellation: false,
    cancellationPolicy: 'Без возврата при отмене',
  },

  // Тюмень
  {
    name: 'DoubleTree by Hilton Tyumen',
    description:
      'Элегантный отель международного бренда в историческом центре Тюмени рядом с Цветным бульваром и Набережной реки Туры.',
    address: 'ул. Орджоникидзе, 46',
    city: 'Тюмень',
    stars: 4,
    locationTag: 'Центр Тюмени, рядом Цветной бульвар',
    imageUrl: 'https://images.unsplash.com/photo-1551882547-ff40c63fe5fa',
    tags: ['Центр города', 'Фитнес', 'Ресторан'],
    hasFreeCancellation: true,
    cancellationPolicy: 'Бесплатная отмена за 48 часов',
  },
  {
    name: 'Eurasia Business Hotel',
    description:
      'Комфортный бизнес-отель с банным комплексом и рестораном сибирской кухни в тихой части исторического центра Тюмени.',
    address: 'ул. Советская, 20',
    city: 'Тюмень',
    stars: 4,
    locationTag: 'Исторический центр, 300 м до набережной',
    imageUrl: 'https://images.unsplash.com/photo-1582719508461-905c673771fd',
    tags: ['Спа', 'Ресторан', 'Бизнес-центр'],
    hasFreeCancellation: false,
    cancellationPolicy: 'Без возврата при отмене',
  },
  {
    name: 'Vostok Hotel Tyumen',
    description:
      'Уютный и доступный отель 3 звезды с тематическими этажами об истории Сибири и удобной транспортной развязкой.',
    address: 'ул. Республики, 159',
    city: 'Тюмень',
    stars: 3,
    locationTag: 'Центральный район, 15 мин до центра',
    imageUrl: 'https://images.unsplash.com/photo-1520250497591-112f2f40a3f4',
    tags: ['Wi-Fi', 'Парковка', 'Бюджетный выбор'],
    hasFreeCancellation: false,
    cancellationPolicy: 'Отмена с комиссией 10%',
  },

  // Казань
  {
    name: 'Kazan Palace by Tasigo',
    description:
      'Дизайнерский пятизвездочный отель в отреставрированном историческом здании начала XX века с оздоровительным спа-центром и бассейном.',
    address: 'ул. Калинина, 3Б',
    city: 'Казань',
    stars: 5,
    locationTag: 'Центр Казани, парк Тысячелетия',
    imageUrl: 'https://images.unsplash.com/photo-1542314831-068cd1dbfeeb',
    tags: ['Спа', 'Бассейн', 'Историческое здание'],
    hasFreeCancellation: true,
    cancellationPolicy: 'Бесплатная отмена',
  },
  {
    name: 'Courtyard by Marriott Kazan Kremlin',
    description:
      'Четырехзвездочный отель у стен Казанского Кремля с открытой панорамной террасой на крыше и видом на мечеть Кул-Шариф.',
    address: 'ул. Карла Маркса, 6',
    city: 'Казань',
    stars: 4,
    locationTag: '100 м до Казанского Кремля',
    imageUrl: 'https://images.unsplash.com/photo-1571896349842-33c89424de2d',
    tags: ['У Кремля', 'Терраса', 'Фитнес'],
    hasFreeCancellation: true,
    cancellationPolicy: 'Бесплатная отмена за 48 часов',
  },
  {
    name: 'Ibis Kazan Centre',
    description:
      'Современный городской отель 3 звезды в паре минут ходьбы от пешеходной улицы Баумана, площади Тукая и метро.',
    address: 'ул. Право-Булачная, 43/1',
    city: 'Казань',
    stars: 3,
    locationTag: 'Центр, 3 мин до улицы Баумана',
    imageUrl: 'https://images.unsplash.com/photo-1564501049412-61c2a3083791',
    tags: ['Центр города', 'Метро рядом', 'Wi-Fi'],
    hasFreeCancellation: false,
    cancellationPolicy: 'Без возврата при отмене',
  },
];

async function seed() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not defined in environment variables');
  }

  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema });

  console.log(
    `🌱 [hotel-service] Seeding ${initialHotelsInput.length} hotels across all flight cities...`,
  );

  try {
    await ensureDrizzleSchema({
      serviceName: 'hotel-service',
      anchorTable: 'hotels',
      callerDir: __dirname,
      query: (sqlText) => pool.query(sqlText),
      migrate: (migrationsFolder) => migrate(db, { migrationsFolder }),
    });

    await db.transaction(async (tx) => {
      for (const hotelInput of initialHotelsInput) {
        const templates = roomTemplates[hotelInput.name];
        if (!templates || templates.length === 0) {
          throw new Error(`Missing roomTemplates for hotel: ${hotelInput.name}`);
        }

        const totalRooms = templates.reduce((sum, r) => sum + r.availableRooms, 0);
        const minPrice = Math.min(...templates.map((r) => Number(r.pricePerNight))).toFixed(2);
        const anyBreakfast =
          hotelInput.hasBreakfast ?? templates.some((r) => r.hasBreakfast && r.availableRooms > 0);

        const hotelPayload = {
          name: hotelInput.name,
          description: hotelInput.description,
          address: hotelInput.address,
          city: hotelInput.city,
          stars: hotelInput.stars,
          locationTag: hotelInput.locationTag,
          imageUrl: hotelInput.imageUrl,
          tags: hotelInput.tags,
          hasBreakfast: anyBreakfast,
          hasFreeCancellation: hotelInput.hasFreeCancellation,
          cancellationPolicy: hotelInput.cancellationPolicy,
          availableRooms: totalRooms,
          pricePerNight: minPrice,
        };

        const [upsertedHotel] = await tx
          .insert(hotels)
          .values(hotelPayload)
          .onConflictDoUpdate({
            target: hotels.name,
            set: {
              description: hotelPayload.description,
              address: hotelPayload.address,
              city: hotelPayload.city,
              stars: hotelPayload.stars,
              locationTag: hotelPayload.locationTag,
              imageUrl: hotelPayload.imageUrl,
              tags: hotelPayload.tags,
              hasBreakfast: hotelPayload.hasBreakfast,
              hasFreeCancellation: hotelPayload.hasFreeCancellation,
              cancellationPolicy: hotelPayload.cancellationPolicy,
              availableRooms: hotelPayload.availableRooms,
              pricePerNight: hotelPayload.pricePerNight,
            },
          })
          .returning({ id: hotels.id });

        const existingRooms = await tx
          .select({ id: hotelRooms.id, name: hotelRooms.name })
          .from(hotelRooms)
          .where(eq(hotelRooms.hotelId, upsertedHotel.id));

        const existingByName = new Map<string, string>();
        for (const row of existingRooms) {
          if (!existingByName.has(row.name)) {
            existingByName.set(row.name, row.id);
          }
        }

        const templateNames = templates.map((t) => t.name);

        // Remove obsolete unbooked rooms that are no longer in templates
        await tx
          .delete(hotelRooms)
          .where(
            and(
              eq(hotelRooms.hotelId, upsertedHotel.id),
              notInArray(hotelRooms.name, templateNames),
              notExists(
                tx
                  .select({ id: hotelBookings.id })
                  .from(hotelBookings)
                  .where(eq(hotelBookings.roomId, hotelRooms.id)),
              ),
            ),
          );

        for (const tmpl of templates) {
          const existingId = existingByName.get(tmpl.name);
          if (existingId) {
            await tx
              .update(hotelRooms)
              .set({
                category: tmpl.category,
                imageUrl: tmpl.imageUrl,
                capacityAdults: tmpl.capacityAdults,
                capacityChildren: tmpl.capacityChildren,
                hasBreakfast: tmpl.hasBreakfast,
                hasFreeCancellation: tmpl.hasFreeCancellation,
                tags: tmpl.tags,
                availableRooms: tmpl.availableRooms,
                pricePerNight: tmpl.pricePerNight,
              })
              .where(eq(hotelRooms.id, existingId));
          } else {
            await tx.insert(hotelRooms).values({
              hotelId: upsertedHotel.id,
              ...tmpl,
            });
          }
        }
      }
    });

    console.log('✅ [hotel-service] Hotels & hotel rooms seeded successfully!');

    // Sync hotels index with Elasticsearch if available
    try {
      const elasticUrl = process.env.ELASTICSEARCH_URL || 'http://localhost:9200';
      const esClient = new Client({
        node: elasticUrl,
        maxRetries: 1,
        requestTimeout: 2000,
      });

      console.log(`🔍 [hotel-service] Checking Elasticsearch at ${elasticUrl}...`);
      await syncAllHotels(esClient, db, {
        log: (msg) => console.log(`[hotel-service-es] ${msg}`),
        warn: (msg) => console.warn(`[hotel-service-es] ${msg}`),
        error: (msg) => console.error(`[hotel-service-es] ${msg}`),
      });
      await esClient.close();
      console.log('✅ [hotel-service] Elasticsearch hotels index synced successfully!');
    } catch (err) {
      console.warn(
        '⚠️ [hotel-service] Elasticsearch sync skipped or failed during seed (Elasticsearch may be offline):',
        (err as Error)?.message,
      );
    }
  } finally {
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('❌ [hotel-service] Seeding failed:', err);
  process.exit(1);
});
