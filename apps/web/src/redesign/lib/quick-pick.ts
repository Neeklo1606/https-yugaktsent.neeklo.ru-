/**
 * Быстрый подбор на телефоне: город → комнаты → бюджет.
 * Бюджет — готовые диапазоны чипами (как у агрегаторов), точная цена остаётся в «Параметрах».
 * Значения — те же priceMin/priceMax, что понимает каталог (catalogFiltersIntoSearchParams).
 */

export type BudgetPreset = {
  id: string;
  label: string;
  /** Полная подпись для экранного диктора */
  aria: string;
  min?: number;
  max?: number;
};

const MLN = 1_000_000;

export const BUDGET_PRESETS: readonly BudgetPreset[] = [
  { id: 'to-5', label: 'до 5 млн', aria: 'До 5 миллионов рублей', max: 5 * MLN },
  { id: '5-8', label: '5–8 млн', aria: 'От 5 до 8 миллионов рублей', min: 5 * MLN, max: 8 * MLN },
  { id: '8-12', label: '8–12 млн', aria: 'От 8 до 12 миллионов рублей', min: 8 * MLN, max: 12 * MLN },
  { id: 'from-12', label: 'от 12 млн', aria: 'От 12 миллионов рублей', min: 12 * MLN },
];

export type PriceRange = { priceMin?: number; priceMax?: number };

/** Какой из готовых диапазонов сейчас выбран; цена введена вручную и ни с чем не совпадает — null */
export function activeBudgetPreset({ priceMin, priceMax }: PriceRange): string | null {
  if (priceMin == null && priceMax == null) return null;
  const hit = BUDGET_PRESETS.find((p) => p.min === priceMin && p.max === priceMax);
  return hit?.id ?? null;
}

/** Нажатие на чип бюджета: выбрать диапазон, повторное нажатие — снять */
export function toggleBudgetPreset(current: PriceRange, id: string): PriceRange {
  const preset = BUDGET_PRESETS.find((p) => p.id === id);
  if (!preset) return current;
  if (activeBudgetPreset(current) === id) return { priceMin: undefined, priceMax: undefined };
  return { priceMin: preset.min, priceMax: preset.max };
}

/** Подпись бюджета, введённого вручную в «Параметрах», для чипа «Своя цена» */
export function customBudgetLabel({ priceMin, priceMax }: PriceRange): string | null {
  if (priceMin == null && priceMax == null) return null;
  if (activeBudgetPreset({ priceMin, priceMax })) return null;
  const num = (v: number) => (v / MLN).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
  const mln = (v: number) => `${num(v)} млн`;
  if (priceMin != null && priceMax != null) return `${num(priceMin)}–${mln(priceMax)}`;
  if (priceMax != null) return `до ${mln(priceMax)}`;
  return `от ${mln(priceMin as number)}`;
}
