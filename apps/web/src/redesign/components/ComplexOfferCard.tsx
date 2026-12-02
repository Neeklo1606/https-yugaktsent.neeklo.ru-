import { useRef, useState, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { Heart, MapPin } from 'lucide-react';
import { cn } from '@/lib/utils';
import StableMediaFrame from '@/redesign/components/StableMediaFrame';
import type { ResidentialComplex } from '@/redesign/data/types';
import { completionQuarterPassed, complexMinPrice, complexPopularCompletionLine, complexTotalUnits } from '@/redesign/lib/card-visual';
import { formatPriceFrom, formatPriceFromExact, normalizePriceValue } from '@/redesign/lib/display-price';
import { parseApiBlockId, useFavorites } from '@/shared/hooks/useFavorites';
import { prefetchHandlers } from '@/shared/lib/route-prefetch';
import { useMortgagePrograms } from '@/redesign/hooks/useMortgagePrograms';
import { defaultMonthlyPayment, formatRub } from '@/redesign/components/mortgage/mortgage-math';

/*
 * Карточка ЖК по референсу LiveGrid — одна для главной («Популярные ЖК»), каталога,
 * избранного и похожих ЖК: фото-карусель с точками и «сердечком», название, статус,
 * адрес, срок сдачи, цены «от» по комнатности с отточием, «N квартир в продаже».
 * Метро по ТЗ не используем. Все цифры из каталога: нет данных — строки нет.
 */

const realValue = (v?: string) => (v && v.trim() && v.trim() !== '—' ? v.trim() : '');

/** Подписи как в референсе: «Студии», «1-к.кв», «2Е-к.кв», «2-к.кв»… */
function roomLabel(rooms: number): string {
  if (rooms === 0) return 'Студии';
  if (rooms === 2) return '2Е-к.кв';
  if (rooms === 21) return '2-к.кв';
  if (rooms >= 4) return '4+-к.кв';
  return `${rooms}-к.кв`;
}

const roomSortKey = (rooms: number) => (rooms === 21 ? 2.5 : rooms);

export function priceRows(c: ResidentialComplex) {
  return (c.priceRanges ?? [])
    .filter((r) => normalizePriceValue(r.priceMin) != null)
    .sort((a, b) => roomSortKey(a.rooms) - roomSortKey(b.rooms))
    .slice(0, 4)
    .map((r) => ({ rooms: r.rooms, label: roomLabel(r.rooms), price: formatPriceFromExact(r.priceMin) }));
}

/** Фото-карусель: свайп/скролл на телефоне, на десктопе фото меняется при движении мыши (как в ЦИАН). */
function CoverCarousel({
  images,
  name,
  priority,
  onError,
}: {
  images: string[];
  name: string;
  priority: boolean;
  onError: () => void;
}) {
  const shots = images.slice(0, 5);
  const [active, setActive] = useState(0);
  const trackRef = useRef<HTMLDivElement>(null);

  const goTo = (i: number) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollTo({ left: i * el.clientWidth, behavior: 'auto' });
    setActive(i);
  };

  const onMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (shots.length < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const i = Math.min(shots.length - 1, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * shots.length)));
    if (i !== active) goTo(i);
  };

  return (
    <div className="relative h-full w-full" onMouseMove={onMouseMove} onMouseLeave={() => shots.length > 1 && goTo(0)}>
      <div
        ref={trackRef}
        className="flex h-full w-full snap-x snap-mandatory overflow-x-auto scrollbar-hide"
        onScroll={(e) => {
          const el = e.currentTarget;
          const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
          if (i !== active) setActive(i);
        }}
      >
        {shots.map((src, i) => (
          <div key={src + i} className="h-full w-full shrink-0 snap-start">
            <StableMediaFrame
              src={src}
              altContext={`${name}, фото ${i + 1}`}
              sizes="(min-width: 1280px) 25vw, (min-width: 1024px) 33vw, (min-width: 640px) 46vw, 86vw"
              loading={priority && i === 0 ? 'eager' : 'lazy'}
              fetchPriority={priority && i === 0 ? 'high' : undefined}
              fixedHeightClass="h-full w-full"
              className="h-full w-full"
              onImageError={i === 0 ? onError : undefined}
            />
          </div>
        ))}
      </div>
      {shots.length > 1 ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-2.5 flex justify-center gap-1.5" aria-hidden>
          {shots.map((_, i) => (
            <span key={i} className={cn('h-1.5 w-1.5 rounded-full transition-colors', i === active ? 'bg-white' : 'bg-white/50')} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** «квартир» / «апартаментов» — у апарт-отеля (housingType = aparthotel) в продаже апартаменты */
export function flatsInSale(n: number, housingType?: string | null): string {
  const m10 = n % 10;
  const m100 = n % 100;
  const [one, few, many] = housingType === 'aparthotel' ? ['апартамент', 'апартамента', 'апартаментов'] : ['квартира', 'квартиры', 'квартир'];
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export default function ComplexOfferCard({
  complex,
  cityFallback,
  priority = false,
  onCoverError,
}: {
  complex: ResidentialComplex;
  cityFallback?: string;
  priority?: boolean;
  onCoverError?: () => void;
}) {
  const { isBlockFavorite, toggleBlock } = useFavorites();
  const blockNum = parseApiBlockId(complex.id);
  const liked = blockNum != null && isBlockFavorite(blockNum);
  const href = `/complex/${complex.slug}`;
  const images = complex.images.filter((s) => Boolean(s?.trim()));
  const address = realValue(complex.address) || realValue(complex.district) || cityFallback || '';
  const rawCompletion = complexPopularCompletionLine(complex) || realValue(complex.deadline);
  const completion = /^(строится|сдан|проект)$/i.test(rawCompletion) ? '' : rawCompletion;
  const deadline = completion || (complex.status === 'completed' ? 'Дом сдан' : '');
  const rows = priceRows(complex);
  const units = complexTotalUnits(complex);
  // Главная цифра карточки — минимальная цена по всем комнатностям (как «от» в ЦИАН)
  // priceRanges нет у карточки из /blocks/:id (избранное) — тогда «от» из агрегата priceFrom
  const minPrice = complexMinPrice(complex);
  const statusLabel = complex.status === 'completed' ? 'Дом сдан' : complex.status === 'planned' ? 'Старт продаж' : complex.status ? 'Строится' : '';
  // Статус «Строится», а срок сдачи всех корпусов уже прошёл — не утверждаем «строится», пишем срок как есть
  const overdue = complex.status === 'building' && completionQuarterPassed(completion);
  const statusLine = overdue
    ? `Срок сдачи по данным застройщика: ${completion}`
    : [statusLabel, deadline && deadline !== statusLabel ? deadline : ''].filter(Boolean).join(' · ');
  // «Ипотека от … ₽/мес» — формула и параметры калькулятора по умолчанию (взнос 20 %, 20 лет, первая программа)
  const programs = useMortgagePrograms();
  const monthly = minPrice != null ? defaultMonthlyPayment(minPrice, programs) : null;
  // Статус, адрес и срок — одной строкой: на телефоне карточка была 550 px, из них 90 px на три строки мета

  const onLike = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (blockNum != null) void toggleBlock(blockNum);
  };

  return (
    <article className="group relative flex h-full w-full flex-col overflow-hidden rounded-card border border-border bg-card shadow-card transition-[box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-raised motion-reduce:hover:translate-y-0">
      <Link to={href} {...prefetchHandlers('/complex/')} className="relative z-[1] block aspect-[16/9] overflow-hidden bg-surface-soft" aria-hidden tabIndex={-1}>
        {images.length > 0 ? <CoverCarousel images={images} name={complex.name} priority={priority} onError={onCoverError ?? (() => {})} /> : null}
      </Link>
      <button
        type="button"
        onClick={onLike}
        aria-pressed={liked}
        aria-label={liked ? 'Убрать из избранного' : 'В избранное'}
        className="absolute right-2.5 top-2.5 z-[2] grid h-10 w-10 place-items-center rounded-full bg-card/95 text-foreground shadow-card transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Heart className={cn('h-[18px] w-[18px]', liked && 'fill-primary text-primary')} aria-hidden />
      </button>

      <div className="flex flex-1 flex-col px-4 pb-4 pt-3">
        <h3 className="line-clamp-1 text-[18px] font-bold leading-snug tracking-tight text-foreground">
          <Link to={href} {...prefetchHandlers('/complex/')} className="after:absolute after:inset-0 after:content-[''] hover:text-primary focus-visible:outline-none">
            {complex.name}
          </Link>
        </h3>

        {minPrice != null ? (
          <p className="mt-1 text-[17px] font-bold tabular-nums text-foreground">{formatPriceFrom(minPrice)}</p>
        ) : null}
        {monthly != null ? (
          <p className="text-[12px] tabular-nums text-muted-foreground">Ипотека от {formatRub(monthly)}/мес</p>
        ) : null}

        <p className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[14px] text-muted-foreground">
          {statusLabel && !overdue ? (
            <span className={cn('h-2 w-2 shrink-0 rounded-full', complex.status === 'completed' ? 'bg-success' : 'bg-primary')} aria-hidden />
          ) : null}
          {/* Длинная подпись срока — переносом, а не обрезкой: квартал должен быть виден */}
          <span className={overdue ? 'leading-snug' : 'truncate'}>
            {statusLine}
          </span>
        </p>
        {address ? (
          <p className="mt-1 flex min-w-0 items-center gap-1.5 text-[14px] text-muted-foreground">
            <MapPin className="h-4 w-4 shrink-0" aria-hidden />
            <span className="truncate">{address}</span>
          </p>
        ) : null}

        {rows.length > 0 ? (
          <dl className="mt-2.5 space-y-1 text-[14px]">
            {rows.map((r) => (
              <div key={r.rooms} className="flex items-baseline gap-2">
                <dt className="shrink-0 text-muted-foreground">{r.label}</dt>
                <span className="mb-[3px] min-w-[12px] flex-1 border-b border-dotted border-border" aria-hidden />
                <dd className="shrink-0 font-semibold tabular-nums text-foreground">{r.price}</dd>
              </div>
            ))}
          </dl>
        ) : minPrice == null ? (
          <p className="mt-3 text-[15px] text-foreground">Цена по запросу</p>
        ) : null}

        {units ? (
          <p className="mt-auto pt-3 text-[13px] text-muted-foreground">
            {units.toLocaleString('ru-RU')} {flatsInSale(units, complex.housingType)} в продаже
          </p>
        ) : null}
      </div>
    </article>
  );
}
