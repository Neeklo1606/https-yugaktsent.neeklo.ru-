/**
 * Чистые функции для блоков карточки ЖК «О комплексе», «Расположение» и «Вопросы».
 * Ничего не придумывают: всё строится только из данных ЖК и его частых вопросов.
 */

/* ---------- «О комплексе»: ключевые факты ---------- */

export type ComplexStat = {
  key: string;
  label: string;
  /** Крупная часть: «8», «1 кв. 2027», «8,93 млн ₽» */
  value: string;
  /** Мелкая приписка рядом с цифрой: «от», «до 23,5 млн ₽» */
  prefix?: string;
  sub?: string;
};

export type ComplexStatsInput = {
  deadline?: string | null;
  /** Названия корпусов/секций из данных ЖК */
  buildingNames?: string[];
  /** Сколько разных домов среди корпусов (литер с секциями = один дом) */
  housesCount?: number | null;
  priceFromText?: string | null;
  priceToText?: string | null;
  availableCount?: number | null;
  housingType?: string;
};

const clean = (v?: string | null) => {
  const t = (v ?? '').trim();
  return t && t !== '—' ? t : '';
};

export function pluralRu(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** «от 8,93 млн ₽» → { prefix: 'от', value: '8,93 млн ₽' } — приставку пишем мелко */
export function splitPricePrefix(text: string): { prefix?: string; value: string } {
  const t = text.trim();
  const m = t.match(/^(от|до)\s+(.+)$/);
  return m ? { prefix: m[1], value: m[2] } : { value: t };
}

/**
 * Крупные цифры блока «О комплексе»: срок сдачи, дома/секции, цена, в продаже.
 * Факт попадает в сетку, только если он есть в данных.
 */
export function buildComplexStats(d: ComplexStatsInput): ComplexStat[] {
  const out: ComplexStat[] = [];
  const deadline = clean(d.deadline);
  if (deadline) out.push({ key: 'deadline', label: 'Срок сдачи', value: deadline });

  const sections = d.buildingNames?.length ?? 0;
  if (sections > 0) {
    const houses = d.housesCount && d.housesCount > 0 ? d.housesCount : sections;
    if (houses < sections) {
      out.push({
        key: 'buildings',
        label: pluralRu(houses, 'дом', 'дома', 'домов'),
        value: String(houses),
        sub: `${sections} ${pluralRu(sections, 'секция', 'секции', 'секций')}`,
      });
    } else {
      out.push({ key: 'buildings', label: pluralRu(sections, 'корпус', 'корпуса', 'корпусов'), value: String(sections) });
    }
  }

  const from = clean(d.priceFromText);
  if (from && /\d/.test(from)) {
    const { prefix, value } = splitPricePrefix(from);
    const to = clean(d.priceToText);
    out.push({
      key: 'price',
      label: 'Цена',
      prefix,
      value,
      sub: to && /\d/.test(to) && to !== from ? to : undefined,
    });
  }

  const n = d.availableCount ?? 0;
  if (n > 0) {
    const apart = d.housingType === 'aparthotel';
    out.push({
      key: 'available',
      label: apart ? `${pluralRu(n, 'апартамент', 'апартамента', 'апартаментов')} в продаже` : `${pluralRu(n, 'квартира', 'квартиры', 'квартир')} в продаже`,
      value: n.toLocaleString('ru-RU'),
    });
  }
  return out;
}

/* ---------- «О комплексе»: описание ---------- */

/** Описание делим на абзацы; короткое показываем целиком, длинное — первые абзацы и «Читать полностью» */
export function splitDescription(text: string, previewChars = 420): { paragraphs: string[]; previewCount: number } {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  let total = 0;
  let previewCount = 0;
  for (const p of paragraphs) {
    if (previewCount > 0 && total + p.length > previewChars) break;
    total += p.length;
    previewCount += 1;
  }
  return { paragraphs, previewCount: Math.max(1, Math.min(previewCount, paragraphs.length)) };
}

/* ---------- «О комплексе»: преимущества ---------- */

export type HighlightIcon =
  | 'pool'
  | 'beach'
  | 'area'
  | 'star'
  | 'calendar'
  | 'parking'
  | 'kids'
  | 'school'
  | 'shop'
  | 'park'
  | 'security'
  | 'mountain'
  | 'walk'
  | 'home';

const ICON_RULES: [HighlightIcon, RegExp][] = [
  ['pool', /бассейн|аквапарк|спа\b|spa/i],
  ['beach', /пляж|мор[ея]|берег|набережн/i],
  ['parking', /парков|паркинг|машино/i],
  ['school', /школ|детск(ий|ие) сад|садик/i],
  ['kids', /детск|игров/i],
  ['shop', /магазин|ресторан|кафе|бар[ыа]?\b|торгов|коммерч/i],
  ['security', /охран|видеонаблюд|закрыт(ая|ой) территор|огорож/i],
  ['mountain', /гор[аыу]?\b|горн|вид на/i],
  ['park', /парк|сквер|лес|зелен|озеленен/i],
  ['calendar', /ввод|сдач|кв\.|квартал|\b20\d\d\b/i],
  ['star', /★|звезд|категори|отел|премиум|комфорт|бизнес/i],
  ['area', /\bга\b|гектар|территори|м²|кв\.\s?м/i],
  ['walk', /минут|пешком|шаг/i],
];

/** Подбор тонкой иконки к преимуществу по словам в тексте; не нашли — нейтральная «дом» */
export function highlightIcon(text: string): HighlightIcon {
  for (const [icon, re] of ICON_RULES) if (re.test(text)) return icon;
  return 'home';
}

/** Преимущество «Ввод в эксплуатацию — I кв. 2027» повторяет срок сдачи из фактов — убираем дубль */
export function dedupeHighlights(highlights: string[], deadline?: string | null): string[] {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-zа-яё0-9]/gi, '');
  const d = clean(deadline);
  const year = d.match(/20\d\d/)?.[0];
  const seen = new Set<string>();
  return highlights.filter((h) => {
    const k = norm(h);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    if (year && /ввод|сдач/i.test(h) && h.includes(year)) return false;
    return true;
  });
}

/* ---------- «Расположение» ---------- */

export function yandexRouteUrl(lat: number, lng: number): string {
  return `https://yandex.ru/maps/?rtext=~${lat},${lng}&rtt=auto`;
}

/** 2ГИС ждёт координаты в порядке «долгота,широта» */
export function twoGisRouteUrl(lat: number, lng: number): string {
  return `https://2gis.ru/routeSearch/rsType/car/to/${lng},${lat}`;
}

export function yandexPointUrl(lat: number, lng: number, zoom = 16): string {
  return `https://yandex.ru/maps/?pt=${lng},${lat}&z=${zoom}&l=map`;
}

/** Поиск адреса в Яндекс Картах — для ЖК без координат */
export function yandexSearchUrl(query: string): string {
  return `https://yandex.ru/maps/?text=${encodeURIComponent(query)}`;
}

/** «Анапа» + «проезд Сосновый, 10» → «Анапа, проезд Сосновый, 10»; город не повторяем */
export function joinAddress(city?: string | null, street?: string | null): string {
  const c = clean(city);
  const s = clean(street);
  if (s && c && !s.toLowerCase().includes(c.toLowerCase())) return `${c}, ${s}`;
  return s || c;
}

/** Адрес — это только город, без улицы: искать по нему точку ЖК нет смысла */
export function isCityOnly(address: string, city?: string | null): boolean {
  const c = clean(city).toLowerCase();
  return !address.trim() || (Boolean(c) && address.trim().toLowerCase() === c);
}

/* ---------- Плитки OpenStreetMap (запасная карта без ключа) ---------- */

export const OSM_TILE = 256;

/** Широта/долгота → мировые пиксели Web Mercator на зуме z */
export function lngLatToWorld(lat: number, lng: number, z: number): { x: number; y: number } {
  const scale = OSM_TILE * 2 ** z;
  const x = ((lng + 180) / 360) * scale;
  const s = Math.sin((Math.max(Math.min(lat, 85.0511), -85.0511) * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale;
  return { x, y };
}

/* ---------- «Вопросы»: поиск и подсказки ---------- */

export type FaqItem = { q: string; a: string };

const STOP = new Set([
  'а', 'в', 'во', 'и', 'к', 'ко', 'на', 'над', 'о', 'об', 'от', 'по', 'под', 'при', 'про', 'с', 'со', 'у', 'за', 'из',
  'для', 'до', 'же', 'ли', 'не', 'ни', 'но', 'или', 'это', 'что', 'как', 'какой', 'какая', 'какие', 'какое', 'ли',
  'есть', 'можно', 'мне', 'я', 'мы', 'вы', 'там', 'тут', 'здесь', 'ли', 'ж', 'бы', 'то', 'так', 'уже', 'еще', 'ещё',
  'жк', 'комплекс', 'комплексе', 'комплекса',
]);

export function normalizeRu(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[«»"“”„'’.,!?;:()\-–—/\\]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Грубая основа слова: первые 5 букв — «ипотеку», «ипотека», «ипотечный» совпадут */
function stem(w: string): string {
  return w.length > 5 ? w.slice(0, 5) : w;
}

export function tokensRu(s: string): string[] {
  return normalizeRu(s)
    .split(' ')
    .filter((w) => w && !STOP.has(w) && (w.length > 1 || /\d/.test(w)))
    .map(stem);
}

/**
 * Поиск по вопросам и ответам. Совпадение в вопросе весит больше, чем в ответе.
 * Пустой запрос — все вопросы как есть. Без совпадений — пустой список.
 */
export function searchFaq(items: FaqItem[], query: string): FaqItem[] {
  const q = normalizeRu(query);
  if (!q) return items;
  const words = tokensRu(query);
  const scored = items
    .map((item, index) => {
      const qn = normalizeRu(item.q);
      const an = normalizeRu(item.a);
      let score = 0;
      if (qn.includes(q)) score += 10;
      else if (an.includes(q)) score += 4;
      const qt = new Set(tokensRu(item.q));
      const at = new Set(tokensRu(item.a));
      for (const w of words) {
        if (qt.has(w)) score += 3;
        else if ([...qt].some((t) => t.startsWith(w) || w.startsWith(t))) score += 2;
        else if (at.has(w)) score += 1;
      }
      return { item, index, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((x) => x.item);
}

/**
 * Ответ «ассистента»: лучший вопрос из FAQ, если он правда похож на заданный.
 * Своих ответов не сочиняем — либо ответ из FAQ, либо null («спросите менеджера»).
 */
export function bestFaqAnswer(items: FaqItem[], query: string): FaqItem | null {
  const words = tokensRu(query);
  if (!words.length) return null;
  const top = searchFaq(items, query)[0];
  if (!top) return null;
  const qt = new Set([...tokensRu(top.q), ...tokensRu(top.a)]);
  const hits = words.filter((w) => qt.has(w) || [...qt].some((t) => t.startsWith(w) || w.startsWith(t))).length;
  // Для коротких запросов хватит одного слова, для длинных — хотя бы трети слов
  return hits >= Math.max(1, Math.ceil(words.length / 3)) ? top : null;
}

/** Короткая подпись для чипа: «Когда сдача ЖК «Мореград»?» → «Когда сдача?» */
export function faqChipLabel(q: string, max = 34): string {
  let t = q
    .replace(/\s*(ЖК\s*)?«[^»]*»/g, '')
    .replace(/\s+в\s*\?$/, '?')
    .replace(/\s+\?/g, '?')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (t.length > max) t = `${t.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
  return t;
}
