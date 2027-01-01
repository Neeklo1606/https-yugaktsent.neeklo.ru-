import { describe, expect, it } from 'vitest';
import { formatPhoneMask, normalizePhoneForApi, validateLeadFields } from './lead-form';

describe('lead-form', () => {
  it('маска телефона: 8 → +7, лишние цифры отрезаются', () => {
    expect(formatPhoneMask('89001234567')).toBe('+7 (900) 123-45-67');
    expect(formatPhoneMask('9001234567999')).toBe('+7 (900) 123-45-67');
    expect(formatPhoneMask('')).toBe('+7');
  });

  it('номер для API', () => {
    expect(normalizePhoneForApi('+7 (900) 123-45-67')).toBe('+79001234567');
  });

  it('проверка полей', () => {
    expect(validateLeadFields('Иван', '+7 (900) 123-45-67')).toEqual({});
    expect(validateLeadFields('Иван', '+7 (999) 999-99-99').phone).toMatch(/не существует/);
    expect(validateLeadFields('Иван', '+7 (123) 456-78-90').phone).toMatch(/не существует/);
    expect(validateLeadFields('Иван', '+7 (918) 111-11-11')).toEqual({});
    const e = validateLeadFields('  ', '+7 (900) 12');
    expect(e.name).toBeTruthy();
    expect(e.phone).toBeTruthy();
  });
});
