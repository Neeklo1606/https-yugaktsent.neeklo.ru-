import { lazy, Suspense, type ComponentProps } from 'react';
import { Globe2, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type MapSearchComponent from '@/redesign/components/MapSearch';

/** Карта и скрипт Яндекса грузятся только когда карта реально на экране */
const MapSearch = lazy(() => import('@/redesign/components/MapSearch'));

type MapSearchProps = ComponentProps<typeof MapSearchComponent>;

/**
 * Кнопка поверх карты «Все города на карте» — ведёт на большую карту в режиме
 * «Все города» (точки ЖК всех регионов), выбранный город при этом не меняется.
 */
export const AllCitiesMapLink = ({ href, className }: { href: string; className?: string }) => (
  <Link
    to={href}
    className={
      'absolute right-3 top-3 z-[6] inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card/95 px-3.5 text-[13px] font-medium text-foreground shadow-card transition-colors hover:border-primary/40 hover:text-primary' +
      (className ? ` ${className}` : '')
    }
  >
    <Globe2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
    Все города на карте
  </Link>
);

const MapFallback = () => (
  <div
    className="flex h-full min-h-[300px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-border bg-muted"
    role="status"
    aria-live="polite"
  >
    <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden />
    <span className="text-xs text-muted-foreground">Загрузка карты…</span>
  </div>
);

export const LazyMapSearch = (props: MapSearchProps) => (
  <Suspense fallback={<MapFallback />}>
    <MapSearch {...props} />
  </Suspense>
);

type PanelProps = MapSearchProps & {
  /** Сколько ЖК по фильтрам всего (на карте может быть меньше — лимит запроса) */
  total?: number | null;
  /** Ссылка на карту «Все города»; нет — кнопку не показываем (например, город один) */
  allCitiesHref?: string | null;
};

/**
 * Карта справа от списка на широком экране: липкая, на высоту окна минус шапка.
 * Родитель монтирует панель только на ≥1280 px — на телефоне скрипт карт не грузится.
 */
const CatalogMapPanel = ({ total, allCitiesHref, ...mapProps }: PanelProps) => {
  // Считаем только ЖК с координатами: «На карте N» не должно обещать метки, которых нет
  const shown = mapProps.complexes.filter((c) => c.hasCoords !== false).length;
  return (
    <aside aria-label="Жилые комплексы на карте" className="w-[40%] max-w-[880px] shrink-0">
      <div className="sticky top-[88px] h-[calc(100dvh-104px)] min-h-[420px]">
        <LazyMapSearch {...mapProps} compact useViewportApi={false} />
        {total != null && total > shown && shown > 0 ? (
          <p className="pointer-events-none absolute left-3 top-3 z-[6] rounded-lg bg-card/95 px-2.5 py-1 text-[12px] text-muted-foreground shadow-card">
            На карте {shown.toLocaleString('ru-RU')} из {total.toLocaleString('ru-RU')}{mapProps.complexes.length < total ? ' — уточните фильтры' : ''}
          </p>
        ) : null}
        {allCitiesHref ? <AllCitiesMapLink href={allCitiesHref} /> : null}
      </div>
    </aside>
  );
};

export default CatalogMapPanel;
