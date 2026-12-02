/**
 * «Обновлено …» на карточке ЖК: когда данные ЖК последний раз менялись.
 * Берём самую позднюю из дат, что отдаёт /blocks/:slug: поля синхронизации (если появятся в API)
 * и updatedAt самого ЖК. Отдельного поля «последняя синхронизация» у ЖК сейчас нет.
 */

const SYNC_FIELDS = ['lastSyncedAt', 'syncedAt', 'lastImportedAt', 'updatedAt'] as const;

function toDate(v: unknown): Date | null {
  if (typeof v !== 'string' && !(v instanceof Date)) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function complexDataUpdatedAt(block: unknown): Date | null {
  if (!block || typeof block !== 'object') return null;
  const row = block as Record<string, unknown>;
  let latest: Date | null = null;
  for (const key of SYNC_FIELDS) {
    const d = toDate(row[key]);
    if (d && (!latest || d > latest)) latest = d;
  }
  return latest;
}

const TZ = 'Europe/Moscow';

/**
 * «2 декабря в 12:03» (московское время — одинаково при пререндере в Node и в браузере).
 * Прошлый год дописываем: «2 декабря 2025 в 12:03».
 */
export function formatUpdatedAtRu(date: Date, now: Date = new Date()): string {
  const year = (d: Date) => new Intl.DateTimeFormat('ru-RU', { timeZone: TZ, year: 'numeric' }).format(d);
  const sameYear = year(date) === year(now);
  const day = new Intl.DateTimeFormat('ru-RU', {
    timeZone: TZ,
    day: 'numeric',
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
    .format(date)
    .replace(/\s*г\.?$/, '');
  const time = new Intl.DateTimeFormat('ru-RU', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  return `${day} в ${time}`;
}
