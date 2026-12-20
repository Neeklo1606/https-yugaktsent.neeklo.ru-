/**
 * Правила фонового повтора недошедших заявок. Чистые функции — под юнит-тестами.
 * Сама заявка уже в базе и видна в «Заявках»: повторяется только копия в CRM или мессенджер.
 */
export const RETRY_TICK_MS = 60_000;
/** Вместе с первой отправкой */
export const MAX_ATTEMPTS = 7;
/** Старше — не трогаем: после долгого простоя в CRM не должны посыпаться давно обработанные заявки */
export const RETRY_WINDOW_MS = 48 * 3600_000;

/** Пауза после N-й попытки, минут: в сумме около суток */
const DELAYS_MIN = [1, 5, 30, 120, 360, 720];
/** Сколько ждём строку «pending»: дольше любой отправки с повторами внутри канала */
const PENDING_STALE_MS = 5 * 60_000;

/** CRM, где повтор после обрыва ответа может создать вторую заявку */
const CREATES_DUPLICATES = new Set(['topnlab', 'bitrix24', 'amocrm']);

export interface DeliveryRow {
  channel: string;
  status: string;
  error: string | null;
  attempts: number;
  isTest: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Таймаут или обрыв ответа неоднозначны: заявка могла дойти. Такую не дублируем, её видно в журнале с кнопкой «Повторить».
 * Понятный отказ (код ответа, нет связи) и прерванная перезапуском отправка повторяются сами.
 */
export function isAutoRetryable(d: Pick<DeliveryRow, 'channel' | 'error'>): boolean {
  return !(CREATES_DUPLICATES.has(d.channel) && /timeout|неожиданный ответ|ECONNRESET|UND_ERR_SOCKET/i.test(d.error ?? ''));
}

export function retryDueAt(d: Pick<DeliveryRow, 'status' | 'attempts' | 'updatedAt'>): Date {
  const wait = d.status === 'pending' ? PENDING_STALE_MS : DELAYS_MIN[Math.min(d.attempts, DELAYS_MIN.length) - 1] * 60_000;
  return new Date(d.updatedAt.getTime() + wait);
}

/** Для журнала в админке: когда сайт повторит сам; null — не будет */
export function nextAutoRetryAt(d: DeliveryRow): Date | null {
  if (d.status !== 'failed' || d.isTest || d.attempts >= MAX_ATTEMPTS || !isAutoRetryable(d)) return null;
  const at = retryDueAt(d);
  return at.getTime() - d.createdAt.getTime() > RETRY_WINDOW_MS ? null : at;
}
