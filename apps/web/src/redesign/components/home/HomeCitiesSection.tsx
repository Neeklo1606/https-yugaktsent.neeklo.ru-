import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Building2, Home, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { btnClass } from '@/redesign/lib/button-styles';
import { formatDisplayPrice } from '@/redesign/lib/display-price';
import { useHomeCityStats, type HomeCityStat } from '@/redesign/hooks/useHomeBlocks';
import { useDefaultRegionId } from '@/redesign/hooks/useDefaultRegionId';
import { prefetchHandlers } from '@/shared/lib/route-prefetch';
import { typo } from '@/shared/lib/typography';

/** Координаты городов (широта, долгота) — для схемы края; города без координат — только списком */
const CITY_COORDS: Record<string, [number, number]> = {
  Анапа: [44.894, 37.316],
  Новороссийск: [44.723, 37.768],
  Краснодар: [45.035, 38.975],
  Майкоп: [44.609, 40.106],
  Геленджик: [44.561, 38.077],
  Сочи: [43.585, 39.723],
  Туапсе: [44.095, 39.074],
};

/** Короткая характеристика города — общеизвестные факты, без цифр */
const CITY_NOTE: Record<string, string> = {
  Анапа: 'Курорт с песчаными пляжами: квартиры для жизни у моря и под сдачу.',
  Новороссийск: 'Портовый город в бухте: море, горы и работа круглый год.',
  Краснодар: 'Столица края: работа, университеты, вся городская инфраструктура.',
  Майкоп: 'Спокойный город у гор, столица Адыгеи.',
};

// Проекция схемы: равнопромежуточная с поправкой на широту, viewBox 600×300
const LON0 = 36.55;
const LON1 = 40.75;
const LAT0 = 45.55;
const LAT1 = 43.95;
const W = 600;
const H = 300;
const project = ([lat, lon]: [number, number]) => [((lon - LON0) / (LON1 - LON0)) * W, ((LAT0 - lat) / (LAT0 - LAT1)) * H] as const;

/** Береговая линия Чёрного моря (упрощённо): Тамань → Анапа → Новороссийск → Геленджик → Туапсе */
const COAST: [number, number][] = [
  [45.3, 36.55],
  [45.2, 36.72],
  [45.05, 37.05],
  [44.94, 37.27],
  [44.86, 37.36],
  [44.73, 37.62],
  [44.69, 37.8],
  [44.56, 38.06],
  [44.4, 38.4],
  [44.24, 38.75],
  [44.09, 39.07],
  [43.95, 39.32],
];
/** Река Кубань (упрощённо) от Краснодара к Азову */
const KUBAN: [number, number][] = [
  [45.02, 39.25],
  [45.03, 38.98],
  [45.12, 38.6],
  [45.2, 38.2],
  [45.28, 37.75],
  [45.3, 37.38],
];
const toPath = (pts: [number, number][]) => pts.map((p, i) => `${i ? 'L' : 'M'}${project(p).map((n) => n.toFixed(1)).join(' ')}`).join(' ');
const SEA_PATH = `${toPath(COAST)} L${W} ${H} L0 ${H} Z`;

const nf = (n: number) => n.toLocaleString('ru-RU');

function flatsWord(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'квартира';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'квартиры';
  return 'квартир';
}

/**
 * «Города края» на главной: схема побережья с точками городов, где есть ЖК в каталоге.
 * Нажатие на город (или на вкладку под схемой) показывает реальные цифры из каталога:
 * ЖК, квартиры, цена «от», застройщики — и ведёт в каталог этого города.
 */
const HomeCitiesSection = () => {
  const stats = useHomeCityStats();
  const { data: defaultRegionId } = useDefaultRegionId();
  const [picked, setPicked] = useState<number | null>(null);

  const cities = stats?.cities ?? [];
  const activeId = picked ?? (cities.some((c) => c.regionId === defaultRegionId) ? defaultRegionId : cities[0]?.regionId) ?? null;
  const active = cities.find((c) => c.regionId === activeId) ?? null;
  const onMap = useMemo(() => cities.filter((c) => CITY_COORDS[c.name]), [cities]);
  const route = useMemo(
    () =>
      onMap
        .map((c) => CITY_COORDS[c.name])
        .sort((a, b) => a[1] - b[1])
        .map((p, i) => `${i ? 'L' : 'M'}${project(p).map((n) => n.toFixed(1)).join(' ')}`)
        .join(' '),
    [onMap],
  );

  if (!stats || cities.length === 0) {
    // Место под блок, пока грузятся данные (без сдвига страницы)
    return <section className="container-page section-y" aria-hidden><div className="h-[560px] animate-pulse rounded-3xl bg-muted lg:h-[460px]" /></section>;
  }

  return (
    <section className="container-page section-y" aria-labelledby="home-cities-title">
      <div className="mb-5 max-w-[640px] lg:mb-7">
        <h2 id="home-cities-title" className="text-section-title max-sm:text-[1.375rem]">
          {typo('Новостройки на побережье и в столице края')}
        </h2>
        <p className="text-lead mt-2">{typo('Выберите город — покажем, сколько ЖК и квартир сейчас в продаже и почём.')}</p>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] overflow-hidden rounded-3xl border border-border bg-card lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        {/* Схема края */}
        <div className="relative bg-[hsl(var(--primary)/0.04)]">
          <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Схема: ${onMap.map((c) => c.name).join(', ')}`}>
            <defs>
              <pattern id="hc-dots" width="14" height="14" patternUnits="userSpaceOnUse">
                <circle cx="1.5" cy="1.5" r="1.1" className="fill-foreground/[0.09]" />
              </pattern>
            </defs>
            <rect width={W} height={H} fill="url(#hc-dots)" />
            <path d={SEA_PATH} className="fill-[hsl(var(--primary)/0.12)]" />
            <path d={toPath(COAST)} className="fill-none stroke-[hsl(var(--primary)/0.45)]" strokeWidth={1.5} />
            <path d={toPath(KUBAN)} className="fill-none stroke-[hsl(var(--primary)/0.3)]" strokeWidth={1.2} strokeDasharray="1 4" strokeLinecap="round" />
            <text x={W * 0.08} y={H * 0.86} className="fill-[hsl(var(--primary)/0.55)] text-[13px] font-medium italic tracking-wide">
              Чёрное море
            </text>
            {route ? <path d={route} className="fill-none stroke-foreground/25" strokeWidth={1.2} strokeDasharray="5 6" /> : null}

            {onMap.map((c) => {
              const [x, y] = project(CITY_COORDS[c.name]);
              const on = c.regionId === activeId;
              const labelLeft = x > W * 0.8;
              return (
                <g
                  key={c.regionId}
                  role="button"
                  tabIndex={0}
                  aria-label={`${c.name}: ${c.complexes} ЖК, ${nf(c.flats)} ${flatsWord(c.flats)}`}
                  aria-pressed={on}
                  className="cursor-pointer outline-none [&:focus-visible_circle.hc-dot]:stroke-focus"
                  onClick={() => setPicked(c.regionId)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setPicked(c.regionId);
                    }
                  }}
                >
                  {/* Широкая невидимая зона нажатия — палец не промахнётся */}
                  <circle cx={x} cy={y} r={26} fill="transparent" />
                  {on ? <circle cx={x} cy={y} r={10} className="hc-pulse fill-primary/30" style={{ transformOrigin: `${x}px ${y}px` }} /> : null}
                  <circle cx={x} cy={y} r={on ? 8 : 6} className={cn('hc-dot stroke-background', on ? 'fill-primary' : 'fill-foreground/55')} strokeWidth={2.5} />
                  <text
                    x={labelLeft ? x - 14 : x + 14}
                    y={y + 4.5}
                    textAnchor={labelLeft ? 'end' : 'start'}
                    className={cn('text-[14px] font-semibold', on ? 'fill-foreground' : 'fill-foreground/60')}
                    style={{ paintOrder: 'stroke', stroke: 'hsl(var(--background))', strokeWidth: 4, strokeLinejoin: 'round' }}
                  >
                    {c.name}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Вкладки городов: дублируют точки схемы, удобнее пальцем */}
          <div className="flex gap-2 overflow-x-auto overscroll-x-contain px-4 pb-4 [scrollbar-width:none] sm:px-5 sm:pb-5 [&::-webkit-scrollbar]:hidden" role="group" aria-label="Город">
            {cities.map((c) => {
              const on = c.regionId === activeId;
              return (
                <button
                  key={c.regionId}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setPicked(c.regionId)}
                  className={cn(
                    'press inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium',
                    on ? 'border-foreground bg-foreground text-background' : 'border-border bg-background text-foreground hover:border-foreground/40',
                  )}
                >
                  {c.name}
                  <span className={cn('tabular-nums', on ? 'text-background/70' : 'text-muted-foreground')}>{c.complexes}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Карточка выбранного города */}
        {active ? <CityPanel city={active} /> : null}
      </div>
    </section>
  );
};

function CityPanel({ city }: { city: HomeCityStat }) {
  const href = `/catalog?region_id=${city.regionId}`;
  const note = CITY_NOTE[city.name];
  return (
    <div className="flex flex-col p-5 sm:p-7" aria-live="polite">
      <p className="text-sm font-medium text-muted-foreground">Новостройки</p>
      <h3 className="mt-1 text-[28px] font-semibold leading-tight tracking-tight sm:text-[32px]">{city.name}</h3>
      {note ? <p className="mt-2 min-h-[3.25em] text-[15px] leading-relaxed text-muted-foreground">{typo(note)}</p> : null}

      <dl className={cn('mt-5 grid gap-2.5', city.builders ? 'grid-cols-3' : 'grid-cols-2')}>
        <div className="rounded-2xl bg-surface-soft p-3">
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Building2 className="h-3.5 w-3.5" aria-hidden />
            ЖК
          </dt>
          <dd className="mt-1 text-[22px] font-semibold tabular-nums leading-none">{city.complexes}</dd>
        </div>
        <div className="rounded-2xl bg-surface-soft p-3">
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Home className="h-3.5 w-3.5" aria-hidden />
            Квартир
          </dt>
          <dd className="mt-1 text-[22px] font-semibold tabular-nums leading-none">{nf(city.flats)}</dd>
        </div>
        {city.builders ? <div className="rounded-2xl bg-surface-soft p-3">
          <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Users className="h-3.5 w-3.5" aria-hidden />
            Застройщ.
          </dt>
          <dd className="mt-1 text-[22px] font-semibold tabular-nums leading-none">{city.builders}</dd>
        </div> : null}
      </dl>

      {city.priceFrom != null ? (
        <p className="mt-4 text-[15px] text-muted-foreground">
          Квартиры <span className="font-semibold text-foreground">{formatDisplayPrice(city.priceFrom).toLowerCase().startsWith('от') ? '' : 'от '}{formatDisplayPrice(city.priceFrom)}</span>
        </p>
      ) : null}

      <div className="mt-auto pt-6">
        <Link to={href} {...prefetchHandlers('/catalog')} className={btnClass('primary', { className: 'press w-full' })}>
          Смотреть {nf(city.flats)} {flatsWord(city.flats)}
          <ArrowRight />
        </Link>
      </div>
    </div>
  );
}

export default HomeCitiesSection;
