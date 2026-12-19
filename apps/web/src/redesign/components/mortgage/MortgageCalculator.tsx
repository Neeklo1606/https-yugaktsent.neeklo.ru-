import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { BadgeCheck, Baby, Briefcase, Cpu, Landmark } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { settingOptional, useSiteSettings } from '@/redesign/hooks/useSiteSettings';
import { typo } from '@/shared/lib/typography';
import { formatSliderPrice } from '@/redesign/lib/display-price';
import {
  calcMortgage,
  DEFAULT_MORTGAGE_PROGRAMS,
  DEFAULT_MORTGAGE_RATES_SOURCE,
  formatRate,
  groupMortgagePrograms,
  MORTGAGE_DEFAULT_DOWN_PCT,
  MORTGAGE_DEFAULT_YEARS,
  formatRub,
  parseMortgageBanks,
  parseMortgagePrograms,
  requiredMonthlyIncome,
  type MortgageProgram,
  type MortgageProgramKind,
} from '@/redesign/components/mortgage/mortgage-math';

type Props = {
  /** Цена квартиры, ₽ — например со страницы объекта. Без неё — типовая цена новостройки. */
  price?: number;
  /** Узкая версия для боковых колонок: всё в одну колонку, без списка банков. */
  compact?: boolean;
  /** null — без своего заголовка: когда над калькулятором уже есть заголовок раздела */
  title?: string | null;
  /**
   * Кнопка «Подобрать ипотеку»; без обработчика кнопку не рисуем.
   * Аргумент — параметры расчёта одной строкой, для комментария к заявке.
   */
  onLead?: (summary: string) => void;
  className?: string;
};

const DEFAULT_PRICE = 6_000_000;
const MAX_PRICE = 500_000_000;
const MAX_DOWN_PCT = 90;
const DEFAULT_DOWN_PCT = MORTGAGE_DEFAULT_DOWN_PCT;
const DEFAULT_YEARS = MORTGAGE_DEFAULT_YEARS;

/** Подпись прямо у платежа: коротко и на виду */
export const MORTGAGE_ESTIMATE_LABEL = 'Ориентировочный расчёт, не оферта';

/** Льготная ставка семейной ипотеки действует не дольше 15 лет */
const FAMILY_MAX_YEARS = 15;

/**
 * Границы ползунка цены: от 1 млн до двух цен объекта (не меньше 30 млн), шаг 100 тыс.
 * Цена объекта всегда внутри диапазона.
 */
export function priceSliderRange(price: number): { min: number; max: number; step: number } {
  const step = 100_000;
  const base = Number.isFinite(price) && price > 0 ? price : DEFAULT_PRICE;
  const max = Math.min(MAX_PRICE, Math.max(30_000_000, Math.ceil((base * 2) / step) * step));
  return { min: 1_000_000, max, step };
}

/** Доли «взнос / кредит / переплата» для полосы под платежом, в процентах от всех выплат */
export function paymentShares(down: number, loan: number, overpayment: number): { down: number; loan: number; over: number } {
  const total = Math.max(0, down) + Math.max(0, loan) + Math.max(0, overpayment);
  if (total <= 0) return { down: 0, loan: 0, over: 0 };
  const pct = (n: number) => Math.round((Math.max(0, n) / total) * 1000) / 10;
  return { down: pct(down), loan: pct(loan), over: pct(overpayment) };
}

/** Ползунок с заполненной частью дорожки: тонкая линия и кольцо-ручка, без системного вида */
const rangeClass =
  'h-11 w-full cursor-pointer appearance-none bg-transparent focus-visible:outline-none touch-pan-y ' +
  '[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[image:var(--fill)] ' +
  '[&::-webkit-slider-thumb]:-mt-[9px] [&::-webkit-slider-thumb]:h-6 [&::-webkit-slider-thumb]:w-6 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-primary [&::-webkit-slider-thumb]:bg-background [&::-webkit-slider-thumb]:shadow-[0_2px_8px_rgb(0_0_0/0.12)] [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:duration-150 hover:[&::-webkit-slider-thumb]:scale-110 active:[&::-webkit-slider-thumb]:scale-110 focus-visible:[&::-webkit-slider-thumb]:ring-4 focus-visible:[&::-webkit-slider-thumb]:ring-focus/30 ' +
  '[&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-[image:var(--fill)] ' +
  '[&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-primary [&::-moz-range-thumb]:bg-background';

const fillStyle = (value: number, min: number, max: number) => {
  const pct = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
  return {
    ['--fill' as string]: `linear-gradient(to right, hsl(var(--primary)) ${pct}%, hsl(var(--border)) ${pct}%)`,
  } as CSSProperties;
};

export const MORTGAGE_DISCLAIMER =
  'Расчёт предварительный, не является офертой. Точную ставку, сумму и решение по кредиту определяет банк.';

const digitsOnly = (s: string) => Number(s.replace(/\D/g, '').slice(0, 12) || '0');
const groupDigits = (n: number) => (n > 0 ? Math.round(n).toLocaleString('ru-RU') : '');

function yearsWord(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'год';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'года';
  return 'лет';
}

const inputClass =
  'h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base font-semibold tabular-nums text-foreground outline-none transition-colors focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-focus/40';

/** Чипы без перехода цвета: при переключении иначе «мигают» обе (no-jank, п. 14) */
const chipClass = (active: boolean) =>
  cn(
    'press inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium',
    active
      ? 'border-primary bg-primary text-primary-foreground'
      : 'border-border bg-card text-foreground hover:border-primary/50',
  );

/** Виды программ: понятное название и кому подходит. Ставки — только из настроек/кода. */
const KIND_META: Record<Exclude<MortgageProgramKind, 'other'>, { title: string; icon: typeof Baby; who: string }> = {
  family: {
    title: 'Семейная',
    icon: Baby,
    who: 'Господдержка для семей с ребёнком до 6 лет или с детьми-инвалидами. Ставка зависит от числа детей.',
  },
  it: {
    title: 'IT-ипотека',
    icon: Cpu,
    who: 'Для сотрудников аккредитованных IT-компаний. Условия программы меняются — актуальную ставку подтвердит банк.',
  },
  standard: {
    title: 'Стандартная',
    icon: Landmark,
    who: 'Обычная ипотека банка: без требований к семье и профессии, ставка рыночная.',
  },
};

function Field({ label, htmlFor, aside, children }: { label: string; htmlFor: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="text-sm font-medium text-muted-foreground">
          {label}
        </label>
        {aside}
      </div>
      {children}
    </div>
  );
}

/**
 * Число, которое плавно «докручивается» до нового значения. Пишем прямо в текстовый узел
 * (без setState на каждый кадр); ширина не прыгает — цифры моноширинные (tabular-nums).
 * Первый текст рисует React — на сервере и без JS видно итоговое значение.
 */
function TweenNumber({ value, format, className }: { value: number; format: (n: number) => string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [initial] = useState(() => format(value));
  const shown = useRef(value);
  const formatRef = useRef(format);
  formatRef.current = format;

  useEffect(() => {
    const node = ref.current?.firstChild;
    if (!node) return;
    const from = shown.current;
    const to = value;
    if (from === to) {
      node.nodeValue = formatRef.current(to);
      return;
    }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      shown.current = to;
      node.nodeValue = formatRef.current(to);
      return;
    }
    const t0 = performance.now();
    const dur = 320;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      const eased = 1 - Math.pow(1 - k, 3);
      const cur = from + (to - from) * eased;
      shown.current = cur;
      node.nodeValue = formatRef.current(cur);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return (
    <span ref={ref} className={cn('tabular-nums', className)}>
      {initial}
    </span>
  );
}

/**
 * Ипотечный калькулятор: стоимость, взнос, срок ползунками; вид программы карточкой с понятным
 * пояснением; итог крупно — платёж, переплата и ориентир по доходу. Программы и банки — из
 * настроек сайта (`mortgage_programs_json`, `mortgage_banks_json`), иначе из кода. Ставки не
 * выдумываем: у IT-ипотеки без ставки в настройках ставка остаётся той, что введена вручную.
 */
const MortgageCalculator = ({ price, compact = false, title = 'Ипотечный калькулятор', onLead, className }: Props) => {
  const uid = useId();
  const { data: settings } = useSiteSettings();
  const programs = useMemo(() => parseMortgagePrograms(settingOptional(settings, 'mortgage_programs_json')), [settings]);
  const banks = useMemo(() => parseMortgageBanks(settingOptional(settings, 'mortgage_banks_json')), [settings]);
  const groups = useMemo(() => groupMortgagePrograms(programs), [programs]);

  const [priceRub, setPriceRub] = useState(() => (price && price > 0 ? Math.round(price) : DEFAULT_PRICE));
  const [downPct, setDownPct] = useState(DEFAULT_DOWN_PCT);
  const [years, setYears] = useState(DEFAULT_YEARS);
  /** Ставка строкой: пользователь может набирать «5,» — число разбираем отдельно */
  const [rateText, setRateText] = useState(() => String(programs[0]?.rate ?? 6).replace('.', ','));
  /** Какая программа или банк выбраны чипом; ручная правка ставки снимает выбор */
  const [picked, setPicked] = useState<string | null>(() => (programs[0] ? `p:${programs[0].name}` : null));
  /** Выбранный вид программы (вкладка) */
  const [kind, setKind] = useState<MortgageProgramKind>(() => (programs[0] ? kindOf(programs[0], groups) : 'family'));

  // Цена объекта пришла позже (данные догрузились) — подставляем её
  useEffect(() => {
    if (price && price > 0) setPriceRub(Math.round(price));
  }, [price]);

  // Программы из настроек пришли после первого рендера — берём первую, пока ставку не трогали
  const rateTouched = useRef(false);
  const firstProgram = programs[0];
  useEffect(() => {
    if (rateTouched.current || !firstProgram) return;
    setPicked(`p:${firstProgram.name}`);
    setKind(kindOf(firstProgram, groups));
    setRateText(String(firstProgram.rate).replace('.', ','));
  }, [firstProgram, groups]);

  const rate = useMemo(() => {
    const n = Number(rateText.replace(',', '.'));
    return Number.isFinite(n) ? Math.min(Math.max(n, 0), 100) : 0;
  }, [rateText]);

  const downRub = Math.round((priceRub * downPct) / 100);
  const result = calcMortgage({ price: priceRub, downPayment: downRub, years, ratePct: rate });
  const income = requiredMonthlyIncome(result.monthlyPayment);
  const priceRange = useMemo(() => priceSliderRange(price && price > 0 ? price : DEFAULT_PRICE), [price]);
  const shares = paymentShares(downRub, result.loanAmount, result.overpayment);
  const usesDefaultPrograms = programs === DEFAULT_MORTGAGE_PROGRAMS;

  const pickedLabel = picked ? picked.slice(2) : null;
  const familyTermNote =
    kind === 'family' && years > FAMILY_MAX_YEARS
      ? `Льготная ставка — не дольше ${FAMILY_MAX_YEARS} лет, дальше условия банка`
      : null;
  const leadSummary = [
    `Калькулятор: цена ${formatRub(priceRub)}`,
    `взнос ${Math.round(downPct)} % (${formatRub(downRub)})`,
    `срок ${years} ${yearsWord(years)}`,
    `ставка ${formatRate(rate)}${pickedLabel ? ` (${pickedLabel})` : kind === 'it' ? ' (IT-ипотека)' : ''}`,
    result.loanAmount > 0 ? `платёж ${formatRub(result.monthlyPayment)}/мес` : 'без кредита',
  ].join(', ');

  const pickRate = (key: string, value: number) => {
    rateTouched.current = true;
    setPicked(key);
    setRateText(String(value).replace('.', ','));
  };

  const pickKind = (k: MortgageProgramKind) => {
    setKind(k);
    const first = groups[k][0];
    // У вида нет программы с известной ставкой (обычно IT) — ставку не подменяем выдуманной
    if (first) pickRate(`p:${first.name}`, first.rate);
    else setPicked(null);
  };

  const ids = {
    price: `${uid}-price`,
    downPct: `${uid}-down-pct`,
    downRub: `${uid}-down-rub`,
    years: `${uid}-years`,
    rate: `${uid}-rate`,
  };

  const kinds = (['family', 'it', 'standard'] as const).filter((k) => k === 'it' || groups[k].length > 0);
  const variants = groups[kind];
  const kindMeta = kind === 'other' ? null : KIND_META[kind];
  const pickedNote = programs.find((p) => picked === `p:${p.name}`)?.note;

  const programPicker = (
    <div>
      <p className="mb-2 text-sm font-medium text-muted-foreground" id={`${uid}-programs`}>
        Программа
      </p>
      {/* Вкладки видов программ: только нажатие (transform), без перехода цвета */}
      <div
        className={cn('grid gap-2', kinds.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}
        role="radiogroup"
        aria-labelledby={`${uid}-programs`}
      >
        {kinds.map((k) => {
          const meta = KIND_META[k];
          const Icon = meta.icon;
          const on = kind === k;
          return (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => pickKind(k)}
              className={cn(
                'press flex min-h-[64px] flex-col items-start justify-between gap-1.5 rounded-xl border p-2.5 text-left sm:p-3',
                on ? 'border-primary bg-primary/[0.07] ring-1 ring-primary' : 'border-border bg-background hover:border-primary/50',
              )}
            >
              <Icon className={cn('h-[18px] w-[18px]', on ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
              <span className="text-[13px] font-semibold leading-tight text-foreground sm:text-sm">{meta.title}</span>
            </button>
          );
        })}
      </div>

      {groups.other.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {groups.other.map((p) => {
            const active = picked === `p:${p.name}`;
            return (
              <button
                key={p.name}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setKind('other');
                  pickRate(`p:${p.name}`, p.rate);
                }}
                className={chipClass(active)}
              >
                {p.name}
                <span className={cn('tabular-nums', active ? 'text-primary-foreground/80' : 'text-muted-foreground')}>{formatRate(p.rate)}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {kindMeta ? (
        <div className="mt-3 rounded-xl bg-surface-soft p-3 text-[13px] leading-relaxed text-muted-foreground sm:text-sm">
          <p>{typo(kindMeta.who)}</p>
          {kind === 'family' && variants.length > 1 ? (
            <div className="mt-2.5 flex flex-wrap gap-2" role="group" aria-label="Сколько детей">
              {variants.map((p: MortgageProgram) => {
                const active = picked === `p:${p.name}`;
                return (
                  <button key={p.name} type="button" aria-pressed={active} onClick={() => pickRate(`p:${p.name}`, p.rate)} className={chipClass(active)}>
                    {p.name.replace(/^Семейная,?\s*/i, '') || p.name}
                    <span className={cn('tabular-nums', active ? 'text-primary-foreground/80' : 'text-muted-foreground')}>{formatRate(p.rate)}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
          {kind === 'it' && variants.length === 0 ? (
            <p className="mt-1.5 text-foreground">{typo('Ставку по IT-ипотеке уточним в банках. Введите ставку из предложения банка в поле «Ставка» — или оставьте заявку.')}</p>
          ) : null}
          {pickedNote ? <p className="mt-1.5">{typo(pickedNote)}</p> : null}
          {/* Под кнопками программ, а не над ними: иначе при переключении они уезжают из-под пальца */}
          {familyTermNote ? <p className="mt-1.5">{typo(familyTermNote)}</p> : null}
        </div>
      ) : null}
    </div>
  );

  const inputs = (
    <div className="flex flex-col gap-5">
      <Field label="Стоимость квартиры, ₽" htmlFor={ids.price}>
        <input
          id={ids.price}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          className={inputClass}
          value={groupDigits(priceRub)}
          placeholder="6 000 000"
          onChange={(e) => setPriceRub(Math.min(digitsOnly(e.target.value), MAX_PRICE))}
        />
        <input
          type="range"
          min={priceRange.min}
          max={priceRange.max}
          step={priceRange.step}
          value={Math.min(Math.max(priceRub, priceRange.min), priceRange.max)}
          aria-label="Стоимость квартиры"
          aria-valuetext={formatRub(priceRub)}
          onChange={(e) => setPriceRub(Number(e.target.value))}
          className={cn('mt-1', rangeClass)}
          style={fillStyle(priceRub, priceRange.min, priceRange.max)}
        />
        <div className="-mt-1 flex justify-between text-xs tabular-nums text-muted-foreground" aria-hidden>
          <span>{formatSliderPrice(priceRange.min)}</span>
          <span>{formatSliderPrice(priceRange.max)}</span>
        </div>
      </Field>

      <Field
        label="Первоначальный взнос"
        htmlFor={ids.downRub}
        aside={<span className="text-sm font-semibold tabular-nums text-foreground">{Math.round(downPct)}&nbsp;%</span>}
      >
        <input
          id={ids.downRub}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          aria-describedby={ids.downPct}
          className={inputClass}
          value={groupDigits(downRub) || '0'}
          onChange={(e) => {
            const rub = digitsOnly(e.target.value);
            setDownPct(priceRub > 0 ? Math.min((rub / priceRub) * 100, MAX_DOWN_PCT) : 0);
          }}
        />
        <input
          id={ids.downPct}
          type="range"
          min={0}
          max={MAX_DOWN_PCT}
          step={1}
          value={Math.round(downPct)}
          aria-label="Первоначальный взнос, процентов"
          aria-valuetext={`${Math.round(downPct)} %`}
          onChange={(e) => setDownPct(Number(e.target.value))}
          className={cn('mt-1', rangeClass)}
          style={fillStyle(downPct, 0, MAX_DOWN_PCT)}
        />
      </Field>

      <Field
        label="Срок кредита"
        htmlFor={ids.years}
        aside={
          <span className="text-sm font-semibold tabular-nums text-foreground">
            {years}&nbsp;{yearsWord(years)}
          </span>
        }
      >
        <input
          id={ids.years}
          type="range"
          min={1}
          max={30}
          step={1}
          value={years}
          aria-valuetext={`${years} ${yearsWord(years)}`}
          onChange={(e) => setYears(Number(e.target.value))}
          className={rangeClass}
          style={fillStyle(years, 1, 30)}
        />
      </Field>

      {programPicker}

      <Field label="Ставка, % годовых" htmlFor={ids.rate}>
        <input
          id={ids.rate}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          className={cn(inputClass, !compact && 'sm:max-w-[200px]')}
          value={rateText}
          onChange={(e) => {
            rateTouched.current = true;
            setPicked(null);
            setRateText(e.target.value.replace(/[^\d.,]/g, '').slice(0, 5));
          }}
        />
      </Field>

      {banks.length > 0 && !compact ? (
        <div>
          <p className="mb-2 text-sm font-medium text-muted-foreground" id={`${uid}-banks`}>
            Ставки банков — нажмите на банк, подставим ставку
          </p>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby={`${uid}-banks`}>
            {banks.map((b) => {
              const active = picked === `b:${b.name}`;
              return (
                <button
                  key={b.name}
                  type="button"
                  aria-pressed={active}
                  onClick={() => pickRate(`b:${b.name}`, b.rate)}
                  className={chipClass(active)}
                >
                  {b.name}
                  <span className={cn('tabular-nums', active ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
                    от {formatRate(b.rate)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );

  const hasLoan = result.loanAmount > 0;
  // Полоса «взнос / кредит / переплата»: три слоя во всю ширину, длина — через scaleX (без анимации width)
  const barLayer = 'absolute inset-0 origin-left transition-transform duration-300 ease-out motion-reduce:transition-none';

  const summary = (
    <div className="flex flex-col rounded-2xl bg-foreground p-5 text-background sm:p-6" aria-live="polite">
      <p className="text-sm text-background/70">Платёж в месяц</p>
      <p className="mt-1.5 text-[38px] font-semibold leading-none tracking-tight sm:text-[46px]">
        {hasLoan ? <TweenNumber value={Math.round(result.monthlyPayment)} format={formatRub} /> : '—'}
      </p>
      <p className="mt-2 text-xs text-background/60">{MORTGAGE_ESTIMATE_LABEL}</p>
      {!hasLoan ? <p className="mt-2 text-sm text-background/80">Взнос покрывает стоимость — кредит не нужен.</p> : null}

      {hasLoan ? (
        <>
          <div className="mt-5 grid grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-background/[0.08] p-3">
              <p className="text-xs text-background/65">Переплата</p>
              <p className="mt-1 text-[17px] font-semibold leading-tight sm:text-lg">
                <TweenNumber value={Math.round(result.overpayment)} format={formatRub} />
              </p>
            </div>
            <div className="rounded-xl bg-background/[0.08] p-3">
              <p className="text-xs text-background/65">Нужный доход</p>
              <p className="mt-1 text-[17px] font-semibold leading-tight sm:text-lg">
                от <TweenNumber value={income} format={formatRub} />
              </p>
            </div>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-background/60">
            {typo('Доход — ориентир: банки обычно одобряют, если платёж не больше половины дохода семьи.')}
          </p>

          <div className="relative mt-5 h-2 w-full overflow-hidden rounded-full bg-background/15" aria-hidden>
            <span className={cn(barLayer, 'bg-primary/60')} style={{ transform: 'scaleX(1)' }} />
            <span className={cn(barLayer, 'bg-primary')} style={{ transform: `scaleX(${(shares.down + shares.loan) / 100})` }} />
            <span className={cn(barLayer, 'bg-background/70')} style={{ transform: `scaleX(${shares.down / 100})` }} />
          </div>
        </>
      ) : null}

      <dl className="mt-4 grid gap-2 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="flex items-center gap-2 text-background/70">
            <span className="h-2 w-2 rounded-full bg-background/70" aria-hidden />
            Первоначальный взнос
          </dt>
          <dd className="font-semibold tabular-nums">{formatRub(downRub)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="flex items-center gap-2 text-background/70">
            <span className="h-2 w-2 rounded-full bg-primary" aria-hidden />
            Сумма кредита
          </dt>
          <dd className="font-semibold tabular-nums">{formatRub(result.loanAmount)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="flex items-center gap-2 text-background/70">
            <span className="h-2 w-2 rounded-full bg-primary/60" aria-hidden />
            Проценты банку
          </dt>
          <dd className="font-semibold tabular-nums">{formatRub(result.overpayment)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3 border-t border-background/15 pt-2">
          <dt className="text-background/70">Ставка{pickedLabel ? ` · ${pickedLabel}` : ''}</dt>
          <dd className="font-semibold tabular-nums">{formatRate(rate)}</dd>
        </div>
      </dl>

      {onLead ? (
        <>
          <Button
            type="button"
            onClick={() => onLead(leadSummary)}
            className="press mt-5 h-12 w-full bg-background text-[15px] font-semibold text-foreground hover:bg-background/90"
          >
            <BadgeCheck className="h-[18px] w-[18px]" aria-hidden />
            Подобрать ипотеку
          </Button>
          <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-background/60">
            <Briefcase className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            {typo('Ипотечный специалист поможет подать заявку в банки. Решение принимает банк.')}
          </p>
        </>
      ) : null}
      <p className="mt-3 text-xs leading-relaxed text-background/60">{typo(MORTGAGE_DISCLAIMER)}</p>
      {usesDefaultPrograms ? (
        <p className="mt-1 text-xs leading-relaxed text-background/60">
          {DEFAULT_MORTGAGE_RATES_SOURCE.label.replace(/, по данным РИА Новости$/, '')}, по данным{' '}
          <a href={DEFAULT_MORTGAGE_RATES_SOURCE.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-background">
            РИА Новости
          </a>
          .
        </p>
      ) : null}
    </div>
  );

  return (
    <section
      className={cn('rounded-2xl border border-border bg-card p-4 sm:p-6', className)}
      aria-labelledby={title ? `${uid}-title` : undefined}
      aria-label={title ? undefined : 'Ипотечный калькулятор'}
    >
      {title ? (
        <h2 id={`${uid}-title`} className={cn('font-semibold', compact ? 'text-lg' : 'text-title')}>
          {title}
        </h2>
      ) : null}
      <div
        className={cn(
          'grid gap-6',
          title && 'mt-4 sm:mt-5',
          !compact && 'lg:grid-cols-[minmax(0,1fr)_minmax(320px,380px)] lg:items-start lg:gap-8',
        )}
      >
        {inputs}
        <div className={cn(!compact && 'lg:sticky lg:top-24')}>{summary}</div>
      </div>
    </section>
  );
};

function kindOf(p: MortgageProgram, groups: Record<MortgageProgramKind, MortgageProgram[]>): MortgageProgramKind {
  return (Object.keys(groups) as MortgageProgramKind[]).find((k) => groups[k].includes(p)) ?? 'other';
}

export default MortgageCalculator;
