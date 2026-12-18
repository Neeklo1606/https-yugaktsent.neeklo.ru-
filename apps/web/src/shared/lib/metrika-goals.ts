import { readAnalyticsConsent } from '@/shared/lib/analytics-consent';

/**
 * Цели Яндекс Метрики. Отправляются только когда счётчик уже загружен — а грузится он только после
 * согласия на аналитические cookie (152-ФЗ, AnalyticsLoader). Без согласия вызов ничего не делает.
 *
 * Идентификаторы целей (создать в Метрике: «Цели» → «JavaScript-событие»):
 * - lead_submit — отправлена заявка (любая форма сайта);
 * - phone_click — нажатие на номер телефона;
 * - messenger_click — переход в Telegram, MAX, WhatsApp, ВКонтакте.
 */
export type MetrikaGoal = 'lead_submit' | 'phone_click' | 'messenger_click';

let counterId: number | null = null;

/** Ставит AnalyticsLoader, когда счётчик инициализирован */
export function setMetrikaCounter(id: number | null): void {
  counterId = id;
}

export function reachGoal(goal: MetrikaGoal, params?: Record<string, unknown>): boolean {
  if (typeof window === 'undefined' || counterId == null) return false;
  if (readAnalyticsConsent() !== 'yes') return false;
  const ym = (window as Window & { ym?: (id: number, method: string, ...args: unknown[]) => void }).ym;
  if (typeof ym !== 'function') return false;
  try {
    ym(counterId, 'reachGoal', goal, params);
    return true;
  } catch {
    return false;
  }
}

const MESSENGER_RE = /^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me|max\.ru|wa\.me|api\.whatsapp\.com|vk\.com|vk\.ru)\//i;

/** Цель по ссылке, на которую нажали: tel: → звонок, мессенджеры → messenger_click */
export function goalForHref(href: string | null | undefined): MetrikaGoal | null {
  const h = String(href || '').trim();
  if (/^tel:/i.test(h)) return 'phone_click';
  if (MESSENGER_RE.test(h)) return 'messenger_click';
  return null;
}
