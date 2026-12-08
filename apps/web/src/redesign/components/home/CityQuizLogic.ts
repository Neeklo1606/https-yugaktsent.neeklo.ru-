/**
 * Квиз «подбор города»: вопросы и рекомендация считаются на месте, без запросов.
 * Города — те, что есть в каталоге: Анапа, Новороссийск, Краснодар, Майкоп.
 */

export type QuizCity = 'Анапа' | 'Новороссийск' | 'Краснодар' | 'Майкоп';

export type QuizOption = { value: string; label: string };
export type QuizQuestion = { id: 'family' | 'budget' | 'priority' | 'timing'; title: string; options: QuizOption[] };

export const CITY_QUIZ_QUESTIONS: QuizQuestion[] = [
  {
    id: 'family',
    title: 'Сколько вас?',
    options: [
      { value: '1-2', label: '1–2 чел.' },
      { value: '3-4', label: '3–4 чел.' },
      { value: '5+', label: '5 и больше' },
    ],
  },
  {
    id: 'budget',
    title: 'Бюджет на покупку',
    options: [
      { value: 'lt5', label: 'до 5 млн' },
      { value: '5-8', label: '5–8 млн' },
      { value: '8-12', label: '8–12 млн' },
      { value: 'gt12', label: 'от 12 млн' },
    ],
  },
  {
    id: 'priority',
    title: 'Что важнее?',
    options: [
      { value: 'sea', label: 'Море' },
      { value: 'city', label: 'Город и работа' },
      { value: 'nature', label: 'Природа и горы' },
      { value: 'invest', label: 'Инвестиции' },
    ],
  },
  {
    id: 'timing',
    title: 'Когда планируете покупку?',
    options: [
      { value: 'month', label: 'В ближайший месяц' },
      { value: '3months', label: 'В течение 3 месяцев' },
      { value: 'looking', label: 'Пока присматриваюсь' },
    ],
  },
];

export type QuizAnswers = Partial<Record<QuizQuestion['id'], string>>;

export type CityRecommendation = { city: QuizCity; reason: string };

const BIG_BUDGET = new Set(['8-12', 'gt12']);

export function recommendCity(answers: QuizAnswers): CityRecommendation {
  const big = BIG_BUDGET.has(answers.budget ?? '');
  const family = answers.family === '3-4' || answers.family === '5+';
  switch (answers.priority) {
    case 'sea':
      return big
        ? { city: 'Новороссийск', reason: 'Море рядом и большой город: работа, школы и жизнь круглый год.' }
        : {
            city: 'Анапа',
            reason: family
              ? 'Песчаные пляжи и мелкое море — удобно с детьми, новостройки в доступном бюджете.'
              : 'Курорт у моря с песчаными пляжами и новостройками в доступном бюджете.',
          };
    case 'city':
      return { city: 'Краснодар', reason: 'Крупнейший город юга: работа, вузы, клиники, большой выбор новостроек.' };
    case 'nature':
      return { city: 'Майкоп', reason: 'Спокойный зелёный город у гор Адыгеи с доступными ценами на жильё.' };
    case 'invest':
      return big
        ? { city: 'Анапа', reason: 'Спрос на курортную аренду и на квартиры у моря.' }
        : { city: 'Краснодар', reason: 'Растущий город с высоким спросом на аренду при умеренном входе.' };
    default:
      return { city: 'Анапа', reason: 'Самый популярный город у моря среди наших покупателей.' };
  }
}

/** Ответы одной строкой для комментария к заявке: «3–4 чел.; 5–8 млн; Море; 3 месяца; → Анапа» */
export function quizSummary(answers: QuizAnswers, rec: CityRecommendation): string {
  const parts = CITY_QUIZ_QUESTIONS.map((q) => q.options.find((o) => o.value === answers[q.id])?.label).filter(Boolean);
  return [...parts, `→ ${rec.city}`].join('; ');
}

/** Верхняя граница бюджета из ответа квиза, ₽. Нет ответа — без ограничения. */
export const QUIZ_BUDGET_MAX_RUB: Record<string, number> = {
  lt5: 5_000_000,
  '5-8': 8_000_000,
  '8-12': 12_000_000,
  gt12: Number.POSITIVE_INFINITY,
};

/** Минимум полей ЖК из /blocks, нужный квизу для выбора карточек */
export type QuizComplexRow = {
  region?: { name?: string } | null;
  housingType?: string | null;
  listingPriceMin?: number | null;
  images?: { url: string }[];
  _count?: { listings: number };
};

/**
 * 2–3 ЖК рекомендованного города для итога квиза.
 * Берём только ЖК с квартирами в продаже и с фото. Сначала те, чья цена «от» укладывается
 * в бюджет (среди них — где больше квартир), затем остальные по возрастанию цены.
 * Апарт-отели уходят в конец, если человек ищет не инвестицию.
 */
export function pickQuizComplexes<T extends QuizComplexRow>(
  rows: readonly T[],
  city: QuizCity,
  answers: QuizAnswers,
  limit = 3,
): T[] {
  const max = QUIZ_BUDGET_MAX_RUB[answers.budget ?? ''] ?? Number.POSITIVE_INFINITY;
  const wantsApart = answers.priority === 'invest';
  const price = (r: T) => (typeof r.listingPriceMin === 'number' && r.listingPriceMin > 0 ? r.listingPriceMin : null);
  const fits = (r: T) => {
    const p = price(r);
    return p != null && p <= max ? 0 : 1;
  };
  const apart = (r: T) => (!wantsApart && r.housingType === 'aparthotel' ? 1 : 0);
  return rows
    .filter(
      (r) =>
        r.region?.name?.trim().toLowerCase() === city.toLowerCase() &&
        (r._count?.listings ?? 0) > 0 &&
        (r.images?.length ?? 0) > 0,
    )
    .slice()
    .sort((a, b) => {
      const byFit = fits(a) - fits(b);
      if (byFit) return byFit;
      const byApart = apart(a) - apart(b);
      if (byApart) return byApart;
      if (fits(a) === 0) return (b._count?.listings ?? 0) - (a._count?.listings ?? 0);
      return (price(a) ?? Number.POSITIVE_INFINITY) - (price(b) ?? Number.POSITIVE_INFINITY);
    })
    .slice(0, limit);
}
