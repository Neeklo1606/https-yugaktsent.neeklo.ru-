/** Тексты для главной админки «Что сделать сегодня» — чистые функции, проверяются тестами. */

/** Ошибка синхронизации фида → понятная заказчику фраза и что сделать. */
export function humanFeedError(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (/timeout|timed out|ETIMEDOUT|AbortError/i.test(s)) return 'Сайт застройщика долго не отвечает — попробуем снова при следующей синхронизации.';
  if (/HTTP 404|status 404|not found/i.test(s)) return 'Ссылка на фид больше не работает (404). Попросите у застройщика новую ссылку.';
  if (/HTTP 40[13]|status 40[13]|forbidden|unauthori/i.test(s)) return 'Застройщик закрыл доступ к фиду. Попросите открыть доступ или выдать новую ссылку.';
  if (/HTTP 5\d\d|status 5\d\d/i.test(s)) return 'Сервер застройщика временно недоступен — обычно проходит само.';
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(s)) return 'Адрес фида не найден — проверьте ссылку.';
  if (/ECONNREFUSED|ECONNRESET|socket hang up|fetch failed/i.test(s)) return 'Не удалось подключиться к серверу фида — повторим позже.';
  if (/xml|parse|unexpected|invalid|malformed/i.test(s)) return 'Файл фида повреждён или в непривычном формате — проверьте ссылку у застройщика.';
  if (/пуст|empty|0 offers|no offers/i.test(s)) return 'В фиде нет объектов — возможно, застройщик снял всё с продажи.';
  return s.length > 160 ? `${s.slice(0, 160)}…` : s;
}

export type FeedHealth = 'ok' | 'pending' | 'error' | 'empty' | 'stale' | 'off';

/** Состояние фида для плашки: «давно не обновлялся» — больше 2 суток без синхронизации. */
export function feedHealth(
  f: { isEnabled: boolean; lastSyncedAt: Date | null; lastSyncStatus: string | null; updatedAt: Date },
  now = new Date(),
): FeedHealth {
  if (!f.isEnabled) return 'off';
  if (!f.lastSyncedAt || f.updatedAt.getTime() - f.lastSyncedAt.getTime() > 5000) return 'pending';
  if (f.lastSyncStatus === 'error') return 'error';
  if (f.lastSyncStatus === 'empty') return 'empty';
  if (now.getTime() - f.lastSyncedAt.getTime() > 48 * 3600 * 1000) return 'stale';
  return 'ok';
}
