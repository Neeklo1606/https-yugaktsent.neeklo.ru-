/**
 * Чистая математика ипотечного калькулятора: аннуитетный платёж, сумма кредита, переплата.
 * Расчёт ориентировочный — точные условия всегда подтверждает банк.
 */

export type MortgageInput = {
  /** Стоимость квартиры, ₽ */
  price: number;
  /** Первоначальный взнос, ₽ */
  downPayment: number;
  /** Срок, лет */
  years: number;
  /** Годовая ставка, % */
  ratePct: number;
};

export type MortgageResult = {
  loanAmount: number;
  monthlyPayment: number;
  totalPaid: number;
  overpayment: number;
};

const ZERO: MortgageResult = { loanAmount: 0, monthlyPayment: 0, totalPaid: 0, overpayment: 0 };

const finite = (n: number) => (Number.isFinite(n) ? n : 0);

/** Ежемесячный аннуитетный платёж: P · r(1+r)^n / ((1+r)^n − 1); при нулевой ставке — P / n. */
export function annuityPayment(loanAmount: number, ratePct: number, months: number): number {
  if (!(loanAmount > 0) || !(months > 0)) return 0;
  const r = finite(ratePct) / 100 / 12;
  if (r <= 0) return loanAmount / months;
  const k = Math.pow(1 + r, months);
  return (loanAmount * r * k) / (k - 1);
}

export function calcMortgage(input: MortgageInput): MortgageResult {
  const price = Math.max(0, finite(input.price));
  const down = Math.max(0, finite(input.downPayment));
  const loanAmount = Math.max(0, price - down);
  const months = Math.round(Math.max(0, finite(input.years)) * 12);
  if (loanAmount <= 0 || months <= 0) return { ...ZERO };
  const monthlyPayment = annuityPayment(loanAmount, input.ratePct, months);
  const totalPaid = monthlyPayment * months;
  return { loanAmount, monthlyPayment, totalPaid, overpayment: Math.max(0, totalPaid - loanAmount) };
}

/** Параметры калькулятора по умолчанию: взнос 20 %, срок 20 лет; ставка — первая программа. */
export const MORTGAGE_DEFAULT_DOWN_PCT = 20;
export const MORTGAGE_DEFAULT_YEARS = 20;

/**
 * Платёж в месяц при параметрах калькулятора по умолчанию — для строки «Ипотека от … ₽/мес»
 * на карточках ЖК. Ставка — первая программа (как выбирает калькулятор при открытии).
 * Нет цены или программы — null.
 */
export function defaultMonthlyPayment(price: number | null | undefined, programs: MortgageProgram[]): number | null {
  const p = Number(price);
  const rate = programs[0]?.rate;
  if (!Number.isFinite(p) || p <= 0 || rate == null) return null;
  const { monthlyPayment } = calcMortgage({
    price: Math.round(p),
    downPayment: Math.round((Math.round(p) * MORTGAGE_DEFAULT_DOWN_PCT) / 100),
    years: MORTGAGE_DEFAULT_YEARS,
    ratePct: rate,
  });
  return monthlyPayment > 0 ? monthlyPayment : null;
}

/** «12 345 678 ₽» — пробелы-разделители разрядов как в ru-RU (неразрывные). */
export function formatRub(amount: number): string {
  return `${Math.round(finite(amount)).toLocaleString('ru-RU')}\u00a0₽`;
}

export type MortgageProgram = { name: string; rate: number; note?: string };
export type MortgageBank = { name: string; rate: number };

/**
 * Семейная ипотека с 1 октября 2026 для регионов, кроме Москвы, Санкт-Петербурга и их областей
 * (ставка зависит от числа детей, льготный срок — не больше 15 лет). Первая программа задаёт
 * «Ипотеку от … ₽/мес» на карточках. IT-ипотеку не показываем: актуальных условий у нас нет.
 * Заданные в админке программы (`mortgage_programs_json`) заменяют этот список целиком.
 */
export const DEFAULT_MORTGAGE_PROGRAMS: MortgageProgram[] = [
  { name: 'Семейная, 1 ребёнок', rate: 10, note: 'кредит до 6 млн ₽, льготная ставка не дольше 15 лет' },
  { name: 'Семейная, 2 детей', rate: 8, note: 'кредит до 8 млн ₽, льготная ставка не дольше 15 лет' },
  { name: 'Семейная, 3 и больше детей', rate: 6, note: 'кредит до 10 млн ₽; с 4 детьми — 4 %, с 5 и больше — 2 %; льготная ставка не дольше 15 лет' },
  { name: 'Базовая', rate: 20, note: 'рыночная ставка, уточняйте' },
];

/** Откуда ставки семейной ипотеки по умолчанию — мелкой строкой в калькуляторе */
export const DEFAULT_MORTGAGE_RATES_SOURCE = {
  label: 'Ставки семейной ипотеки с 1 октября 2026 года, по данным РИА Новости',
  url: 'https://ria.ru/posobiya-i-lgoty/semejnaya-ipoteka/',
};

function parseRateList(raw: string | undefined): { name: string; rate: number; note?: string }[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    const out: { name: string; rate: number; note?: string }[] = [];
    for (const row of data) {
      if (!row || typeof row !== 'object') continue;
      const { name, rate, note } = row as Record<string, unknown>;
      const rateNum = typeof rate === 'string' ? Number(rate.replace(',', '.')) : rate;
      if (typeof name !== 'string' || !name.trim()) continue;
      if (typeof rateNum !== 'number' || !Number.isFinite(rateNum) || rateNum < 0 || rateNum > 100) continue;
      out.push({ name: name.trim(), rate: rateNum, ...(typeof note === 'string' && note.trim() ? { note: note.trim() } : {}) });
    }
    return out;
  } catch {
    return [];
  }
}

/** Программы из настройки `mortgage_programs_json`; пусто или битый JSON — программы по умолчанию. */
export function parseMortgagePrograms(raw: string | undefined): MortgageProgram[] {
  const list = parseRateList(raw);
  return list.length > 0 ? list : DEFAULT_MORTGAGE_PROGRAMS;
}

/** Банки из `mortgage_banks_json`; пусто — пустой список (ставки банков не выдумываем). */
export function parseMortgageBanks(raw: string | undefined): MortgageBank[] {
  return parseRateList(raw).map(({ name, rate }) => ({ name, rate }));
}

/** Ставка для показа: «5,9 %» */
export function formatRate(rate: number): string {
  return `${rate.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}\u00a0%`;
}

/**
 * Ориентир по доходу: банки обычно одобряют, если платёж по кредиту — не больше половины
 * дохода семьи (показатель долговой нагрузки). Это подсказка, а не условие конкретного банка.
 */
export const MORTGAGE_PAYMENT_TO_INCOME = 0.5;

/** Доход семьи в месяц, при котором платёж укладывается в половину дохода; 0 — кредит не нужен. */
export function requiredMonthlyIncome(monthlyPayment: number): number {
  const p = finite(monthlyPayment);
  if (!(p > 0)) return 0;
  return Math.ceil(p / MORTGAGE_PAYMENT_TO_INCOME / 1000) * 1000;
}

export type MortgageProgramKind = 'family' | 'it' | 'standard' | 'other';

/** Вид программы по названию из настроек: «Семейная…», «IT…», «Базовая/Стандартная/Рыночная» */
export function mortgageProgramKind(name: string): MortgageProgramKind {
  if (/семейн/i.test(name)) return 'family';
  if (/(^|[^a-zа-я])(it|айти)([^a-zа-я]|$)/i.test(name)) return 'it';
  if (/базов|стандарт|рыночн/i.test(name)) return 'standard';
  return 'other';
}

/** Программы по видам в порядке показа; пустые виды не возвращаются (кроме IT — см. калькулятор). */
export function groupMortgagePrograms(programs: MortgageProgram[]): Record<MortgageProgramKind, MortgageProgram[]> {
  const out: Record<MortgageProgramKind, MortgageProgram[]> = { family: [], it: [], standard: [], other: [] };
  for (const p of programs) out[mortgageProgramKind(p.name)].push(p);
  return out;
}
