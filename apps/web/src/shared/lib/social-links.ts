/**
 * Каналы компании (группа «Соцсети» в настройках сайта).
 *
 * Адреса заполняет заказчик в админке. Пока настройки не загрузились (первый кадр,
 * SSR-оболочка без данных, сбой API) или строки в базе ещё нет — показываем адреса
 * заказчика по умолчанию, чтобы иконки MAX/Telegram/YouTube не пропадали из шапки.
 * Если строка в базе есть, но пустая — канал скрыт: так заказчик может убрать канал.
 *
 * Instagram не добавляем нигде (ст. 20.3 КоАП РФ).
 */

export type SocialKey = 'max_url' | 'telegram_url' | 'youtube_url' | 'vk_url' | 'dzen_url' | 'rutube_url';

/** Ссылки заказчика (09.12); те же значения стоят на проде в site_settings */
export const DEFAULT_SOCIAL_URLS: Record<SocialKey, string> = {
  max_url: 'https://max.ru/u/f9LHodD0cOL5A61v_GflEAoYdBq8VlYV5jqA0Rb4e4URuI0MSGkB5xcryEo',
  telegram_url: 'https://t.me/ug_akcent',
  youtube_url: 'https://youtube.com/@ug.akcent',
  vk_url: 'https://vk.ru/ug_novostroyki',
  dzen_url: 'https://dzen.ru/ug_akcent',
  rutube_url: '',
};

/** Адрес канала: из настроек, а если настройка не пришла — адрес по умолчанию. Пусто → undefined. */
export function socialUrl(map: Map<string, string> | undefined, key: SocialKey): string | undefined {
  const raw = map?.has(key) ? map.get(key) : DEFAULT_SOCIAL_URLS[key];
  const t = raw?.trim() ?? '';
  return /^https?:\/\//i.test(t) ? t : undefined;
}
