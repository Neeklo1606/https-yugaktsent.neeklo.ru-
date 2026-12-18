import { useEffect } from 'react';
import { useSiteBrand } from '@/redesign/hooks/useSiteBrand';
import { withoutLegacyBrand } from '@/shared/lib/site-brand-text';

const SITE_URL = (import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined)?.replace(/\/+$/, '') || 'https://www.ugakcent.ru';

export type EntitySeoInput = {
  title: string;
  description: string;
  pathname: string;
  imageUrl?: string | null;
  jsonLd?: Record<string, unknown>;
};

function setMeta(name: string, content: string, property = false) {
  const sel = property ? `meta[property="${name}"]` : `meta[name="${name}"]`;
  let el = document.querySelector(sel) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    if (property) el.setAttribute('property', name);
    else el.setAttribute('name', name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function setCanonical(href: string) {
  let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.rel = 'canonical';
    document.head.appendChild(link);
  }
  link.href = href;
}

const ENTITY_JSON_LD_ID = 'lg-entity-seo-jsonld';

function normalizeSeoPath(pathname: string): string {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    /* битый %-код — сравниваем как есть */
  }
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

/**
 * Адрес, чьи title/description сейчас выставила страница сущности (ЖК, квартира, новость…).
 * Общий SeoRouteMeta сверяется с ним и не затирает заголовок страницы шаблонным
 * «Страница жилого комплекса» / «Карточка квартиры», когда позже догружаются настройки сайта.
 */
let entitySeoPath: string | null = null;

export function isEntitySeoActiveFor(pathname: string): boolean {
  return entitySeoPath != null && entitySeoPath === normalizeSeoPath(pathname);
}

/** Только для тестов */
export function __resetEntitySeoOwnerForTests() {
  entitySeoPath = null;
}

/**
 * Page-level entity SEO — complex/apartment detail pages (Iter 64).
 * Client-side only; no SSR rewrite.
 */
export function useEntitySeoMeta(input: EntitySeoInput | null) {
  const { shortName } = useSiteBrand();

  useEffect(() => {
    if (!input) return;

    const siteName = shortName;
    const title = withoutLegacyBrand(input.title, siteName);
    const description = withoutLegacyBrand(input.description, siteName);
    // Бренд в хвосте — только если заголовок укладывается в 65 знаков (длинные поисковики обрезают)
    const withBrand = `${title} | ${siteName}`;
    const fullTitle = withBrand.length <= 65 ? withBrand : title;
    const canonical = `${SITE_URL}${input.pathname}`;
    const image = input.imageUrl?.trim() || `${SITE_URL}/og-yugaktsent.jpg`;

    const ownPath = normalizeSeoPath(input.pathname);
    entitySeoPath = ownPath;
    document.title = fullTitle;
    setMeta('description', description);
    setMeta('robots', 'index, follow');
    setMeta('og:title', fullTitle, true);
    setMeta('og:description', description, true);
    setMeta('og:url', canonical, true);
    setMeta('og:type', 'website', true);
    setMeta('og:image', image, true);
    setMeta('twitter:card', 'summary_large_image');
    setMeta('twitter:title', fullTitle);
    setMeta('twitter:description', description);
    setMeta('twitter:image', image);
    setCanonical(canonical);

    if (input.jsonLd) {
      let el = document.getElementById(ENTITY_JSON_LD_ID) as HTMLScriptElement | null;
      if (!el) {
        el = document.createElement('script');
        el.id = ENTITY_JSON_LD_ID;
        el.type = 'application/ld+json';
        document.head.appendChild(el);
      }
      el.textContent = JSON.stringify(input.jsonLd);
    }

    return () => {
      if (entitySeoPath === ownPath) entitySeoPath = null;
      document.getElementById(ENTITY_JSON_LD_ID)?.remove();
    };
  }, [input?.title, input?.description, input?.pathname, input?.imageUrl, input?.jsonLd, shortName]);
}

/**
 * «Не найдено» отвечает 200 (SPA, мягкий 404), поэтому прячем такую страницу от поисковиков мета-тегом.
 * Адрес помечается как занятый страницей: общий SeoRouteMeta (эффект родителя, срабатывает позже и при
 * догрузке настроек) иначе вернул бы «index, follow».
 */
export function useNoIndex(active: boolean) {
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const ownPath = normalizeSeoPath(window.location.pathname);
    entitySeoPath = ownPath;
    setMeta('robots', 'noindex, nofollow');
    return () => {
      if (entitySeoPath === ownPath) entitySeoPath = null;
    };
  }, [active]);
}
