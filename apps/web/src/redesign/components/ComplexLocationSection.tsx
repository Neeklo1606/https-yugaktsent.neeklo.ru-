import { useEffect, useRef } from 'react';
import { MapPin, Navigation } from 'lucide-react';
import { btnClass, BRAND_PRIMARY_HEX } from '@/redesign/lib/button-styles';
import { useYandexMapsReady } from '@/shared/hooks/useYandexMapsReady';
import { useInViewOnce } from '@/shared/hooks/useInViewOnce';
import OsmTileMap from '@/redesign/components/OsmTileMap';
import {
  isCityOnly,
  joinAddress,
  twoGisRouteUrl,
  yandexPointUrl,
  yandexRouteUrl,
  yandexSearchUrl,
} from '@/redesign/lib/complex-about';
import { cn } from '@/lib/utils';

export { yandexRouteUrl };

type Props = {
  name: string;
  /** [широта, долгота] из данных ЖК; null — точку ещё не отметили */
  coords: [number, number] | null;
  address?: string | null;
  city?: string | null;
  /** Что рядом — только из данных ЖК (поле infrastructure) */
  infrastructure?: string[];
  /** «Уточнить адрес» у ЖК без точки — открывает заявку */
  onAsk?: () => void;
  className?: string;
};

type YMap = {
  destroy: () => void;
  behaviors: { disable: (b: string | string[]) => void };
  geoObjects: { add: (o: unknown) => void };
};
type YNs = {
  ready: (cb: () => void) => void;
  Map: new (el: HTMLElement, s: Record<string, unknown>) => YMap;
  Placemark: new (c: [number, number], p: Record<string, unknown>, o: Record<string, unknown>) => unknown;
};

function YandexOrOsmMap({ name, lat, lng }: { name: string; lat: number; lng: number }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<YMap | null>(null);
  const inView = useInViewOnce(boxRef, '300px');
  const { ready, failure } = useYandexMapsReady({ enabled: inView });

  useEffect(() => {
    const ymaps = (typeof window !== 'undefined' ? window.ymaps : undefined) as YNs | undefined;
    if (!ready || failure || !mapRef.current || mapInstance.current || !ymaps) return;
    let cancelled = false;
    ymaps.ready(() => {
      if (cancelled || !mapRef.current || mapInstance.current) return;
      const map = new ymaps.Map(mapRef.current, {
        center: [lat, lng],
        zoom: 15,
        // Полноэкранный режим не нужен: справа сверху карточка с адресом, а «Открыть карту крупнее» ведёт в Яндекс Карты
        controls: ['zoomControl'],
      });
      // Прокрутка страницы колесом не должна зумить карту, а на телефоне — палец листает страницу
      map.behaviors.disable('scrollZoom');
      if (window.matchMedia?.('(pointer: coarse)').matches) map.behaviors.disable('drag');
      map.geoObjects.add(
        new ymaps.Placemark([lat, lng], { hintContent: name, balloonContent: name }, { preset: 'islands#dotIcon', iconColor: BRAND_PRIMARY_HEX }),
      );
      mapInstance.current = map;
    });
    return () => {
      cancelled = true;
      mapInstance.current?.destroy();
      mapInstance.current = null;
    };
  }, [ready, failure, lat, lng, name]);

  return (
    <div ref={boxRef} className="absolute inset-0">
      {failure ? (
        // Яндекс без ключа может не отдать скрипт — тогда открытая карта OpenStreetMap
        <OsmTileMap lat={lat} lng={lng} label={name} />
      ) : (
        <>
          <div ref={mapRef} className="h-full w-full" aria-label={`Карта: ${name}`} role="region" />
          {!ready ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <MapPin className="h-4 w-4 motion-safe:animate-pulse" strokeWidth={1.5} aria-hidden />
              Загружаем карту
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

const linkQuiet =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 text-[14px] font-medium text-foreground transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40';

/**
 * «Расположение» на карточке ЖК: карта с точкой, адрес и маршрут в Яндекс Картах или 2ГИС.
 * Карта грузится, только когда блок подошёл к экрану; при пререндере — только разметка.
 * Без координат — адрес и ссылка на поиск, без пустой рамки карты.
 */
const ComplexLocationSection = ({ name, coords, address, city, infrastructure = [], onAsk, className }: Props) => {
  const fullAddress = joinAddress(city, address);
  const cityOnly = isCityOnly(fullAddress, city);
  const infra = infrastructure.filter((x) => x.trim());

  const infraList = infra.length ? (
    <div className="mt-8">
      <h3 className="text-[15px] font-semibold text-foreground">Рядом с комплексом</h3>
      <ul className="mt-3 grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
        {infra.map((item, i) => (
          <li key={i} className="border-b border-border/70 py-2.5 text-[14px] leading-snug text-foreground/85">
            {item}
          </li>
        ))}
      </ul>
    </div>
  ) : null;

  if (!coords) {
    return (
      <div className={className}>
        <div className="grid gap-5 border-y border-border/70 py-6 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div className="flex items-start gap-3">
            <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-primary" strokeWidth={1.5} aria-hidden />
            <div>
              <p className="text-[17px] font-medium leading-snug text-foreground">{fullAddress || name}</p>
              <p className="mt-1 text-[14px] text-muted-foreground">
                {cityOnly ? 'Точный адрес застройщик ещё не опубликовал — подскажет менеджер.' : 'Точку на карте ещё не отметили — адрес можно найти в Яндекс Картах.'}
              </p>
            </div>
          </div>
          {cityOnly ? (
            onAsk ? (
              <button type="button" onClick={onAsk} className={linkQuiet}>
                Уточнить адрес
              </button>
            ) : null
          ) : (
            <a href={yandexSearchUrl(fullAddress)} target="_blank" rel="noopener noreferrer" className={linkQuiet}>
              Найти в Яндекс Картах
            </a>
          )}
        </div>
        {infraList}
      </div>
    );
  }

  const [lat, lng] = coords;
  return (
    <div className={className}>
      <div className="relative overflow-hidden rounded-2xl border border-border/70 bg-muted">
        <div className="relative h-[300px] sm:h-[380px] lg:h-[460px]">
          <YandexOrOsmMap name={name} lat={lat} lng={lng} />
        </div>
        {/* Адрес и маршрут: на широком экране — карточкой поверх карты справа сверху (не закрывает масштаб и подпись Яндекса), на телефоне — под картой */}
        <div className="border-t border-border/70 bg-card p-4 sm:p-5 lg:absolute lg:right-5 lg:top-5 lg:w-[400px] lg:rounded-xl lg:border lg:shadow-[0_8px_24px_-12px_rgba(15,23,42,0.25)]">
          <p className="text-[13px] text-muted-foreground">Адрес</p>
          <p className="mt-1 text-[16px] font-medium leading-snug text-foreground">{fullAddress || name}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <a
              href={yandexRouteUrl(lat, lng)}
              target="_blank"
              rel="noopener noreferrer"
              className={btnClass('primary', { className: 'min-h-11 gap-2' })}
            >
              <Navigation className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              Маршрут в Яндекс Картах
            </a>
            <a href={twoGisRouteUrl(lat, lng)} target="_blank" rel="noopener noreferrer" className={linkQuiet}>
              В 2ГИС
            </a>
          </div>
          <a
            href={yandexPointUrl(lat, lng)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-flex min-h-8 items-center text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Открыть карту крупнее
          </a>
        </div>
      </div>
      {infraList}
    </div>
  );
};

export default ComplexLocationSection;
