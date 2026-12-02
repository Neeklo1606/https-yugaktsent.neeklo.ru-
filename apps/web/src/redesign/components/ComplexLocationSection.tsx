import { useEffect, useRef } from 'react';
import { MapPin, Navigation } from 'lucide-react';
import { btnClass, BRAND_PRIMARY_HEX } from '@/redesign/lib/button-styles';
import { useYandexMapsReady } from '@/shared/hooks/useYandexMapsReady';
import { useInViewOnce } from '@/shared/hooks/useInViewOnce';
import { cn } from '@/lib/utils';

type Props = {
  name: string;
  /** [широта, долгота] из данных ЖК */
  coords: [number, number];
  address?: string | null;
  city?: string | null;
  className?: string;
};

/** Маршрут в Яндекс Картах до точки ЖК: откуда — текущее место пользователя. */
export function yandexRouteUrl(lat: number, lng: number): string {
  return `https://yandex.ru/maps/?rtext=~${lat},${lng}&rtt=auto`;
}

const realValue = (v?: string | null) => (v && v.trim() && v.trim() !== '—' ? v.trim() : '');

/**
 * «Расположение» на карточке ЖК: карта по координатам с меткой, адрес и «Построить маршрут».
 * Скрипт карт грузится, только когда блок подошёл к экрану (IntersectionObserver),
 * а при рендере в Node (пререндер) — только разметка без обращения к window.
 */
const ComplexLocationSection = ({ name, coords, address, city, className }: Props) => {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<{ destroy: () => void } | null>(null);
  const inView = useInViewOnce(mapRef, '300px');
  const { ready, failure } = useYandexMapsReady({ enabled: inView });
  const [lat, lng] = coords;

  useEffect(() => {
    if (!ready || !mapRef.current || mapInstance.current || !window.ymaps) return;
    let cancelled = false;
    window.ymaps.ready(() => {
      if (cancelled || !mapRef.current || mapInstance.current) return;
      const map = new window.ymaps.Map(mapRef.current, {
        center: [lat, lng],
        zoom: 15,
        controls: ['zoomControl', 'fullscreenControl'],
      });
      // Прокрутка страницы колесом не должна зумить карту
      map.behaviors.disable('scrollZoom');
      map.geoObjects.add(
        new window.ymaps.Placemark(
          [lat, lng],
          { hintContent: name },
          { preset: 'islands#dotIcon', iconColor: BRAND_PRIMARY_HEX },
        ),
      );
      mapInstance.current = map;
    });
    return () => {
      cancelled = true;
      mapInstance.current?.destroy();
      mapInstance.current = null;
    };
  }, [ready, lat, lng, name]);

  const street = realValue(address);
  const cityName = realValue(city);
  const fullAddress = street && cityName && !street.includes(cityName) ? `${cityName}, ${street}` : street || cityName;
  const routeUrl = yandexRouteUrl(lat, lng);

  return (
    <div className={cn('grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-stretch', className)}>
      <div className="relative h-[240px] overflow-hidden rounded-2xl border border-border/70 bg-muted sm:h-[320px] lg:h-[380px]">
        <div ref={mapRef} className="h-full w-full" aria-label={`Карта: ${name}`} role="region" />
        {!ready ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <MapPin className={cn('h-4 w-4', !failure && 'animate-pulse')} aria-hidden />
            {failure ? 'Карта не загрузилась — откройте её в Яндекс Картах' : 'Загрузка карты…'}
          </div>
        ) : null}
      </div>
      <div className="flex flex-col justify-center gap-4 rounded-2xl border border-border/70 bg-card p-5 sm:p-6">
        <div>
          <p className="text-[13px] text-muted-foreground">Адрес</p>
          <p className="mt-1 flex items-start gap-2 text-[16px] font-medium leading-snug text-foreground">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            <span>{fullAddress || name}</span>
          </p>
        </div>
        <a
          href={routeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={btnClass('primary', { className: 'w-full gap-2 sm:w-auto sm:self-start' })}
        >
          <Navigation className="h-4 w-4" aria-hidden />
          Построить маршрут
        </a>
        <p className="text-[13px] text-muted-foreground">Откроется в Яндекс Картах в новой вкладке</p>
      </div>
    </div>
  );
};

export default ComplexLocationSection;
