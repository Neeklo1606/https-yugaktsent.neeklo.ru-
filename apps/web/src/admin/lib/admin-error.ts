import { ApiError } from '@/lib/api';

/**
 * Понятный текст ошибки для админки. Сервер отвечает JSON вида
 * {"statusCode":400,"message":["url must be a URL address"]} — показываем
 * русское сообщение сервера, если оно есть, иначе объяснение по коду ответа.
 */
export function adminErrorText(e: unknown, fallback = 'Не удалось сохранить'): string {
  if (e instanceof ApiError) {
    const own = serverMessage(e.message);
    if (own && /[а-яё]/i.test(own)) return own;
    return byStatus(e.status) ?? (own ? `${fallback}: ${own}` : fallback);
  }
  if (e instanceof TypeError) return 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.';
  if (e instanceof Error && e.message) {
    if (/^\d{3}$/.test(e.message)) return byStatus(Number(e.message)) ?? fallback;
    return /[а-яё]/i.test(e.message) ? e.message : fallback;
  }
  return fallback;
}

function serverMessage(raw: string): string {
  const text = (raw ?? '').trim();
  if (!text) return '';
  try {
    const data = JSON.parse(text) as { message?: unknown; error?: unknown };
    const m = data?.message ?? data?.error;
    if (Array.isArray(m)) return m.filter((x) => typeof x === 'string').join('; ');
    return typeof m === 'string' ? m : '';
  } catch {
    // HTML-страница nginx и т.п. — не показываем
    return text.startsWith('<') ? '' : text.slice(0, 300);
  }
}

function byStatus(status: number): string | null {
  if (status === 401) return 'Сессия закончилась. Войдите в админку заново.';
  if (status === 403) return 'Не хватает прав для этого действия. Обратитесь к администратору сайта.';
  if (status === 404) return 'Запись не найдена — возможно, её уже удалили. Обновите страницу.';
  if (status === 409) return 'Такая запись уже есть (совпадает адрес страницы). Поменяйте адрес и сохраните снова.';
  if (status === 413) return 'Файл слишком большой. Уменьшите фото до 15 МБ.';
  if (status === 400 || status === 422) return 'Проверьте заполнение полей: сервер не принял данные.';
  if (status >= 500) return 'Ошибка на сервере. Попробуйте ещё раз через минуту; если не помогло — напишите разработчику.';
  return null;
}
