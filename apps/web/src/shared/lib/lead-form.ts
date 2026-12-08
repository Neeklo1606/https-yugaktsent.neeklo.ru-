/**
 * Поля формы заявки: маска телефона, номер для API и проверка перед отправкой.
 * Используется в LeadForm (все формы заявки на сайте).
 */

/** «+7 (900) 123-45-67» из любого ввода: 8 в начале меняем на 7, лишние цифры отрезаем */
export function formatPhoneMask(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  let core = digits;
  if (core.startsWith('8')) core = `7${core.slice(1)}`;
  if (!core.startsWith('7')) core = `7${core}`;
  core = core.slice(0, 11);

  const p1 = core.slice(1, 4);
  const p2 = core.slice(4, 7);
  const p3 = core.slice(7, 9);
  const p4 = core.slice(9, 11);

  let out = '+7';
  if (p1) out += ` (${p1}`;
  if (p1.length === 3) out += ')';
  if (p2) out += ` ${p2}`;
  if (p3) out += `-${p3}`;
  if (p4) out += `-${p4}`;
  return out;
}

/** «+79001234567» для POST /requests; неполный номер — как ввели */
export function normalizePhoneForApi(masked: string): string {
  const digits = masked.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('7')) return `+${digits}`;
  return masked.trim();
}

export type LeadFieldErrors = { name?: string; phone?: string };

export const LEAD_NAME_ERROR = 'Укажите имя';
export const LEAD_PHONE_ERROR = 'Введите номер полностью: 10 цифр после +7';

/** Ошибки по полям; пустой объект — можно отправлять */
export function validateLeadFields(name: string, phone: string): LeadFieldErrors {
  const errors: LeadFieldErrors = {};
  if (!name.trim()) errors.name = LEAD_NAME_ERROR;
  if (normalizePhoneForApi(phone).replace(/\D/g, '').length < 11) errors.phone = LEAD_PHONE_ERROR;
  return errors;
}
