/**
 * Факты для страницы квартиры: подзаголовок под H1, характеристики, «та же планировка
 * на других этажах», «похожие по цене» в других ЖК и дата обновления цены.
 * Только чистые функции: страница считает всё из уже загруженных данных API.
 */
import { pluralRu } from '@/redesign/lib/listing-format';

type NumLike = string | number | null | undefined;

export function toNum(v: NumLike): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function positive(v: NumLike): number | null {
  const n = toNum(v);
  return n != null && n > 0 ? n : null;
}

/** «Литер 16.1, секция 3» → корпус «Литер 16.1», секция «3». Без секции — всё имя как корпус. */
export function splitBuildingName(name: string | null | undefined): { korpus: string | null; section: string | null } {
  const t = name?.trim();
  if (!t) return { korpus: null, section: null };
  const m = t.match(/^(.*?)(?:^|[,\s·-]+)секц(?:ия|\.)\s*№?\s*([\p{L}\d.-]+)\s*$/iu);
  if (m) {
    const korpus = m[1].trim().replace(/[,\s·-]+$/, '');
    return { korpus: korpus || null, section: m[2] };
  }
  return { korpus: t, section: null };
}

/** ISO-дата сдачи → «2 кв. 2027» */
export function formatDeadlineQuarter(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const q = Math.ceil((d.getUTCMonth() + 1) / 3);
  return `${q} кв. ${d.getUTCFullYear()}`;
}

export type BlockBuildingRef = { id?: number | string | null; name?: string | null; deadline?: string | null };

/** Срок сдачи корпуса: из квартиры, иначе из списка корпусов ЖК (по id или имени). */
export function resolveBuildingDeadline(opts: {
  apartmentDeadline?: string | null;
  buildingId?: number | string | null;
  buildingName?: string | null;
  buildings?: BlockBuildingRef[] | null;
}): string | null {
  const own = formatDeadlineQuarter(opts.apartmentDeadline ?? null);
  if (own) return own;
  const list = opts.buildings ?? [];
  if (!list.length) return null;
  const byId =
    opts.buildingId != null ? list.find((b) => b.id != null && String(b.id) === String(opts.buildingId)) : undefined;
  const name = opts.buildingName?.trim().toLowerCase();
  const byName = !byId && name ? list.find((b) => b.name?.trim().toLowerCase() === name) : undefined;
  return formatDeadlineQuarter((byId ?? byName)?.deadline ?? null);
}

export type ApartmentFacts = {
  number: string | null;
  korpus: string | null;
  section: string | null;
  floor: number | null;
  floorsTotal: number | null;
  deadline: string | null;
  kitchenArea: number | null;
  livingArea: number | null;
  ceilingHeight: number | null;
  /** Отделка как у застройщика («Предчистовая»), а не сжатая до четырёх вариантов фильтра */
  finishingName: string | null;
};

type RawApartment = {
  number?: string | number | null;
  floor?: number | null;
  floorsTotal?: number | null;
  areaKitchen?: NumLike;
  areaRoomsTotal?: NumLike;
  ceilingHeight?: NumLike;
  section?: NumLike;
  buildingName?: string | null;
  buildingDeadline?: string | null;
  finishing?: { name?: string | null } | null;
} | null | undefined;

/**
 * Факты только из настоящих полей источника: без подстановок вроде «кухня = 15% площади»
 * и без секции «1» по умолчанию.
 */
export function buildApartmentFacts(opts: {
  apartment: RawApartment;
  buildingName?: string | null;
  deadline?: string | null;
}): ApartmentFacts {
  const a = opts.apartment ?? {};
  const name = opts.buildingName?.trim() || a.buildingName?.trim() || null;
  const split = splitBuildingName(name);
  const rawSection = toNum(a.section);
  const floor = positive(a.floor);
  const floorsTotal = positive(a.floorsTotal);
  const ceiling = positive(a.ceilingHeight);
  return {
    number: a.number != null && String(a.number).trim() ? String(a.number).trim() : null,
    korpus: split.korpus,
    // Секция из названия корпуса надёжнее поля section (его импорт часто ставит 1 для всех)
    section: split.section ?? (rawSection != null && rawSection > 0 ? String(rawSection) : null),
    floor,
    floorsTotal: floorsTotal != null && (floor == null || floorsTotal >= floor) ? floorsTotal : null,
    deadline: opts.deadline ?? formatDeadlineQuarter(a.buildingDeadline ?? null),
    kitchenArea: positive(a.areaKitchen),
    livingArea: positive(a.areaRoomsTotal),
    ceilingHeight: ceiling != null && ceiling < 10 ? ceiling : null,
    finishingName: a.finishing?.name?.trim() || null,
  };
}

export function formatFloorOf(floor: number | null, floorsTotal: number | null): string | null {
  if (floor == null) return null;
  return floorsTotal != null ? `${floor} этаж из ${floorsTotal}` : `${floor} этаж`;
}

/** «№196 · Литер 16.1 · секция 3 · 12 этаж из 12 · сдача 2 кв. 2027» — пустые части пропускаются */
export function buildApartmentSubtitle(f: ApartmentFacts): string {
  return [
    f.number ? `№${f.number}` : null,
    f.korpus,
    f.section ? `секция ${f.section}` : null,
    formatFloorOf(f.floor, f.floorsTotal),
    f.deadline ? `сдача ${f.deadline}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

const MONTHS_GEN = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

/**
 * «2 декабря в 12:03» по московскому времени (Анапа живёт по МСК, UTC+3 без перехода).
 * Если год не текущий — «2 декабря 2025 в 12:03».
 */
export function formatUpdatedAt(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const msk = new Date(d.getTime() + 3 * 3600_000);
  const nowMsk = new Date(now.getTime() + 3 * 3600_000);
  const day = msk.getUTCDate();
  const month = MONTHS_GEN[msk.getUTCMonth()];
  const year = msk.getUTCFullYear();
  const hh = String(msk.getUTCHours()).padStart(2, '0');
  const mm = String(msk.getUTCMinutes()).padStart(2, '0');
  const yearPart = year !== nowMsk.getUTCFullYear() ? ` ${year}` : '';
  return `${day} ${month}${yearPart} в ${hh}:${mm}`;
}

/* ───────────── Та же планировка на других этажах ───────────── */

export type LayoutPeerRow = {
  id: number;
  price: NumLike;
  status?: string;
  blockId?: number | null;
  buildingId?: number | null;
  apartment?: {
    floor?: number | null;
    floorsTotal?: number | null;
    areaTotal?: NumLike;
    planUrl?: string | null;
    number?: string | number | null;
    buildingName?: string | null;
    buildingDeadline?: string | null;
  } | null;
};

export type LayoutPeer = {
  id: number;
  floor: number | null;
  floorsTotal: number | null;
  area: number;
  price: number | null;
  /** Разница с текущей квартирой, ₽ (null — у одной из квартир нет цены) */
  priceDiff: number | null;
  korpus: string | null;
  section: string | null;
  deadline: string | null;
  number: string | null;
};

function planKey(url: string | null | undefined): string | null {
  const t = url?.trim();
  if (!t || t.endsWith('/placeholder.svg')) return null;
  return t.split('?')[0].replace(/^https?:\/\/[^/]+/i, '').toLowerCase();
}

/**
 * Квартиры того же ЖК с той же планировкой. Строки уже отфильтрованы API по ЖК, комнатности
 * и площади ±0,5 м². Если у текущей квартиры есть картинка планировки и она совпадает у других —
 * берём только их (это точно та же планировка); иначе — площадь ±0,5 м² в том же корпусе (литере):
 * по всему ЖК такая площадь даёт десятки разных планировок.
 */
export function pickSameLayoutPeers(opts: {
  currentId: number;
  area: number;
  planUrl?: string | null;
  price: number | null;
  rows: LayoutPeerRow[];
  buildings?: BlockBuildingRef[] | null;
  /** Корпус текущей квартиры без секции («Литер 16.1») */
  korpus?: string | null;
  tolerance?: number;
}): LayoutPeer[] {
  const tol = opts.tolerance ?? 0.5;
  const ownPlan = planKey(opts.planUrl);
  const candidates = opts.rows.filter((r) => {
    if (r.id === opts.currentId || !r.apartment) return false;
    if (r.status && r.status !== 'ACTIVE') return false;
    const area = toNum(r.apartment.areaTotal);
    return area != null && Math.abs(area - opts.area) <= tol + 1e-9;
  });
  const samePlan = ownPlan ? candidates.filter((r) => planKey(r.apartment?.planUrl) === ownPlan) : [];
  const ownKorpus = opts.korpus?.trim().toLowerCase() || null;
  const chosen =
    samePlan.length > 0
      ? samePlan
      : ownKorpus
        ? candidates.filter((r) => splitBuildingName(r.apartment?.buildingName).korpus?.toLowerCase() === ownKorpus)
        : candidates;
  const ownPrice = opts.price != null && opts.price > 0 ? opts.price : null;
  return chosen
    .map((r): LayoutPeer => {
      const a = r.apartment!;
      const split = splitBuildingName(a.buildingName);
      const price = positive(r.price);
      return {
        id: r.id,
        floor: positive(a.floor),
        floorsTotal: positive(a.floorsTotal),
        area: toNum(a.areaTotal) ?? opts.area,
        price,
        priceDiff: price != null && ownPrice != null ? price - ownPrice : null,
        korpus: split.korpus,
        section: split.section,
        deadline: resolveBuildingDeadline({
          apartmentDeadline: a.buildingDeadline,
          buildingId: r.buildingId,
          buildingName: a.buildingName,
          buildings: opts.buildings,
        }),
        number: a.number != null && String(a.number).trim() ? String(a.number).trim() : null,
      };
    })
    .sort((x, y) => (x.floor ?? 0) - (y.floor ?? 0) || (x.price ?? Infinity) - (y.price ?? Infinity) || x.id - y.id);
}

/** «12,3 млн» — для абзаца-итога */
export function formatMillions(rub: number): string {
  const m = Math.round((rub / 1_000_000) * 10) / 10;
  return String(m).replace('.', ',');
}

/** «+ 280 000 ₽» / «− 1 150 000 ₽» / «та же цена» */
export function formatPriceDiff(diff: number | null): string | null {
  if (diff == null) return null;
  if (Math.abs(diff) < 1) return 'та же цена';
  const abs = Math.round(Math.abs(diff)).toLocaleString('ru-RU').replace(/\s/g, ' ');
  return `${diff > 0 ? '+' : '−'} ${abs} ₽`;
}

/** Список этажей «2, 3, 5–8 и 11» */
export function formatFloorList(floors: number[]): string {
  const uniq = Array.from(new Set(floors.filter((f) => Number.isFinite(f)))).sort((a, b) => a - b);
  if (!uniq.length) return '';
  const parts: string[] = [];
  let start = uniq[0];
  let prev = uniq[0];
  for (let i = 1; i <= uniq.length; i++) {
    const cur = uniq[i];
    if (cur === prev + 1) {
      prev = cur;
      continue;
    }
    parts.push(start === prev ? String(start) : prev === start + 1 ? `${start}, ${prev}` : `${start}–${prev}`);
    start = cur;
    prev = cur;
  }
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} и ${parts[parts.length - 1]}`;
}

/** «Такая же планировка свободна ещё в 7 квартирах на этажах 2–6, 8 и 11, от 17 до 17,3 млн ₽.» */
export function buildSameLayoutSummary(peers: LayoutPeer[]): string | null {
  if (!peers.length) return null;
  const n = peers.length;
  const floors = peers.map((p) => p.floor).filter((f): f is number => f != null);
  const prices = peers.map((p) => p.price).filter((p): p is number => p != null);
  const uniqFloors = Array.from(new Set(floors));
  const floorPart = uniqFloors.length
    ? ` на ${uniqFloors.length === 1 ? 'этаже' : 'этажах'} ${formatFloorList(floors)}`
    : '';
  let pricePart = '';
  if (prices.length) {
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    pricePart =
      formatMillions(min) === formatMillions(max)
        ? `, ${formatMillions(min)} млн ₽`
        : `, от ${formatMillions(min)} до ${formatMillions(max)} млн ₽`;
  }
  return `Такая же планировка свободна ещё в ${n} ${pluralRu(n, ['квартире', 'квартирах', 'квартирах'])}${floorPart}${pricePart}.`;
}

/* ───────────── Похожие по цене в других ЖК ───────────── */

export type PriceNeighborRow = {
  id: number;
  price: NumLike;
  blockId?: number | null;
  block?: { name?: string | null; slug?: string | null } | null;
  apartment?: { areaTotal?: NumLike; roomType?: { name?: string | null } | null } | null;
};

export function roomsCategoryFromName(name: string | null | undefined): number | null {
  const n = (name ?? '').toLowerCase();
  if (!n) return null;
  if (n.includes('студ')) return 0;
  const m = n.match(/(\d)/);
  if (!m) return null;
  const r = parseInt(m[1], 10);
  return r > 4 ? 4 : r;
}

/** Окно поиска: та же комнатность, цена ±20 %, площадь ±15 % */
export function priceNeighborWindow(price: number, area: number) {
  return {
    priceMin: Math.floor(price * 0.8),
    priceMax: Math.ceil(price * 1.2),
    areaMin: Math.floor(area * 0.85 * 10) / 10,
    areaMax: Math.ceil(area * 1.15 * 10) / 10,
  };
}

/**
 * Из строк API: исключаем текущий ЖК и саму квартиру, проверяем окно, убираем дубли
 * (одна карточка на ЖК + комнатность + площадь), не больше perBlock карточек от одного ЖК,
 * ближайшие по цене — первыми.
 */
export function pickPriceNeighbors<T extends PriceNeighborRow>(opts: {
  rows: T[];
  currentId: number;
  currentBlockId: number | null;
  rooms: number;
  price: number;
  area: number;
  limit?: number;
  perBlock?: number;
}): T[] {
  const w = priceNeighborWindow(opts.price, opts.area);
  const limit = opts.limit ?? 8;
  const perBlock = opts.perBlock ?? 2;
  const seen = new Set<string>();
  const byId = new Set<number>();
  const scored = opts.rows
    .map((r) => ({ r, price: toNum(r.price), area: toNum(r.apartment?.areaTotal) }))
    .filter(({ r, price, area }) => {
      if (r.id === opts.currentId || byId.has(r.id)) return false;
      if (opts.currentBlockId != null && r.blockId === opts.currentBlockId) return false;
      if (price == null || area == null) return false;
      if (price < w.priceMin || price > w.priceMax || area < w.areaMin || area > w.areaMax) return false;
      const rooms = roomsCategoryFromName(r.apartment?.roomType?.name);
      if (rooms != null && rooms !== opts.rooms) return false;
      byId.add(r.id);
      return true;
    })
    .sort((a, b) => Math.abs(a.price! - opts.price) - Math.abs(b.price! - opts.price) || a.r.id - b.r.id);

  const perBlockCount = new Map<string, number>();
  const out: T[] = [];
  for (const { r, area } of scored) {
    const blockKey = r.blockId != null ? String(r.blockId) : r.block?.slug ?? `id-${r.id}`;
    const key = `${blockKey}|${opts.rooms}|${Math.round(area! * 10) / 10}`;
    if (seen.has(key)) continue;
    const cnt = perBlockCount.get(blockKey) ?? 0;
    if (cnt >= perBlock) continue;
    seen.add(key);
    perBlockCount.set(blockKey, cnt + 1);
    out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}
