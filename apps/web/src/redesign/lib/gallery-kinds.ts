/**
 * Что на фото ЖК: фасад, интерьер, ход строительства, планировка.
 * Метку ставит менеджер в админке (blocks.content.galleryKinds, ключ — адрес фото).
 * Фото без метки показываем после размеченных фасадов и интерьеров, но до стройки и планировок.
 */
export const GALLERY_KINDS = ['exterior', 'interior', 'construction', 'plan'] as const;
export type GalleryKind = (typeof GALLERY_KINDS)[number];

export const GALLERY_KIND_LABEL: Record<GalleryKind, string> = {
  exterior: 'Экстерьер',
  interior: 'Интерьер',
  construction: 'Ход строительства',
  plan: 'Планировки',
};

export type GalleryKinds = Record<string, GalleryKind>;

export function parseGalleryKinds(raw: unknown): GalleryKinds {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: GalleryKinds = {};
  for (const [url, kind] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof kind === 'string' && (GALLERY_KINDS as readonly string[]).includes(kind)) out[url] = kind as GalleryKind;
  }
  return out;
}

/** Адрес фото без домена: обложка приходит абсолютной, галерея — как сохранили */
function pathOf(url: string): string {
  try {
    return new URL(url, 'http://x').pathname;
  } catch {
    return url;
  }
}

export function kindOf(url: string, kinds: GalleryKinds): GalleryKind | null {
  if (kinds[url]) return kinds[url];
  const p = pathOf(url);
  for (const [k, v] of Object.entries(kinds)) if (pathOf(k) === p) return v;
  return null;
}

const RANK: Record<GalleryKind | 'none', number> = { exterior: 0, interior: 1, none: 2, construction: 3, plan: 4 };

/** Фасады первыми (первое фото — обложка героя), порядок внутри группы сохраняется */
export function sortByGalleryKind(images: string[], kinds: GalleryKinds): string[] {
  if (!Object.keys(kinds).length) return images;
  return images
    .map((u, i) => ({ u, i, r: RANK[kindOf(u, kinds) ?? 'none'] }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.u);
}

/** Вкладки для галереи: только виды, у которых есть фото, и только если видов больше одного */
export function galleryTabs(images: string[], kinds: GalleryKinds): { kind: GalleryKind; count: number }[] {
  const counts = new Map<GalleryKind, number>();
  for (const u of images) {
    const k = kindOf(u, kinds);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const tabs = GALLERY_KINDS.filter((k) => counts.has(k)).map((k) => ({ kind: k, count: counts.get(k)! }));
  return tabs.length > 1 ? tabs : [];
}
