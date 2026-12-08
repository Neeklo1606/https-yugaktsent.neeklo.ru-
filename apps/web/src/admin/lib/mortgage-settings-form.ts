/**
 * Таблица «Ипотека» в настройках сайта ⇄ JSON в site_settings
 * (`mortgage_programs_json`, `mortgage_banks_json`). Формат тот же, что разбирает
 * калькулятор: [{ "name": "Семейная", "rate": 6, "note": "для семей с детьми" }].
 * Пустой список сохраняется пустой строкой — тогда калькулятор берёт программы по умолчанию.
 */

export const MORTGAGE_PROGRAMS_KEY = 'mortgage_programs_json';
export const MORTGAGE_BANKS_KEY = 'mortgage_banks_json';

export type RateRow = { name: string; rate: string; note: string };

export function parseRateRows(raw: string | undefined | null): RateRow[] {
  const text = (raw ?? '').trim();
  if (!text) return [];
  try {
    const data: unknown = JSON.parse(text);
    if (!Array.isArray(data)) return [];
    return data
      .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
      .map((r) => ({
        name: typeof r.name === 'string' ? r.name : '',
        rate: typeof r.rate === 'number' || typeof r.rate === 'string' ? String(r.rate).replace('.', ',') : '',
        note: typeof r.note === 'string' ? r.note : '',
      }));
  } catch {
    return [];
  }
}

/** Строки таблицы → JSON для сохранения. Полностью пустые строки пропускаются. */
export function serializeRateRows(rows: RateRow[], opts: { withNote: boolean }): { value: string; error: string | null } {
  const out: { name: string; rate: number; note?: string }[] = [];
  for (const [i, r] of rows.entries()) {
    const name = r.name.trim();
    const rateText = r.rate.trim().replace(',', '.').replace('%', '').trim();
    const note = r.note.trim();
    if (!name && !rateText && !note) continue;
    if (!name) return { value: '', error: `Строка ${i + 1}: укажите название` };
    const rate = Number(rateText);
    if (!rateText || !Number.isFinite(rate) || rate < 0 || rate > 100) {
      return { value: '', error: `«${name}»: ставка — число от 0 до 100, например 6 или 5,9` };
    }
    out.push({ name, rate, ...(opts.withNote && note ? { note } : {}) });
  }
  return { value: out.length ? JSON.stringify(out) : '', error: null };
}

/** JSON-поле настроек (баннеры, FAQ) — проверка перед сохранением */
export function jsonSettingError(label: string, value: string): string | null {
  const t = (value ?? '').trim();
  if (!t) return null;
  try {
    JSON.parse(t);
    return null;
  } catch {
    return `«${label}»: текст не в формате JSON — сайт его не прочитает. Верните прежнее значение или обратитесь к разработчику.`;
  }
}
