/**
 * Наполнение карточки ЖК, которого нет в фидах застройщиков: видеообзоры, генплан,
 * дополнительные фото и частые вопросы. Хранится в blocks.content (JSONB).
 *
 * Пишет только редактор из админки, но всё равно чистим: берём лишь известные поля,
 * ссылки — только http(s) или наши /uploads, тексты обрезаем.
 */
export type BlockContent = {
  videos?: string[];
  masterplanUrl?: string;
  masterplan3dUrl?: string;
  gallery?: string[];
  /** Что на фото: фасад, интерьер, ход строительства, планировка. Ключ — адрес фото (обложки или галереи) */
  galleryKinds?: Record<string, GalleryKind>;
  faq?: { q: string; a: string }[];
  /** Подзаголовок-тезис под названием («Жилой квартал у моря в 10 минутах от центра») */
  tagline?: string;
  /** Короткие фактические преимущества для блока «О комплексе» */
  highlights?: string[];
  /** Застройщик текстом, если в справочнике застройщиков его нет */
  builderName?: string;
  /** Проектные декларации: подпись («Литер 1») и ссылка на наш.дом.рф */
  declarations?: { label: string; url?: string }[];
  /** Номера ЖК в справочниках площадок — без них новостройку не примут (см. export-feeds) */
  avitoDevelopmentId?: string;
  cianJkId?: string;
  yandexBuildingId?: string;
};

export const MARKETPLACE_ID_KEYS = ['avitoDevelopmentId', 'cianJkId', 'yandexBuildingId'] as const;

export const GALLERY_KINDS = ['exterior', 'interior', 'construction', 'plan'] as const;
export type GalleryKind = (typeof GALLERY_KINDS)[number];

const MAX_URLS = 30;
const MAX_KINDS = 80;
const MAX_FAQ = 30;

function cleanUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || s.length > 2000) return null;
  if (s.startsWith('/uploads/')) return s;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function cleanText(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

export function sanitizeBlockContent(raw: unknown): BlockContent {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: BlockContent = {};
  const urls = (v: unknown) =>
    Array.isArray(v) ? [...new Set(v.map(cleanUrl).filter((x): x is string => Boolean(x)))].slice(0, MAX_URLS) : [];

  const videos = urls(r.videos);
  if (videos.length) out.videos = videos;
  const gallery = urls(r.gallery);
  if (gallery.length) out.gallery = gallery;
  if (r.galleryKinds && typeof r.galleryKinds === 'object' && !Array.isArray(r.galleryKinds)) {
    const kinds: Record<string, GalleryKind> = {};
    for (const [k, v] of Object.entries(r.galleryKinds as Record<string, unknown>)) {
      const url = cleanUrl(k);
      if (url && typeof v === 'string' && (GALLERY_KINDS as readonly string[]).includes(v)) kinds[url] = v as GalleryKind;
      if (Object.keys(kinds).length >= MAX_KINDS) break;
    }
    if (Object.keys(kinds).length) out.galleryKinds = kinds;
  }
  const mp = cleanUrl(r.masterplanUrl);
  if (mp) out.masterplanUrl = mp;
  const mp3d = cleanUrl(r.masterplan3dUrl);
  if (mp3d) out.masterplan3dUrl = mp3d;
  if (Array.isArray(r.faq)) {
    const faq = r.faq
      .map((x) => {
        const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
        return { q: cleanText(o.q, 300), a: cleanText(o.a, 3000) };
      })
      .filter((x) => x.q && x.a)
      .slice(0, MAX_FAQ);
    if (faq.length) out.faq = faq;
  }
  const tagline = cleanText(r.tagline, 160);
  if (tagline) out.tagline = tagline;
  if (Array.isArray(r.highlights)) {
    const hl = r.highlights.map((x) => cleanText(x, 120)).filter(Boolean).slice(0, 8);
    if (hl.length) out.highlights = hl;
  }
  const builderName = cleanText(r.builderName, 200);
  if (builderName) out.builderName = builderName;
  if (Array.isArray(r.declarations)) {
    const decl = r.declarations
      .map((x) => {
        const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
        const url = cleanUrl(o.url);
        const label = cleanText(o.label, 200);
        return url ? { label: label || 'Проектная декларация', url } : { label };
      })
      .filter((x) => x.label)
      .slice(0, 30);
    if (decl.length) out.declarations = decl;
  }
  for (const k of MARKETPLACE_ID_KEYS) {
    const v = r[k];
    const s = typeof v === 'number' ? String(v) : cleanText(v, 20);
    if (/^\d{1,20}$/.test(s)) out[k] = s;
  }
  return out;
}
