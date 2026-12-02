import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { formatDisplayPrice } from '@/redesign/lib/display-price';
import {
  buildSameLayoutSummary,
  formatPriceDiff,
  type LayoutPeer,
} from '@/redesign/lib/apartment-page-facts';
import { cn } from '@/lib/utils';

type Props = {
  peers: LayoutPeer[];
  className?: string;
};

const INITIAL_ROWS = 8;

/** Точная цена «17 023 000 ₽»: рядом с разницей в рублях округление до «17 млн» сбивает */
function exactPrice(price: number | null): string {
  if (price == null || price <= 0) return formatDisplayPrice(null);
  return `${Math.round(price).toLocaleString('ru-RU').replace(/\s/g, '\u00a0')}\u00a0₽`;
}

function korpusLine(p: LayoutPeer): string {
  return [p.korpus, p.section ? `секция ${p.section}` : null].filter(Boolean).join(', ') || '—';
}

/**
 * «Та же планировка на других этажах»: строки вместо одинаковых карточек.
 * Этаж, корпус/секция, срок, цена и разница с текущей квартирой. Пустой список — блока нет.
 */
const ApartmentSameLayout = ({ peers, className }: Props) => {
  const [expanded, setExpanded] = useState(false);
  if (!peers.length) return null;
  const summary = buildSameLayoutSummary(peers);
  const visible = expanded ? peers : peers.slice(0, INITIAL_ROWS);
  const hidden = peers.length - visible.length;

  return (
    <section id="same-layout" className={cn('scroll-mt-28', className)}>
      <div className="mb-4">
        <h2 className="text-lg sm:text-xl font-bold">Та же планировка на других этажах</h2>
        {summary ? <p className="text-sm text-muted-foreground mt-1">{summary}</p> : null}
      </div>

      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div
          className="hidden sm:grid grid-cols-[72px_minmax(0,1fr)_96px_minmax(120px,150px)_minmax(110px,140px)_16px] gap-3 px-4 py-2.5 text-[11px] uppercase tracking-wide text-muted-foreground bg-muted/20 border-b border-border"
          aria-hidden
        >
          <span>Этаж</span>
          <span>Корпус</span>
          <span>Сдача</span>
          <span className="text-right">Цена</span>
          <span className="text-right">Разница</span>
          <span />
        </div>
        <ul>
          {visible.map((p, i) => {
            const diff = formatPriceDiff(p.priceDiff);
            const cheaper = p.priceDiff != null && p.priceDiff < 0;
            const floorText = p.floor != null ? `${p.floor} этаж` : 'Этаж —';
            return (
              <li key={p.id} className={cn(i > 0 && 'border-t border-border')}>
                <Link
                  to={`/apartment/${p.id}`}
                  className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted/40 transition-colors sm:grid sm:grid-cols-[72px_minmax(0,1fr)_96px_minmax(120px,150px)_minmax(110px,140px)_16px]"
                  aria-label={`${floorText}, ${korpusLine(p)}, ${exactPrice(p.price)}`}
                >
                  {/* Телефон: этаж и корпус слева, цена и разница справа */}
                  <div className="min-w-0 flex-1 sm:contents">
                    <span className="block font-semibold sm:font-medium">
                      {p.floor ?? '—'}
                      <span className="sm:hidden"> этаж</span>
                    </span>
                    <span className="block text-xs text-muted-foreground sm:truncate sm:text-sm sm:text-foreground">
                      {korpusLine(p)}
                      {p.deadline ? <span className="sm:hidden"> · <span className="whitespace-nowrap">сдача {p.deadline}</span></span> : null}
                    </span>
                    <span className="hidden sm:block text-muted-foreground">{p.deadline ?? '—'}</span>
                  </div>
                  <div className="shrink-0 text-right sm:contents">
                    <span className="block font-semibold whitespace-nowrap sm:text-right">{exactPrice(p.price)}</span>
                    <span
                      className={cn(
                        'block text-xs whitespace-nowrap sm:text-sm sm:text-right',
                        cheaper ? 'text-green-700 dark:text-green-400' : 'text-muted-foreground',
                      )}
                    >
                      {diff ?? '—'}
                    </span>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
        {hidden > 0 ? (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="w-full border-t border-border px-4 py-3 text-sm font-medium text-primary hover:bg-muted/40 transition-colors"
          >
            Показать ещё {hidden}
          </button>
        ) : null}
      </div>
    </section>
  );
};

export default ApartmentSameLayout;
