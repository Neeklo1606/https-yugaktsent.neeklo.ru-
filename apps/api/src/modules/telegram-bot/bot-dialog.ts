/**
 * Логика клиентского Telegram-бота «Южный акцент» без ввода-вывода: фильтры подбора,
 * разбор кнопок (callback_data), тексты карточек, ипотечный расчёт, проверка имени и телефона.
 * Всё здесь чистые функции — их проверяют тесты bot-dialog.test.ts.
 */

/**
 * Дата редакции «Согласия на обработку ПД» — та же, что на сайте
 * (apps/web/src/shared/lib/privacy-consent.ts, PD_CONSENT_VERSION). Тест сверяет их.
 */
export const PD_CONSENT_VERSION = '2026-11-11';

export const BOT_UTM_SOURCE = 'telegram_bot';

/* ─── Состояние диалога ─── */

export type LeadType = 'SELECTION' | 'CONSULTATION' | 'MORTGAGE' | 'CALLBACK';

export type BotStep =
  | 'idle'
  | 'lead_name'
  | 'lead_phone'
  | 'lead_comment'
  | 'lead_consent'
  | 'mortgage_amount';

export interface LeadDraft {
  type: LeadType;
  listingId?: number;
  blockId?: number;
  /** Что человек смотрел в боте: «Подбор: Анапа, 2-комн., 5–8 млн ₽» или «ЖК …» — уходит в комментарий заявки */
  context?: string;
  name?: string;
  phone?: string;
  comment?: string;
}

export interface BotSession {
  step: BotStep;
  lead?: LeadDraft;
  updatedAt: number;
}

export const SESSION_TTL_SECONDS = 30 * 60;

export function emptySession(now = Date.now()): BotSession {
  return { step: 'idle', updatedAt: now };
}

/* ─── Фильтр подбора ─── */

export const ANY = 'a';

export interface PickFilter {
  /** Код региона в нижнем регистре: anapa, krasnodar… */
  region: string;
  /** Комнатность: 0 студия, 1, 2, 3 (3 и больше), a — любая */
  rooms: string;
  /** Код бюджета из BUDGET_OPTIONS, a — любой */
  budget: string;
  /** Срок сдачи: r, 2027, g2029, a — не важно */
  handover: string;
}

export const ROOM_OPTIONS: Array<{ code: string; label: string; rooms?: string }> = [
  { code: '0', label: 'Студия', rooms: '0' },
  { code: '1', label: '1-комнатная', rooms: '1' },
  { code: '2', label: '2-комнатная', rooms: '2' },
  { code: '3', label: '3 комнаты и больше', rooms: '3,4' },
  { code: ANY, label: 'Не важно' },
];

const MLN = 1_000_000;
export const BUDGET_OPTIONS: Array<{ code: string; label: string; min?: number; max?: number }> = [
  { code: '1', label: 'до 5 млн ₽', max: 5 * MLN },
  { code: '2', label: '5–8 млн ₽', min: 5 * MLN, max: 8 * MLN },
  { code: '3', label: '8–12 млн ₽', min: 8 * MLN, max: 12 * MLN },
  { code: '4', label: '12–20 млн ₽', min: 12 * MLN, max: 20 * MLN },
  { code: '5', label: 'от 20 млн ₽', min: 20 * MLN },
  { code: ANY, label: 'Не важно' },
];

/** Варианты срока сдачи от текущей даты: «уже сдан», ближайшие годы, «позже», «не важно». */
export function handoverOptions(now = new Date()): Array<{ code: string; label: string }> {
  const y = now.getFullYear();
  const out: Array<{ code: string; label: string }> = [{ code: 'r', label: '🔑 Уже сдан' }];
  // До октября текущий год ещё имеет смысл как отдельный вариант
  if (now.getMonth() < 9) out.push({ code: String(y), label: `В ${y} году` });
  out.push({ code: String(y + 1), label: `В ${y + 1} году` });
  out.push({ code: String(y + 2), label: `В ${y + 2} году` });
  out.push({ code: `g${y + 3}`, label: `${y + 3} и позже` });
  out.push({ code: ANY, label: 'Не важно' });
  return out;
}

const REGION_RE = /^[a-z0-9-]{1,20}$/;

export function isValidRoom(code: string): boolean {
  return ROOM_OPTIONS.some((o) => o.code === code);
}
export function isValidBudget(code: string): boolean {
  return BUDGET_OPTIONS.some((o) => o.code === code);
}
export function isValidHandover(code: string): boolean {
  return code === ANY || /^(r|\d{4}|g\d{4})$/.test(code);
}

/** Фильтр в callback_data: «anapa.2.3.2027». Пустые шаги — «a». */
export function encodeFilter(f: Partial<PickFilter> & { region: string }): string {
  return [f.region, f.rooms ?? ANY, f.budget ?? ANY, f.handover ?? ANY].join('.');
}

export function decodeFilter(raw: string): PickFilter | null {
  const [region, rooms = ANY, budget = ANY, handover = ANY] = (raw ?? '').split('.');
  if (!region || !REGION_RE.test(region)) return null;
  if (!isValidRoom(rooms) || !isValidBudget(budget) || !isValidHandover(handover)) return null;
  return { region, rooms, budget, handover };
}

/** Параметры для ListingsService.findAll (публичный каталог, только квартиры). */
export function filterToListingsQuery(
  f: PickFilter,
  regionId: number,
  page: number,
  perPage: number,
): Record<string, unknown> {
  const q: Record<string, unknown> = {
    region_id: regionId,
    kind: 'APARTMENT',
    sort: 'price_asc',
    page: Math.max(1, Math.floor(page) || 1),
    per_page: perPage,
  };
  const rooms = ROOM_OPTIONS.find((o) => o.code === f.rooms)?.rooms;
  if (rooms) q.rooms = rooms;
  const budget = BUDGET_OPTIONS.find((o) => o.code === f.budget);
  if (budget?.min != null) q.price_min = budget.min;
  if (budget?.max != null) q.price_max = budget.max;
  if (f.handover !== ANY) q.handover = f.handover;
  return q;
}

export function handoverLabel(code: string): string {
  if (code === ANY) return 'срок сдачи не важен';
  if (code === 'r') return 'дом сдан';
  if (code.startsWith('g')) return `сдача с ${code.slice(1)} года`;
  return `сдача в ${code} году`;
}

/** «Анапа · 2-комнатная · 5–8 млн ₽ · сдача в 2027 году» */
export function filterSummary(f: PickFilter, regionName: string): string {
  const parts = [regionName];
  if (f.rooms !== ANY) parts.push(ROOM_OPTIONS.find((o) => o.code === f.rooms)?.label ?? '');
  if (f.budget !== ANY) parts.push(BUDGET_OPTIONS.find((o) => o.code === f.budget)?.label ?? '');
  if (f.handover !== ANY) parts.push(handoverLabel(f.handover));
  return parts.filter(Boolean).join(' · ');
}

/* ─── Кнопки (callback_data ≤ 64 байт) ─── */

export type BotAction =
  | { kind: 'menu' }
  | { kind: 'pick_start' }
  | { kind: 'pick_rooms'; region: string }
  | { kind: 'pick_budget'; filter: PickFilter }
  | { kind: 'pick_handover'; filter: PickFilter }
  | { kind: 'pick_results'; filter: PickFilter; page: number }
  | { kind: 'blocks_start' }
  | { kind: 'blocks_list'; region: string; page: number }
  | { kind: 'block_flats'; blockId: number; page: number }
  | { kind: 'mortgage_start' }
  | { kind: 'mortgage_amount'; amount: number }
  | { kind: 'mortgage_down'; amount: number; downPct: number }
  | { kind: 'mortgage_result'; amount: number; downPct: number; years: number }
  | {
      kind: 'lead_start';
      type: LeadType;
      listingId?: number;
      blockId?: number;
      filter?: PickFilter;
      context?: string;
    }
  | { kind: 'lead_skip_comment' }
  | { kind: 'lead_consent_yes' }
  | { kind: 'lead_cancel' }
  | { kind: 'contacts' }
  | { kind: 'noop' }
  | { kind: 'legacy' };

export const CB = {
  menu: 'm',
  pickStart: 'pk',
  pickRooms: (region: string) => `pr:${region}`,
  pickBudget: (f: PickFilter) => `pb:${encodeFilter(f)}`,
  pickHandover: (f: PickFilter) => `ph:${encodeFilter(f)}`,
  pickResults: (f: PickFilter, page = 1) => `ps:${encodeFilter(f)}:${page}`,
  blocksStart: 'bk',
  blocksList: (region: string, page = 1) => `bl:${region}:${page}`,
  blockFlats: (blockId: number, page = 1) => `bf:${blockId}:${page}`,
  mortgageStart: 'mg',
  mortgageAmount: (amount: number) => `ma:${amount}`,
  mortgageDown: (amount: number, pct: number) => `md:${amount}:${pct}`,
  mortgageResult: (amount: number, pct: number, years: number) => `mr:${amount}:${pct}:${years}`,
  leadGeneral: 'lg',
  leadMortgage: 'lm',
  leadListing: (id: number) => `ll:${id}`,
  leadBlock: (id: number) => `lb:${id}`,
  leadPick: (f: PickFilter) => `lp:${encodeFilter(f)}`,
  leadSkipComment: 'ls',
  leadConsentYes: 'ly',
  leadCancel: 'lx',
  contacts: 'ct',
  noop: 'x',
} as const;

function posInt(raw: string | undefined, max = 1_000_000_000): number | null {
  if (!raw || !/^\d{1,10}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= max ? n : null;
}

const MORTGAGE_AMOUNT_MAX = 500 * MLN;

export function parseCallback(data: string): BotAction {
  const raw = String(data ?? '');
  const [head, a, b, c] = raw.split(':');
  switch (head) {
    case 'm':
      return { kind: 'menu' };
    case 'pk':
      return { kind: 'pick_start' };
    case 'pr':
      return a && REGION_RE.test(a) ? { kind: 'pick_rooms', region: a } : { kind: 'menu' };
    case 'pb':
    case 'ph': {
      const filter = decodeFilter(a ?? '');
      if (!filter) return { kind: 'menu' };
      return head === 'pb' ? { kind: 'pick_budget', filter } : { kind: 'pick_handover', filter };
    }
    case 'ps': {
      const filter = decodeFilter(a ?? '');
      if (!filter) return { kind: 'menu' };
      return { kind: 'pick_results', filter, page: posInt(b, 10_000) ?? 1 };
    }
    case 'bk':
      return { kind: 'blocks_start' };
    case 'bl':
      return a && REGION_RE.test(a)
        ? { kind: 'blocks_list', region: a, page: posInt(b, 10_000) ?? 1 }
        : { kind: 'blocks_start' };
    case 'bf': {
      const blockId = posInt(a);
      return blockId ? { kind: 'block_flats', blockId, page: posInt(b, 10_000) ?? 1 } : { kind: 'blocks_start' };
    }
    case 'mg':
      return { kind: 'mortgage_start' };
    case 'ma': {
      const amount = posInt(a, MORTGAGE_AMOUNT_MAX);
      return amount ? { kind: 'mortgage_amount', amount } : { kind: 'mortgage_start' };
    }
    case 'md': {
      const amount = posInt(a, MORTGAGE_AMOUNT_MAX);
      const downPct = Number(b);
      if (!amount || !Number.isInteger(downPct) || downPct < 0 || downPct > 90) return { kind: 'mortgage_start' };
      return { kind: 'mortgage_down', amount, downPct };
    }
    case 'mr': {
      const amount = posInt(a, MORTGAGE_AMOUNT_MAX);
      const downPct = Number(b);
      const years = posInt(c, 40);
      if (!amount || !years || !Number.isInteger(downPct) || downPct < 0 || downPct > 90) {
        return { kind: 'mortgage_start' };
      }
      return { kind: 'mortgage_result', amount, downPct, years };
    }
    case 'lg':
      return { kind: 'lead_start', type: 'CONSULTATION' };
    case 'lm':
      return { kind: 'lead_start', type: 'MORTGAGE', context: 'Ипотека: расчёт в Telegram-боте' };
    case 'll': {
      const listingId = posInt(a);
      return listingId ? { kind: 'lead_start', type: 'CONSULTATION', listingId } : { kind: 'menu' };
    }
    case 'lb': {
      const blockId = posInt(a);
      return blockId ? { kind: 'lead_start', type: 'CONSULTATION', blockId } : { kind: 'menu' };
    }
    case 'lp': {
      const filter = decodeFilter(a ?? '');
      return filter ? { kind: 'lead_start', type: 'SELECTION', filter } : { kind: 'lead_start', type: 'SELECTION' };
    }
    case 'ls':
      return { kind: 'lead_skip_comment' };
    case 'ly':
      return { kind: 'lead_consent_yes' };
    case 'lx':
      return { kind: 'lead_cancel' };
    case 'ct':
      return { kind: 'contacts' };
    case 'x':
      return { kind: 'noop' };
    default:
      // Кнопки прошлой версии бота (cat|…, sr|…, cs|…) и мусор — показываем меню
      return { kind: 'legacy' };
  }
}

/* ─── Текстовые команды и кнопки нижнего меню ─── */

export const MENU_LABELS = {
  pick: '🔎 Подобрать квартиру',
  blocks: '🏙 Новостройки',
  mortgage: '💰 Ипотека',
  lead: '📝 Оставить заявку',
  contacts: '📍 Контакты',
  site: '🌐 Открыть сайт',
} as const;

export type TextIntent =
  | 'start'
  | 'pick'
  | 'blocks'
  | 'mortgage'
  | 'lead'
  | 'contacts'
  | 'cancel'
  | 'help'
  | null;

const TEXT_INTENTS: Record<string, Exclude<TextIntent, null>> = {
  '/start': 'start',
  '/menu': 'start',
  'меню': 'start',
  'главное меню': 'start',
  '/pick': 'pick',
  '/search': 'pick',
  'подобрать квартиру': 'pick',
  'поиск': 'pick',
  '/catalog': 'blocks',
  '/novostroyki': 'blocks',
  'новостройки': 'blocks',
  'каталог': 'blocks',
  '/mortgage': 'mortgage',
  '/ipoteka': 'mortgage',
  'ипотека': 'mortgage',
  '/consult': 'lead',
  '/zayavka': 'lead',
  'оставить заявку': 'lead',
  'консультация': 'lead',
  'заявка': 'lead',
  '/contacts': 'contacts',
  'контакты': 'contacts',
  '/cancel': 'cancel',
  'отмена': 'cancel',
  '/help': 'help',
  'помощь': 'help',
};

/** Команда или текст кнопки нижнего меню → намерение. Эмодзи и «@имя_бота» отбрасываются. */
export function textIntent(text: string): TextIntent {
  const first = (text ?? '').trim().split(/\s+/)[0] ?? '';
  if (first.startsWith('/')) {
    const cmd = first.split('@')[0].toLowerCase();
    return TEXT_INTENTS[cmd] ?? null;
  }
  const cleaned = (text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return TEXT_INTENTS[cleaned] ?? null;
}

/* ─── Проверка ввода ─── */

/** Имя: 2–100 символов, буквы, пробелы, дефис, апостроф, точка. */
export function normalizeName(raw: string): string | null {
  const s = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (s.length < 2 || s.length > 100) return null;
  if (!/^[\p{L}][\p{L}\s'’.-]*$/u.test(s)) return null;
  return s;
}

/**
 * Российский номер → «+7XXXXXXXXXX». Принимает 8…, 7…, +7…, 9XXXXXXXXX (10 цифр),
 * номер из «Поделиться контактом» (без плюса). Иначе null — так же строго, как форма на сайте.
 */
export function normalizeRuPhone(raw: string): string | null {
  const digits = (raw ?? '').replace(/\D/g, '');
  let d = digits;
  if (d.length === 10 && d.startsWith('9')) d = `7${d}`;
  if (d.length === 11 && d.startsWith('8')) d = `7${d.slice(1)}`;
  if (d.length !== 11 || !d.startsWith('7')) return null;
  return `+${d}`;
}

/** Проверка тем же выражением, что и в CreateRequestDto (форма на сайте). */
export const SITE_PHONE_RE = /^(\+7|7|8)[\s\-()]*(\d[\s\-()]*){10}$/;

/* ─── Форматирование ─── */

export function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function num(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v));
  return Number.isFinite(n) ? n : null;
}

export function formatRub(v: number): string {
  return `${Math.round(v).toLocaleString('ru-RU').replace(/\u00a0/g, ' ')} ₽`;
}

/** 6 500 000 → «6,5 млн ₽»; 850 000 → «850 тыс. ₽» */
export function formatRubShort(v: number): string {
  if (v >= MLN) {
    const m = Math.round((v / MLN) * 10) / 10;
    return `${m.toLocaleString('ru-RU')} млн ₽`;
  }
  return `${Math.round(v / 1000).toLocaleString('ru-RU').replace(/\u00a0/g, ' ')} тыс. ₽`;
}

export function formatArea(v: number): string {
  return `${(Math.round(v * 10) / 10).toLocaleString('ru-RU')} м²`;
}

export function roomCategoryFromName(name?: string | null): number | null {
  const n = (name ?? '').toLowerCase();
  if (!n) return null;
  if (n.includes('студ')) return 0;
  const m = n.match(/(\d)/);
  if (m) return Math.min(4, Number(m[1]));
  if (/одно/.test(n)) return 1;
  if (/двух/.test(n)) return 2;
  if (/тр[её]х/.test(n)) return 3;
  return null;
}

export function roomShortLabel(name?: string | null): string {
  const cat = roomCategoryFromName(name);
  if (cat === 0) return 'Студия';
  if (cat == null) return 'Квартира';
  return cat >= 4 ? '4+ комн. квартира' : `${cat}-комн. квартира`;
}

const QUARTER = ['I', 'II', 'III', 'IV'];

/** Срок сдачи: в прошлом — «дом сдан», иначе «IV кв. 2027». */
export function deadlineLabel(raw: unknown, now = new Date()): string | null {
  if (!raw) return null;
  const d = raw instanceof Date ? raw : new Date(String(raw));
  if (Number.isNaN(d.getTime())) return null;
  if (d.getTime() <= now.getTime()) return 'дом сдан';
  return `${QUARTER[Math.floor(d.getUTCMonth() / 3)]} кв. ${d.getUTCFullYear()}`;
}

export function withUtm(url: string, campaign: string): string {
  try {
    const u = new URL(url);
    u.searchParams.set('utm_source', BOT_UTM_SOURCE);
    u.searchParams.set('utm_medium', 'messenger');
    u.searchParams.set('utm_campaign', campaign);
    return u.toString();
  } catch {
    return url;
  }
}

export function absoluteUrl(siteUrl: string, url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  if (!url.startsWith('/')) return null;
  return `${siteUrl}${url}`;
}

/** Квартира в том виде, в каком её отдаёт ListingsService.findAll (публичный каталог). */
export interface BotListing {
  id: number;
  price?: unknown;
  address?: string | null;
  block?: { name?: string | null; slug?: string | null } | null;
  apartment?: {
    areaTotal?: unknown;
    floor?: number | null;
    floorsTotal?: number | null;
    roomType?: { name?: string | null; nameOne?: string | null } | null;
    buildingDeadline?: unknown;
    blockName?: string | null;
    blockAddress?: string | null;
    planUrl?: string | null;
    finishingPhotoUrl?: string | null;
  } | null;
}

export function listingUrl(siteUrl: string, l: Pick<BotListing, 'id'>): string {
  return `${siteUrl}/apartment/${l.id}`;
}

export function listingCardHtml(l: BotListing, now = new Date()): string {
  const ap = l.apartment ?? {};
  const price = num(l.price);
  const area = num(ap.areaTotal);
  const title = [roomShortLabel(ap.roomType?.nameOne ?? ap.roomType?.name), area ? formatArea(area) : null]
    .filter(Boolean)
    .join(', ');
  const floor =
    ap.floor != null ? `${ap.floor}${ap.floorsTotal ? `/${ap.floorsTotal}` : ''} этаж` : null;
  const blockName = l.block?.name || ap.blockName;
  const address = ap.blockAddress || l.address;
  const deadline = deadlineLabel(ap.buildingDeadline, now);
  const lines = [
    `<b>${escapeHtml(title)}</b>${floor ? ` · ${escapeHtml(floor)}` : ''}`,
    blockName ? `🏢 ЖК «${escapeHtml(blockName)}»` : null,
    price && price > 0
      ? `💰 <b>${escapeHtml(formatRub(price))}</b>${area ? ` · ${escapeHtml(formatRub(price / area))}/м²` : ''}`
      : '💰 Цена по запросу',
    deadline ? `🗓 Сдача: ${escapeHtml(deadline)}` : null,
    address ? `📍 ${escapeHtml(address)}` : null,
  ];
  return lines.filter((x): x is string => Boolean(x)).join('\n');
}

export interface BotBlock {
  id: number;
  name: string;
  slug: string;
  status?: string | null;
  district?: { name?: string | null } | null;
  addresses?: Array<{ address?: string | null }>;
  images?: Array<{ url?: string | null }>;
  buildings?: Array<{ deadline?: unknown; deadlineKey?: unknown }>;
  listingPriceMin?: number | null;
  _count?: { listings?: number } | null;
}

export function blockUrl(siteUrl: string, b: Pick<BotBlock, 'slug'>): string {
  return `${siteUrl}/complex/${encodeURIComponent(b.slug)}`;
}

/** Ближайший срок сдачи по корпусам ЖК; все сданы — «дом сдан». */
export function blockDeadlineLabel(b: BotBlock, now = new Date()): string | null {
  if (b.status === 'COMPLETED') return 'дом сдан';
  const dates = (b.buildings ?? [])
    .map((x) => x.deadlineKey ?? x.deadline)
    .map((v) => (v ? new Date(String(v instanceof Date ? v.toISOString() : v)) : null))
    .filter((d): d is Date => d != null && !Number.isNaN(d.getTime()));
  if (!dates.length) return null;
  const future = dates.filter((d) => d.getTime() > now.getTime()).sort((x, y) => x.getTime() - y.getTime());
  if (!future.length) return 'дом сдан';
  const first = deadlineLabel(future[0], now);
  const last = deadlineLabel(future[future.length - 1], now);
  return first === last ? first : `${first} – ${last}`;
}

export function blockCardHtml(b: BotBlock, now = new Date()): string {
  const address = b.addresses?.[0]?.address;
  const deadline = blockDeadlineLabel(b, now);
  const count = b._count?.listings;
  const lines = [
    `<b>ЖК «${escapeHtml(b.name)}»</b>`,
    b.district?.name ? `📌 ${escapeHtml(b.district.name)}` : null,
    b.listingPriceMin && b.listingPriceMin > 0
      ? `💰 Квартиры от <b>${escapeHtml(formatRubShort(b.listingPriceMin))}</b>`
      : '💰 Цены уточняйте у менеджера',
    count ? `🏠 В продаже: ${count} ${plural(count, 'квартира', 'квартиры', 'квартир')}` : null,
    deadline ? `🗓 Сдача: ${escapeHtml(deadline)}` : null,
    address ? `📍 ${escapeHtml(address)}` : null,
  ];
  return lines.filter((x): x is string => Boolean(x)).join('\n');
}

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/* ─── Ипотека ─── */

export interface MortgageProgram {
  name: string;
  rate: number;
  note?: string;
}

/** Как на сайте (apps/web/src/redesign/components/mortgage/mortgage-math.ts): пустая настройка — эти программы.
 * Льготных нет: у них лимит суммы и срока, доступность для лота подтверждает банк. */
export const DEFAULT_MORTGAGE_PROGRAMS: MortgageProgram[] = [
  { name: 'Базовая', rate: 20, note: 'рыночная ставка для примера, точную назовёт банк' },
];

/** Льготная программа по названию — копия isPreferentialProgram с сайта */
export function isPreferentialProgram(name: string): boolean {
  return (
    /сем(ей|ь)|льготн|субсид|гос[а-яё.]*\s*поддержк|сельск|военн|дальневост|арктич/i.test(name) ||
    /(^|[^a-zа-яё])(it|ит|айти)([^a-zа-яё]|$)/i.test(name)
  );
}

/** Настройка mortgage_programs_json без льготных; пусто или битый JSON — программы по умолчанию. */
export function parseMortgagePrograms(raw: string | null | undefined): MortgageProgram[] {
  if (!raw?.trim()) return DEFAULT_MORTGAGE_PROGRAMS;
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return DEFAULT_MORTGAGE_PROGRAMS;
    const out: MortgageProgram[] = [];
    for (const row of data) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      const rate = typeof r.rate === 'string' ? Number(r.rate.replace(',', '.')) : r.rate;
      if (typeof r.name !== 'string' || !r.name.trim() || isPreferentialProgram(r.name)) continue;
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 100) continue;
      out.push({
        name: r.name.trim(),
        rate,
        ...(typeof r.note === 'string' && r.note.trim() ? { note: r.note.trim() } : {}),
      });
    }
    return out.length ? out : DEFAULT_MORTGAGE_PROGRAMS;
  } catch {
    return DEFAULT_MORTGAGE_PROGRAMS;
  }
}

/** Аннуитетный платёж в месяц. Ставка 0 — равные доли. */
export function monthlyPayment(principal: number, ratePct: number, years: number): number {
  const n = Math.round(years * 12);
  if (!(principal > 0) || !(n > 0)) return 0;
  const i = ratePct / 100 / 12;
  if (i <= 0) return principal / n;
  const k = Math.pow(1 + i, n);
  return (principal * i * k) / (k - 1);
}

export const MORTGAGE_AMOUNTS = [3, 5, 7, 10, 15].map((m) => m * MLN);
export const MORTGAGE_DOWN_PCTS = [20, 30, 50];
export const MORTGAGE_YEARS = [10, 15, 20, 30];

/** Сумма из текста: «6,5 млн», «6500000», «6 500 000 ₽», «7.2». */
export function parseAmount(raw: string): number | null {
  const s = (raw ?? '').toLowerCase().replace(/\s|₽|руб\.?|р\./g, '').replace(',', '.');
  const m = s.match(/^(\d+(?:\.\d+)?)(млн|м|тыс|т|k|к)?$/);
  if (!m) return null;
  let v = Number(m[1]);
  const unit = m[2];
  if (unit === 'млн' || unit === 'м') v *= MLN;
  else if (unit === 'тыс' || unit === 'т' || unit === 'k' || unit === 'к') v *= 1000;
  else if (v < 1000) v *= MLN; // «7.2» — миллионы
  v = Math.round(v);
  if (v < 300_000 || v > MORTGAGE_AMOUNT_MAX) return null;
  return v;
}

export function mortgageResultHtml(
  amount: number,
  downPct: number,
  years: number,
  programs: MortgageProgram[],
): string {
  const down = Math.round((amount * downPct) / 100);
  const credit = amount - down;
  const rows = programs.slice(0, 6).map((p) => {
    const pay = monthlyPayment(credit, p.rate, years);
    return `• ${escapeHtml(p.name)} — ${escapeHtml(String(p.rate).replace('.', ','))} %: <b>${escapeHtml(formatRub(pay))}</b>/мес`;
  });
  return [
    '<b>💰 Расчёт ипотеки</b>',
    '',
    `Стоимость: <b>${escapeHtml(formatRub(amount))}</b>`,
    `Первый взнос ${downPct} %: ${escapeHtml(formatRub(down))}`,
    `Кредит: ${escapeHtml(formatRub(credit))} на ${years} ${plural(years, 'год', 'года', 'лет')}`,
    '',
    '<b>Платёж в месяц:</b>',
    ...rows,
    '',
    '<i>Условия ипотеки зависят от выбранного лота и банка. Расчёт примерный. Точную ставку и одобрение подберёт ипотечный специалист — бесплатно.</i>',
  ].join('\n');
}

/* ─── Заявка ─── */

export interface LeadPayload {
  name: string;
  phone: string;
  type: LeadType;
  listingId?: number;
  blockId?: number;
  comment: string;
  sourceUrl: string;
  consent: true;
  consentVersion: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
}

/** Тело для RequestsService.create — те же поля и проверки, что у формы на сайте. */
export function buildLeadPayload(
  lead: LeadDraft,
  opts: { siteUrl: string; telegramUsername?: string | null },
): LeadPayload | null {
  const name = normalizeName(lead.name ?? '');
  const phone = normalizeRuPhone(lead.phone ?? '');
  if (!name || !phone || !SITE_PHONE_RE.test(phone)) return null;
  const parts = [
    'Заявка из Telegram-бота.',
    lead.context ? lead.context : null,
    lead.comment ? `Комментарий: ${lead.comment}` : null,
    opts.telegramUsername ? `Telegram: @${opts.telegramUsername}` : null,
  ].filter(Boolean);
  const sourcePath = lead.listingId
    ? `/apartment/${lead.listingId}`
    : lead.type === 'MORTGAGE'
      ? '/mortgage'
      : '/catalog';
  return {
    name,
    phone,
    type: lead.type,
    ...(lead.listingId ? { listingId: lead.listingId } : {}),
    ...(lead.blockId ? { blockId: lead.blockId } : {}),
    comment: parts.join('\n').slice(0, 4000),
    sourceUrl: withUtm(`${opts.siteUrl}${sourcePath}`, 'bot_lead'),
    consent: true,
    consentVersion: PD_CONSENT_VERSION,
    utmSource: BOT_UTM_SOURCE,
    utmMedium: 'messenger',
    utmCampaign: 'bot_lead',
  };
}

export function consentHtml(siteUrl: string, lead: LeadDraft): string {
  return [
    '<b>Проверьте заявку</b>',
    '',
    `👤 ${escapeHtml(lead.name ?? '')}`,
    `📞 ${escapeHtml(lead.phone ?? '')}`,
    lead.context ? `🏠 ${escapeHtml(lead.context)}` : null,
    lead.comment ? `💬 ${escapeHtml(lead.comment)}` : null,
    '',
    'Нажимая «Согласен», вы даёте согласие на обработку персональных данных (имя, телефон) ' +
      'агентству недвижимости «Южный акцент» для связи с вами по заявке — ' +
      `<a href="${escapeHtml(`${siteUrl}/personal-data-consent`)}">текст согласия</a>, ` +
      `<a href="${escapeHtml(`${siteUrl}/privacy`)}">политика конфиденциальности</a>.`,
  ]
    .filter((x) => x !== null)
    .join('\n');
}

/* ─── Ограничение частоты ─── */

/** Скользящее окно: не больше limit событий за windowMs на ключ (чат). */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 10_000,
  ) {}

  allow(key: string, now = Date.now()): boolean {
    const from = now - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > from);
    if (list.length >= this.limit) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > this.maxKeys) {
      for (const [k, v] of this.hits) {
        if (!v.length || v[v.length - 1] <= from) this.hits.delete(k);
        if (this.hits.size <= this.maxKeys / 2) break;
      }
    }
    return true;
  }
}
