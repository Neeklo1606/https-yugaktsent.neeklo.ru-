/**
 * Проверка ипотечных настроек перед записью: пусто или JSON-массив
 * { name: строка, rate: число 0–100, note?: строка }. Битый JSON калькулятор
 * молча заменил бы программами по умолчанию — лучше сразу сказать редактору.
 */
export const MORTGAGE_SETTING_KEYS = new Set(['mortgage_programs_json', 'mortgage_banks_json']);

export function mortgageSettingError(key: string, value: string): string | null {
  if (!MORTGAGE_SETTING_KEYS.has(key)) return null;
  const raw = (value ?? '').trim();
  if (!raw) return null;
  const what = key === 'mortgage_banks_json' ? 'Банки' : 'Ипотечные программы';
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return `${what}: данные повреждены, сохраните список заново из админки`;
  }
  if (!Array.isArray(data)) return `${what}: ожидается список`;
  if (data.length > 30) return `${what}: не больше 30 строк`;
  for (const [i, row] of data.entries()) {
    const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
    if (typeof r.name !== 'string' || !r.name.trim()) return `${what}, строка ${i + 1}: укажите название`;
    if (r.name.length > 120) return `${what}, строка ${i + 1}: название длиннее 120 символов`;
    if (typeof r.rate !== 'number' || !Number.isFinite(r.rate) || r.rate < 0 || r.rate > 100) {
      return `${what}, «${r.name}»: ставка — число от 0 до 100`;
    }
    if (r.note !== undefined && (typeof r.note !== 'string' || r.note.length > 200)) {
      return `${what}, «${r.name}»: примечание — текст до 200 символов`;
    }
  }
  return null;
}
