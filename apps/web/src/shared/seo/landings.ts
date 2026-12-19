/**
 * Посадочные страницы под поисковые кластеры (SEO/GEO, 18.12.2026):
 * город × комнатность × срок сдачи × «у моря» × апартаменты, участки по городам, «Как мы работаем».
 *
 * Всё строится только из данных каталога (выгрузки застройщиков) — без выдуманных цен и фактов.
 * Один код для React-страницы (SeoLandingPage) и пререндера HTML (scripts/prerender-seo.mjs берёт
 * функции из dist-ssr/prerender-entry.mjs) — тексты для роботов и после загрузки JS совпадают.
 *
 * Страница без объектов не индексируется (noindex) и не попадает в sitemap.
 */
import { breadcrumbs } from './structured-seo';

const NBSP = ' ';

export type LandingCity = {
  /** region.code в API (нижний регистр) */
  code: string;
  slug: string;
  name: string;
  /** Родительный: «новостройки Анапы» */
  gen: string;
  /** Предложный без предлога: «в Анапе» */
  prep: string;
  /** Город на побережье Чёрного моря */
  coastal: boolean;
};

export const LANDING_CITIES: LandingCity[] = [
  { code: 'anapa', slug: 'anapa', name: 'Анапа', gen: 'Анапы', prep: 'Анапе', coastal: true },
  { code: 'novorossiysk', slug: 'novorossiysk', name: 'Новороссийск', gen: 'Новороссийска', prep: 'Новороссийске', coastal: true },
  { code: 'krasnodar', slug: 'krasnodar', name: 'Краснодар', gen: 'Краснодара', prep: 'Краснодаре', coastal: false },
  { code: 'maykop', slug: 'maykop', name: 'Майкоп', gen: 'Майкопа', prep: 'Майкопе', coastal: false },
];

/** Весь регион работы — для общих страниц (Майкоп — Адыгея) */
const REGION_GEN = 'Краснодарского края и Адыгеи';

export type RoomsSegment = {
  slug: string;
  /** Категории комнат в API (priceRanges.rooms): 0 студия, 1, 2 (евро), 21 (2-комн.), 3, 4 (4+) */
  bands: number[];
  /** «Студии», «1-комнатные квартиры» */
  title: string;
  /** Для фраз: «студий», «однокомнатных квартир» */
  gen: string;
  /** Для каталога: rooms=… */
  catalogRooms: string;
};

export const ROOMS_SEGMENTS: RoomsSegment[] = [
  { slug: 'studii', bands: [0], title: 'Студии', gen: 'студий', catalogRooms: '0' },
  { slug: 'odnokomnatnye', bands: [1], title: '1-комнатные квартиры', gen: 'однокомнатных квартир', catalogRooms: '1' },
  { slug: 'dvuhkomnatnye', bands: [2, 21], title: '2-комнатные квартиры', gen: 'двухкомнатных квартир', catalogRooms: '2' },
  { slug: 'trehkomnatnye', bands: [3], title: '3-комнатные квартиры', gen: 'трёхкомнатных квартир', catalogRooms: '3' },
];

/** Минимальный набор полей ЖК для посадочных — из ответа GET /blocks */
export type LandingBlock = {
  slug: string;
  name: string;
  cityCode: string | null;
  cityName: string | null;
  status: string | null;
  housingType: string | null;
  address: string | null;
  builder: string | null;
  priceFrom: number | null;
  priceTo: number | null;
  count: number | null;
  bands: { rooms: number; priceMin: number }[];
  /** ISO-даты сдачи корпусов */
  deadlines: string[];
};

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** Строка GET /blocks → LandingBlock (лишние поля и мусор отбрасываются) */
export function normalizeLandingBlock(row: unknown): LandingBlock | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  const slug = str(r.slug);
  // В каталоге встречается «ЖК Хозяин Морей»: в текстах приставку ставим сами
  const name = str(str(r.name)?.replace(/^ЖК\s+/i, ''));
  if (!slug || !name || slug.includes('/') || slug.includes('..')) return null;
  const region = (r.region ?? {}) as Record<string, unknown>;
  const content = (r.content ?? {}) as Record<string, unknown>;
  const builder = (r.builder ?? {}) as Record<string, unknown>;
  const addresses = Array.isArray(r.addresses) ? (r.addresses as Record<string, unknown>[]) : [];
  const buildings = Array.isArray(r.buildings) ? (r.buildings as Record<string, unknown>[]) : [];
  const ranges = Array.isArray(r.priceRanges) ? (r.priceRanges as Record<string, unknown>[]) : [];
  const count = r._count && typeof r._count === 'object' ? num((r._count as Record<string, unknown>).listings) : null;
  return {
    slug,
    name,
    cityCode: str(region.code)?.toLowerCase() ?? null,
    cityName: str(region.name),
    status: str(r.status),
    housingType: str(r.housingType),
    address: str(addresses[0]?.address),
    builder: str(content.builderName) ?? str(builder.name),
    priceFrom: num(r.listingPriceMin),
    priceTo: num(r.listingPriceMax),
    count,
    bands: ranges
      .map((x) => ({ rooms: Number(x.rooms), priceMin: num(x.priceMin) ?? 0 }))
      .filter((x) => Number.isInteger(x.rooms) && x.priceMin > 0),
    deadlines: [...new Set(buildings.map((b) => str(b.deadline)).filter((d): d is string => !!d && !Number.isNaN(Date.parse(d))))].sort(),
  };
}

export type LandingDef =
  | { kind: 'hub'; path: '/novostroyki' }
  | { kind: 'city'; path: string; city: LandingCity }
  | { kind: 'rooms'; path: string; city: LandingCity; rooms: RoomsSegment }
  | { kind: 'year'; path: string; city: LandingCity | null; year: number }
  | { kind: 'sea'; path: '/novostroyki/u-morya' }
  | { kind: 'apart'; path: string; city: LandingCity }
  | { kind: 'land'; path: string; city: LandingCity | null }
  | { kind: 'howto'; path: '/kak-my-rabotaem' };

/** Все посадочные. Годы сдачи — текущий и два следующих (прошедшие сроки не обещаем) */
export function landingDefs(now: Date = new Date()): LandingDef[] {
  const y = now.getFullYear();
  const years = [y, y + 1, y + 2];
  const defs: LandingDef[] = [{ kind: 'hub', path: '/novostroyki' }];
  for (const city of LANDING_CITIES) {
    defs.push({ kind: 'city', path: `/novostroyki/${city.slug}`, city });
    for (const rooms of ROOMS_SEGMENTS) defs.push({ kind: 'rooms', path: `/novostroyki/${city.slug}/${rooms.slug}`, city, rooms });
    for (const year of years) defs.push({ kind: 'year', path: `/novostroyki/${city.slug}/sdacha-${year}`, city, year });
    defs.push({ kind: 'apart', path: `/novostroyki/${city.slug}/apartamenty`, city });
  }
  for (const year of years) defs.push({ kind: 'year', path: `/novostroyki/sdacha-${year}`, city: null, year });
  defs.push({ kind: 'sea', path: '/novostroyki/u-morya' });
  defs.push({ kind: 'land', path: '/uchastki', city: null });
  for (const city of LANDING_CITIES) defs.push({ kind: 'land', path: `/uchastki/${city.slug}`, city });
  defs.push({ kind: 'howto', path: '/kak-my-rabotaem' });
  return defs;
}

/** Адрес → описание страницы; адрес нормализуется (слэш в конце, регистр) */
export function findLandingDef(pathname: string, now: Date = new Date()): LandingDef | null {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    /* как есть */
  }
  p = p.toLowerCase().replace(/\/+$/, '') || '/';
  return landingDefs(now).find((d) => d.path === p) ?? null;
}

function isApart(b: LandingBlock): boolean {
  return b.housingType === 'aparthotel' || b.housingType === 'apartments';
}

function yearsOf(b: LandingBlock): number[] {
  return [...new Set(b.deadlines.map((d) => new Date(d).getUTCFullYear()))];
}

function roomsPrice(b: LandingBlock, seg: RoomsSegment): number | null {
  const prices = b.bands.filter((x) => seg.bands.includes(x.rooms)).map((x) => x.priceMin);
  return prices.length ? Math.min(...prices) : null;
}

const cityByCode = (code: string | null) => LANDING_CITIES.find((c) => c.code === code) ?? null;

/** ЖК, подходящие под страницу */
export function matchBlocks(def: LandingDef, blocks: LandingBlock[]): LandingBlock[] {
  const known = blocks.filter((b) => cityByCode(b.cityCode));
  switch (def.kind) {
    case 'hub':
      return known;
    case 'city':
      return known.filter((b) => b.cityCode === def.city.code && !isApart(b));
    case 'rooms':
      return known.filter((b) => b.cityCode === def.city.code && !isApart(b) && roomsPrice(b, def.rooms) != null);
    case 'year':
      return known.filter((b) => (!def.city || b.cityCode === def.city.code) && b.status !== 'COMPLETED' && yearsOf(b).includes(def.year));
    case 'sea':
      return known.filter((b) => cityByCode(b.cityCode)?.coastal);
    case 'apart':
      return known.filter((b) => b.cityCode === def.city.code && isApart(b));
    default:
      return [];
  }
}

export function groupDigits(n: number): string {
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
}

/** 6 757 800 → «6,76 млн ₽» */
export function rubShort(n: number): string {
  if (n < 1_000_000) return `${groupDigits(n)}${NBSP}₽`;
  const m = Math.round((n / 1_000_000) * 100) / 100;
  return `${String(m).replace('.', ',')}${NBSP}млн${NBSP}₽`;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const complexWord = (n: number) => plural(n, 'жилой комплекс', 'жилых комплекса', 'жилых комплексов');
const flatsWord = (n: number) => plural(n, 'квартира', 'квартиры', 'квартир');

const QUARTER = ['I', 'II', 'III', 'IV'];
/** «IV кв. 2026» */
export function quarterText(iso: string): string {
  const d = new Date(iso);
  return `${QUARTER[Math.floor(d.getUTCMonth() / 3)]}${NBSP}кв.${NBSP}${d.getUTCFullYear()}`;
}

export type LandingItem = {
  slug: string;
  name: string;
  city: string | null;
  address: string | null;
  builder: string | null;
  priceFrom: number | null;
  count: number | null;
  /** «Сдан», «IV кв. 2026» или null — нет данных */
  deadline: string | null;
};

export type FaqItem = { q: string; a: string };
export type LandingLink = { href: string; text: string };

export type LandingPage = {
  path: string;
  kind: LandingDef['kind'];
  h1: string;
  /** Без бренда: бренд добавляют пререндер/useEntitySeoMeta, если влезает в 65 знаков */
  title: string;
  description: string;
  intro: string[];
  /** Блоки текста «заголовок + пункты» (участки, «Как мы работаем») */
  sections: { title: string; items: string[] }[];
  items: LandingItem[];
  faq: FaqItem[];
  related: LandingLink[];
  /** Кнопка «Смотреть квартиры в каталоге» */
  catalog: LandingLink | null;
  breadcrumbs: { name: string; path: string }[];
  /** false → noindex и не в sitemap */
  indexable: boolean;
  /** Подпись лид-формы (источник заявки) */
  leadSource: string;
};

export type LandingContext = {
  siteUrl: string;
  brand: string;
  /** id регионов API по коду города — для ссылок в каталог */
  regionIds?: Record<string, number>;
  phone?: string | null;
  address?: string | null;
  workHours?: string | null;
  /** Сколько участков (kind LAND) в каталоге по коду города; null — неизвестно */
  landCount?: Record<string, number> | null;
  /** Дата данных для текста «по данным на …» */
  now?: Date;
};

function dateRu(d: Date): string {
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow' });
}

function itemDeadline(b: LandingBlock, year: number | null, now: Date): string | null {
  if (b.status === 'COMPLETED') return 'Сдан';
  const future = b.deadlines.filter((d) => (year ? new Date(d).getUTCFullYear() === year : new Date(d) >= new Date(Date.UTC(now.getFullYear(), 0, 1))));
  return future.length ? quarterText(future[0]) : null;
}

function catalogHref(ctx: LandingContext, city: LandingCity | null, extra: Record<string, string> = {}): string {
  const sp = new URLSearchParams();
  const rid = city && ctx.regionIds?.[city.code];
  if (rid) sp.set('region_id', String(rid));
  for (const [k, v] of Object.entries(extra)) sp.set(k, v);
  const q = sp.toString();
  return `/catalog${q ? `?${q}` : ''}`;
}

const FRESHNESS =
  'Цены и наличие приходят из выгрузок застройщиков и обновляются несколько раз в сутки. Окончательную цену и наличие конкретной квартиры подтверждает менеджер.';

function scopeLabel(def: LandingDef): { h1: string; where: string; title: string } {
  switch (def.kind) {
    case 'hub':
      return { h1: `Новостройки ${REGION_GEN}`, where: `в ${LANDING_CITIES.map((c) => c.prep).join(', ').replace(/, ([^,]+)$/, ' и $1')}`, title: `Новостройки ${REGION_GEN}` };
    case 'city':
      return { h1: `Новостройки ${def.city.gen}`, where: `в ${def.city.prep}`, title: `Новостройки ${def.city.gen}` };
    case 'rooms':
      return { h1: `${def.rooms.title} в новостройках ${def.city.gen}`, where: `в ${def.city.prep}`, title: `${def.rooms.title} в новостройках ${def.city.gen}` };
    case 'year':
      return def.city
        ? { h1: `Новостройки ${def.city.gen} со сдачей в ${def.year} году`, where: `в ${def.city.prep}`, title: `Новостройки ${def.city.gen} со сдачей в ${def.year} году` }
        : { h1: `Новостройки со сдачей в ${def.year} году`, where: `в ${LANDING_CITIES.map((c) => c.prep).join(', ').replace(/, ([^,]+)$/, ' и $1')}`, title: `Новостройки ${REGION_GEN}: сдача в ${def.year} году` };
    case 'sea':
      return { h1: 'Квартиры у моря в новостройках Анапы и Новороссийска', where: 'в Анапе и Новороссийске', title: 'Квартиры у моря: новостройки Анапы и Новороссийска' };
    case 'apart':
      return { h1: `Апартаменты в ${def.city.prep}`, where: `в ${def.city.prep}`, title: `Апартаменты в ${def.city.prep} от застройщиков` };
    default:
      return { h1: '', where: '', title: '' };
  }
}

function listingLanding(def: Exclude<LandingDef, { kind: 'land' } | { kind: 'howto' }>, blocks: LandingBlock[], ctx: LandingContext): LandingPage {
  const now = ctx.now ?? new Date();
  const matched = matchBlocks(def, blocks);
  const segPrice = (b: LandingBlock) => (def.kind === 'rooms' ? roomsPrice(b, def.rooms) : b.priceFrom);
  const items: LandingItem[] = matched
    .map((b) => ({
      slug: b.slug,
      name: b.name,
      city: b.cityName,
      address: b.address,
      builder: b.builder,
      priceFrom: segPrice(b),
      count: b.count,
      deadline: itemDeadline(b, def.kind === 'year' ? def.year : null, now),
    }))
    .sort((a, b) => (a.priceFrom ?? Infinity) - (b.priceFrom ?? Infinity) || a.name.localeCompare(b.name, 'ru'));
  const n = items.length;
  const prices = items.map((i) => i.priceFrom).filter((p): p is number => p != null);
  const min = prices.length ? Math.min(...prices) : null;
  const maxTo = def.kind === 'rooms' ? null : Math.max(0, ...matched.map((b) => b.priceTo ?? 0)) || null;
  const flats = def.kind === 'rooms' ? 0 : matched.reduce((s, b) => s + (b.count ?? 0), 0);
  const cheapest = items.find((i) => i.priceFrom === min);
  const { h1, where, title: titleBase } = scopeLabel(def);
  const city = 'city' in def ? def.city : null;

  const what = def.kind === 'rooms' ? def.rooms.gen : def.kind === 'apart' ? 'апартаментов' : 'квартир';
  const title = min ? `${titleBase} — цены от ${rubShort(min)}` : titleBase;
  const description = n
    ? `${n} ${complexWord(n)} ${where}${min ? `, ${what} от ${rubShort(min)}` : ''}. Цены, планировки и сроки сдачи из выгрузок застройщиков, бесплатный подбор и консультация «${ctx.brand}».`
    : `${h1}: сейчас в каталоге нет подходящих объектов. Оставьте заявку — «${ctx.brand}» подберёт варианты.`;

  const intro: string[] = [];
  if (n) {
    intro.push(
      `В каталоге «${ctx.brand}» ${n} ${complexWord(n)} ${where}` +
        (flats ? `, в продаже ${groupDigits(flats)} ${flatsWord(flats)}` : '') +
        (min ? `. ${def.kind === 'rooms' ? `${def.rooms.title}` : 'Цены'} — от ${rubShort(min)}${maxTo && maxTo > (min ?? 0) ? ` до ${rubShort(maxTo)}` : ''}` : '') +
        '.',
    );
  } else {
    intro.push(`Сейчас в каталоге нет объектов под этот запрос. Оставьте заявку — менеджер подберёт варианты в соседних городах или с другим сроком сдачи.`);
  }
  if (def.kind === 'rooms') intro.push(`Цена «от» у каждого ЖК — минимальная цена ${def.rooms.gen} в выгрузке застройщика.`);
  if (def.kind === 'year') intro.push('Срок сдачи указан по данным застройщика и может переноситься; актуальный срок — в проектной декларации ЖК на наш.дом.рф.');
  if (def.kind === 'sea') intro.push('Анапа и Новороссийск — города на побережье Чёрного моря. Расстояние до моря у каждого ЖК своё: смотрите расположение на карте в карточке комплекса.');
  if (def.kind === 'apart') intro.push('Апартаменты — нежилые помещения в гостиничных комплексах: прописка в них не оформляется, а льготные ипотечные программы, как правило, на них не распространяются.');
  const builders = [...new Set(matched.map((b) => b.builder).filter((x): x is string => !!x))];
  if (builders.length) intro.push(`Застройщики: ${builders.slice(0, 8).join(', ')}.`);
  intro.push(FRESHNESS);

  const faq: FaqItem[] = [];
  if (n && min && cheapest) {
    faq.push({
      q: `Сколько стоят ${def.kind === 'rooms' ? def.rooms.title.toLowerCase() : def.kind === 'apart' ? 'апартаменты' : 'квартиры'} ${def.kind === 'hub' || (def.kind === 'year' && !def.city) ? 'в новостройках' : `в новостройках ${where}`}?`,
      a: `По данным выгрузок застройщиков на ${dateRu(now)} — от ${rubShort(min)} (ЖК «${cheapest.name}»${cheapest.city ? `, ${cheapest.city}` : ''})${maxTo && maxTo > min ? ` до ${rubShort(maxTo)}` : ''}. Цены меняются, актуальные — в карточке каждого ЖК.`,
    });
  }
  if (def.kind === 'year' && n) {
    faq.push({
      q: `Какие ЖК ${where} сдаются в ${def.year} году?`,
      a: `${items.slice(0, 12).map((i) => `«${i.name}»${i.deadline ? ` (${i.deadline})` : ''}`).join(', ')}. Сроки — по данным застройщиков.`,
    });
  }
  if (def.kind === 'apart') {
    faq.push({
      q: 'Можно ли купить апартаменты в ипотеку?',
      a: 'Льготные программы (семейная ипотека и другие) на апартаменты, как правило, не распространяются; возможна ипотека по рыночной ставке в отдельных банках. Менеджер подскажет банки и рассчитает платёж.',
    });
  } else {
    faq.push({
      q: 'Можно ли купить квартиру в новостройке в ипотеку?',
      a: 'Да. Для новостроек доступны семейная и базовая ипотека, программы зависят от банка и застройщика. Рассчитайте платёж в ипотечном калькуляторе на сайте — менеджер поможет подать заявку в банк.',
    });
  }
  faq.push({
    q: 'Сколько стоят услуги агентства для покупателя?',
    a: `Для покупателя новостройки подбор, консультация и запись на показ в «${ctx.brand}» бесплатны: цена квартиры та же, что в отделе продаж застройщика.`,
  });

  const related: LandingLink[] = [];
  if (city) {
    if (def.kind !== 'city') related.push({ href: `/novostroyki/${city.slug}`, text: `Все новостройки ${city.gen}` });
    for (const r of ROOMS_SEGMENTS) {
      const p = `/novostroyki/${city.slug}/${r.slug}`;
      if (p !== def.path && matchBlocks({ kind: 'rooms', path: p, city, rooms: r }, blocks).length >= 2) related.push({ href: p, text: `${r.title} ${`в ${city.prep}`}` });
    }
    for (const y of [now.getFullYear(), now.getFullYear() + 1, now.getFullYear() + 2]) {
      const p = `/novostroyki/${city.slug}/sdacha-${y}`;
      if (p !== def.path && matchBlocks({ kind: 'year', path: p, city, year: y }, blocks).length >= 2) related.push({ href: p, text: `Сдача в ${y} году` });
    }
    const ap = `/novostroyki/${city.slug}/apartamenty`;
    if (ap !== def.path && matchBlocks({ kind: 'apart', path: ap, city }, blocks).length >= 1) related.push({ href: ap, text: `Апартаменты в ${city.prep}` });
    related.push({ href: `/uchastki/${city.slug}`, text: `Участки в ${city.prep}` });
  }
  for (const c of LANDING_CITIES) if (c !== city) related.push({ href: `/novostroyki/${c.slug}`, text: `Новостройки ${c.gen}` });
  if (def.kind !== 'sea') related.push({ href: '/novostroyki/u-morya', text: 'Квартиры у моря' });
  related.push({ href: '/mortgage', text: 'Ипотека на новостройки' }, { href: '/kak-my-rabotaem', text: 'Как мы работаем' });

  const catalogExtra: Record<string, string> = {};
  if (def.kind === 'rooms') catalogExtra.rooms = def.rooms.catalogRooms;
  const crumbs = [{ name: 'Новостройки', path: '/novostroyki' }];
  if (city && def.kind !== 'city') crumbs.push({ name: `Новостройки ${city.gen}`, path: `/novostroyki/${city.slug}` });
  if (def.kind !== 'hub') crumbs.push({ name: h1, path: def.path });

  // Пустая и «одна позиция» на узких срезах — тонкие страницы: в индекс только с 2+ ЖК; город и общие — с 1+
  const minIndex = def.kind === 'rooms' || def.kind === 'year' ? 2 : 1;
  return {
    path: def.path,
    kind: def.kind,
    h1,
    title,
    description,
    intro,
    sections: [],
    items,
    faq,
    related,
    catalog: n ? { href: catalogHref(ctx, city, catalogExtra), text: 'Смотреть квартиры в каталоге' } : null,
    breadcrumbs: crumbs,
    indexable: n >= minIndex,
    leadSource: `landing:${def.path}`,
  };
}

const LAND_CHECKS = [
  'Категория земель и вид разрешённого использования: ИЖС, ЛПХ или садоводство — от этого зависит, можно ли строить жилой дом и прописаться в нём.',
  'Выписка ЕГРН: собственник, обременения и аресты, установлены ли границы (межевание).',
  'Подключение к сетям: электричество, газ, вода, канализация — есть ли технические условия и сколько стоит подключение.',
  'Ограничения: охранные зоны сетей и дорог, водоохранные и другие зоны с особыми условиями использования.',
  'Подъезд: дорога общего пользования до участка круглый год.',
];

function landLanding(def: Extract<LandingDef, { kind: 'land' }>, ctx: LandingContext): LandingPage {
  const city = def.city;
  const where = city ? `в ${city.prep}` : `в ${REGION_GEN.replace('Краснодарского края', 'Краснодарском крае').replace('Адыгеи', 'Адыгее')}`;
  const landCount = ctx.landCount ? (city ? ctx.landCount[city.code] ?? 0 : Object.values(ctx.landCount).reduce((s, x) => s + x, 0)) : null;
  const h1 = city ? `Земельные участки в ${city.prep}` : 'Земельные участки в Краснодарском крае и Адыгее';
  const intro = [
    landCount
      ? `В каталоге сейчас ${landCount} ${plural(landCount, 'участок', 'участка', 'участков')} ${where}. Если подходящего нет — оставьте заявку, подберём под задачу.`
      : `Сейчас в каталоге сайта нет участков ${where} в продаже. Оставьте заявку — подберём участок под вашу задачу: под строительство дома (ИЖС), садоводство или вложение.`,
    'Перед сделкой проверяем документы и ограничения участка — что именно, перечислено ниже.',
  ];
  const related: LandingLink[] = [];
  if (city) related.push({ href: '/uchastki', text: 'Участки во всех городах' }, { href: `/novostroyki/${city.slug}`, text: `Новостройки ${city.gen}` });
  for (const c of LANDING_CITIES) if (c !== city) related.push({ href: `/uchastki/${c.slug}`, text: `Участки в ${c.prep}` });
  related.push({ href: '/kak-my-rabotaem', text: 'Как мы работаем' });
  const crumbs = [{ name: 'Земельные участки', path: '/uchastki' }];
  if (city) crumbs.push({ name: h1, path: def.path });
  return {
    path: def.path,
    kind: 'land',
    h1,
    title: city ? `Купить земельный участок в ${city.prep} — подбор под ИЖС` : 'Купить земельный участок в Краснодарском крае — подбор под ИЖС',
    description: `Подбор земельного участка ${where} под ИЖС, садоводство или вложение: проверка категории земли, ЕГРН, сетей и ограничений. Заявка — бесплатно, «${ctx.brand}».`,
    intro,
    sections: [{ title: 'Что проверяем перед покупкой участка', items: LAND_CHECKS }],
    items: [],
    faq: [
      {
        q: `Есть ли участки ${where} в каталоге?`,
        a: landCount
          ? `Да, сейчас ${landCount} ${plural(landCount, 'участок', 'участка', 'участков')}. Список в каталоге в разделе «Участки».`
          : 'Сейчас в каталоге участков нет. Подбор по заявке: менеджер уточнит назначение, бюджет и район и пришлёт варианты.',
      },
      {
        q: 'Чем отличаются ИЖС, ЛПХ и садовый участок?',
        a: 'На участке ИЖС и приусадебном участке ЛПХ в границах населённого пункта можно строить жилой дом и прописаться в нём. На садовом участке — садовый или жилой дом. Полевые участки ЛПХ под строительство не предназначены.',
      },
    ],
    related,
    catalog: landCount ? { href: catalogHref(ctx, city, { type: 'land' }), text: 'Участки в каталоге' } : null,
    breadcrumbs: crumbs,
    indexable: true,
    leadSource: `landing:${def.path}`,
  };
}

const HOWTO_STEPS = [
  'Заявка или звонок. Уточняем город, бюджет, цель покупки и сроки.',
  'Подбор. Присылаем подходящие новостройки из каталога с актуальными ценами застройщиков и планировками.',
  'Показ. Записываем на показ ЖК и квартиры; в офисе показываем подборку на большом экране и разбираем планировки.',
  'Проверка. Проверяем документы застройщика и объекта до того, как вы внесёте деньги.',
  'Ипотека. Подбираем банк и программу, помогаем собрать документы на одобрение.',
  'Сделка. Сопровождаем от бронирования и договора до получения ключей.',
];

function howtoLanding(ctx: LandingContext): LandingPage {
  const office = [ctx.address && `Офис: ${ctx.address}`, ctx.workHours && `часы работы: ${ctx.workHours}`, ctx.phone && `телефон ${ctx.phone}`]
    .filter(Boolean)
    .join(', ');
  return {
    path: '/kak-my-rabotaem',
    kind: 'howto',
    h1: 'Как мы работаем',
    title: 'Как купить квартиру в новостройке через агентство',
    description: `Как «${ctx.brand}» помогает купить квартиру в новостройке Анапы, Новороссийска, Краснодара и Майкопа: подбор, показ, проверка документов, ипотека и сделка.`,
    intro: [
      `«${ctx.brand}» — агентство недвижимости в Анапе. Подбираем квартиры в новостройках Анапы, Новороссийска, Краснодара и Майкопа и сопровождаем покупку.`,
      'Для покупателя новостройки услуги бесплатны: цена квартиры та же, что в отделе продаж застройщика.',
      ...(office ? [`${office}.`] : []),
    ],
    sections: [{ title: 'Шаги покупки', items: HOWTO_STEPS }],
    items: [],
    faq: [
      { q: 'Сколько стоят услуги агентства?', a: 'Для покупателя новостройки подбор, консультация, показ и сопровождение бесплатны.' },
      { q: 'Цена у агентства выше, чем у застройщика?', a: 'Нет. Цены на сайте — из выгрузок застройщиков, квартира стоит столько же, сколько в отделе продаж.' },
      ...(ctx.address ? [{ q: 'Где находится офис?', a: `${ctx.address}${ctx.workHours ? `, ${ctx.workHours}` : ''}.` }] : []),
    ],
    related: [
      { href: '/novostroyki', text: 'Новостройки по городам' },
      { href: '/mortgage', text: 'Ипотека' },
      { href: '/about', text: 'О компании' },
      { href: '/contacts', text: 'Контакты' },
    ],
    catalog: { href: '/catalog', text: 'Перейти в каталог' },
    breadcrumbs: [{ name: 'Как мы работаем', path: '/kak-my-rabotaem' }],
    indexable: true,
    leadSource: 'landing:/kak-my-rabotaem',
  };
}

export function buildLanding(def: LandingDef, blocks: LandingBlock[], ctx: LandingContext): LandingPage {
  if (def.kind === 'land') return landLanding(def, ctx);
  if (def.kind === 'howto') return howtoLanding(ctx);
  return listingLanding(def, blocks, ctx);
}

/** JSON-LD посадочной: CollectionPage/WebPage + ItemList ЖК + хлебные крошки + FAQPage (+ Service/HowTo) */
export function landingJsonLd(page: LandingPage, ctx: LandingContext): Record<string, unknown> {
  const base = ctx.siteUrl.replace(/\/+$/, '');
  const url = `${base}${page.path}`;
  const graph: Record<string, unknown>[] = [
    {
      '@type': page.items.length ? 'CollectionPage' : 'WebPage',
      '@id': `${url}#page`,
      url,
      name: page.h1,
      description: page.description,
      inLanguage: 'ru-RU',
      isPartOf: { '@id': `${base}/#site` },
      publisher: { '@id': `${base}/#org` },
    },
  ];
  if (page.items.length) {
    graph.push({
      '@type': 'ItemList',
      name: page.h1,
      numberOfItems: page.items.length,
      itemListElement: page.items.map((it, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: `${base}/complex/${encodeURIComponent(it.slug)}`,
        name: `ЖК «${it.name}»${it.city ? `, ${it.city}` : ''}`,
      })),
    });
  }
  if (page.kind === 'land') {
    graph.push({
      '@type': 'Service',
      name: page.h1.replace('Земельные участки', 'Подбор земельного участка'),
      serviceType: 'Подбор земельного участка',
      provider: { '@id': `${base}/#org` },
      areaServed: page.path === '/uchastki' ? LANDING_CITIES.map((c) => ({ '@type': 'City', name: c.name })) : { '@type': 'City', name: LANDING_CITIES.find((c) => page.path.endsWith(`/${c.slug}`))?.name },
      url,
    });
  }
  if (page.kind === 'howto') {
    graph.push({
      '@type': 'HowTo',
      name: page.title,
      step: (page.sections[0]?.items ?? []).map((t, i) => ({ '@type': 'HowToStep', position: i + 1, name: t.split('. ')[0], text: t })),
    });
  }
  graph.push(breadcrumbs(base, page.breadcrumbs));
  if (page.faq.length) {
    graph.push({
      '@type': 'FAQPage',
      mainEntity: page.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    });
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}
