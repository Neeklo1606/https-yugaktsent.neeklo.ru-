import type { SyntheticEvent } from 'react';
import { BRAND_LOGO_SRC } from '@/redesign/lib/branding';

/** Generic SVG placeholder in public/ */
export const IMAGE_PLACEHOLDER = '/placeholder.svg';

/** Branded logo fallback for listing thumbnails */
export const IMAGE_LOGO_SRC = BRAND_LOGO_SRC;

export const MEDIA_ASPECT = {
  card: 'aspect-video', // 16:9
  sidebar: 'aspect-[4/3]',
  popup: 'aspect-video', // 16:9
} as const;

export function isValidImageUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return trimmed.length > 0 && trimmed !== IMAGE_PLACEHOLDER;
}

/** True when UI should skip network load and show fallback immediately. */
export function shouldUseFallbackImage(url: unknown): boolean {
  return !isValidImageUrl(url);
}

/** Resolve URL for <img src> — never returns empty string. */
export function getSafeImageUrl(url: unknown, fallback: string = IMAGE_PLACEHOLDER): string {
  return isValidImageUrl(url) ? url.trim() : fallback;
}

/**
 * One-shot img onError handler — swaps to fallback without infinite loop.
 * Prefer StableMediaFrame for new code.
 */
export function handleImageError(
  event: SyntheticEvent<HTMLImageElement, Event>,
  fallback: string = IMAGE_PLACEHOLDER,
): void {
  const el = event.currentTarget;
  if (el.dataset.lgMediaFallback === '1') return;
  el.dataset.lgMediaFallback = '1';
  el.onerror = null;
  el.src = fallback;
}

/** Decorative catalog/card images use empty alt; provide context when known. */
export function imageAltText(context?: string | null, decorative = true): string {
  if (decorative) return '';
  return context?.trim() ?? '';
}

/** Ширины, которые отдаёт ресайзер nginx `/img/<w>/…` */
export const IMAGE_PROXY_WIDTHS = [480, 800, 1280] as const;

const PROFITBASE_RE = /^https?:\/\/(pb\d+(?:\.tochno)?)\.profitbase\.ru\/(uploads\/.+)$/i;
/**
 * Планировки ССК: через наш кэш nginx `/img/ssk/…`, свой домен вместо стороннего. Без ресайза PNG весят до 186 КБ
 * (главная — 2,9 МБ, акт 02.12, С1). С флагом `VITE_IMAGE_PROXY_SSK_RESIZE=1` — уменьшенные копии `/img/<w>/ssk/…`
 * (нужна правка nginx: docs/ops/nginx-2026-12-06-ssk-resize.md).
 */
const SSK_RE = /^https?:\/\/bx\.sskuban\.ru\/(upload\/[^?#]+\.(?:png|jpe?g|webp))$/i;
/** Файлы с нашего сервера: /uploads/… или полный адрес сайта (так их хранит API обложек) */
const LOCAL_UPLOAD_RE = /^(?:https?:\/\/[^/]+)?\/(uploads\/.+\.(?:jpe?g|png|webp))$/i;

/**
 * Наши хосты: домен сайта, его вариант с www и без, плюс прежние адреса из `VITE_LEGACY_SITE_HOSTS`
 * (через запятую; деплой ставит yugaktsent.neeklo.ru — в базе до миграции лежат абсолютные ссылки
 * на старый домен, и без этого они пошли бы мимо ресайзера в полном размере и через 301).
 */
function ownHosts(): Set<string> {
  const hosts = new Set<string>();
  const site = import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined;
  if (site) {
    try {
      const host = new URL(site).host.toLowerCase();
      hosts.add(host);
      hosts.add(host.startsWith('www.') ? host.slice(4) : `www.${host}`);
    } catch {
      /* кривой адрес сайта — остаются legacy и текущий хост */
    }
  }
  const legacy = (import.meta.env.VITE_LEGACY_SITE_HOSTS as string | undefined) ?? '';
  for (const h of legacy.split(',')) if (h.trim()) hosts.add(h.trim().toLowerCase());
  if (typeof window !== 'undefined' && window.location?.host) hosts.add(window.location.host.toLowerCase());
  return hosts;
}

function isOwnOrigin(url: string): boolean {
  if (url.startsWith('/')) return true;
  try {
    return ownHosts().has(new URL(url).host.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Фото Profitbase и скачанные к нам копии — оригиналы по 0,3–4 МБ. При включённом
 * ресайзере (`VITE_IMAGE_PROXY=1`, nginx + image_filter с кэшем) отдаём уменьшенные копии.
 */
export function proxiedImageUrl(url: string, width: number): string | null {
  if (import.meta.env.VITE_IMAGE_PROXY !== '1') return null;
  const trimmed = url.trim();
  const m = PROFITBASE_RE.exec(trimmed);
  if (m) return `/img/${width}/${m[1]}/${m[2]}`;
  const ssk = SSK_RE.exec(trimmed);
  if (ssk) {
    return import.meta.env.VITE_IMAGE_PROXY_SSK_RESIZE === '1' ? `/img/${width}/ssk/${ssk[1]}` : `/img/ssk/${ssk[1]}`;
  }
  // Ресайз своих файлов — отдельная настройка nginx (`/img/<w>/local/…`), включается своим флагом
  if (import.meta.env.VITE_IMAGE_PROXY_LOCAL !== '1') return null;
  const local = LOCAL_UPLOAD_RE.exec(trimmed);
  if (local && isOwnOrigin(trimmed)) return `/img/${width}/local/${local[1]}`;
  return null;
}

/** srcSet для <img>, либо undefined, если ресайзер к этому адресу не применим */
export function imageSrcSet(url: unknown): string | undefined {
  if (!isValidImageUrl(url)) return undefined;
  const parts = IMAGE_PROXY_WIDTHS.map((w) => {
    const u = proxiedImageUrl(url, w);
    return u ? `${u} ${w}w` : null;
  });
  return parts.every(Boolean) ? parts.join(', ') : undefined;
}

/** Адрес картинки через наш ресайзер/кэш (800 px), если он применим; иначе — как есть. Для простых <img> без srcSet */
export function cachedImageUrl(url: string | null | undefined): string {
  if (!url) return '';
  return proxiedImageUrl(url, 800) ?? url;
}
