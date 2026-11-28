export const POPULAR_CITIES = ['Москва', 'Екатеринбург', 'Санкт-Петербург', 'Сочи'] as const;

export const POPULAR_CITY_WEIGHTS: Record<string, number> = {
  Москва: 100,
  Екатеринбург: 90,
  'Санкт-Петербург': 80,
  Сочи: 70,
};

export const CITY_ALIASES: Record<string, string[]> = {
  Москва: ['MOW', 'SVO', 'DME', 'VKO', 'Moscow', 'Шереметьево', 'Домодедово', 'Внуково'],
  'Санкт-Петербург': ['LED', 'СПб', 'Питер', 'Saint Petersburg', 'Пулково'],
  Екатеринбург: ['SVX', 'Екб', 'Кольцово'],
  Сочи: ['AER', 'Адлер', 'Sochi'],
  Калининград: ['KGD', 'Kaliningrad', 'Храброво'],
  Тюмень: ['TJM', 'Tyumen', 'Рощино'],
  Казань: ['KZN', 'Kazan'],
};
