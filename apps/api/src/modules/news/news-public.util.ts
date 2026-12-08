/**
 * Что из новости видно посетителю сайта. Служебные поля конвейера (исходный текст,
 * рерайт, нейросеть и её стоимость, ошибки, Telegram-идентификаторы, статус, удаление)
 * в публичный API не попадают — их видит только админка.
 */
export const PUBLIC_NEWS_FIELDS = [
  'id',
  'slug',
  'regionId',
  'title',
  'body',
  'imageUrl',
  'source',
  'sourceUrl',
  'publishedAt',
  'createdAt',
  'updatedAt',
  'tags',
  'seoTitle',
  'seoDescription',
  'mediaFiles',
] as const;

export type PublicNewsField = (typeof PUBLIC_NEWS_FIELDS)[number];

export function toPublicNews<T extends Record<string, unknown>>(row: T): Partial<Pick<T, Extract<PublicNewsField, keyof T>>> {
  const out: Record<string, unknown> = {};
  for (const key of PUBLIC_NEWS_FIELDS) {
    if (key in row) out[key] = row[key];
  }
  if (Array.isArray(out.mediaFiles)) {
    out.mediaFiles = (out.mediaFiles as Array<{ id: unknown; url: unknown }>).map(({ id, url }) => ({ id, url }));
  }
  return out as Partial<Pick<T, Extract<PublicNewsField, keyof T>>>;
}
