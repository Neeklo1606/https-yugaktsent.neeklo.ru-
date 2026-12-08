import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Minus, Plus } from 'lucide-react';
import { lngLatToWorld, OSM_TILE } from '@/redesign/lib/complex-about';
import { cn } from '@/lib/utils';

type Props = {
  lat: number;
  lng: number;
  label: string;
  className?: string;
};

const MIN_Z = 11;
const MAX_Z = 18;

/**
 * Запасная карта без ключей и без библиотек: плитки OpenStreetMap, перетаскивание мышью и
 * пальцем, кнопки «+/−». Включается, когда Яндекс Карты не загрузились.
 * Колесо мыши страницу не перехватывает — масштаб только кнопками.
 */
export default function OsmTileMap({ lat, lng, label, className }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [z, setZ] = useState(15);
  /** Сдвиг центра карты от точки ЖК, в пикселях текущего зума */
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ id: number; x: number; y: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const point = lngLatToWorld(lat, lng, z);
  const cx = point.x + offset.x;
  const cy = point.y + offset.y;
  const left = cx - size.w / 2;
  const top = cy - size.h / 2;
  const n = 2 ** z;

  const tiles: { key: string; src: string; x: number; y: number }[] = [];
  if (size.w > 0) {
    const x0 = Math.floor(left / OSM_TILE);
    const x1 = Math.floor((left + size.w) / OSM_TILE);
    const y0 = Math.max(0, Math.floor(top / OSM_TILE));
    const y1 = Math.min(n - 1, Math.floor((top + size.h) / OSM_TILE));
    for (let tx = x0; tx <= x1; tx++) {
      for (let ty = y0; ty <= y1; ty++) {
        const wx = ((tx % n) + n) % n;
        tiles.push({
          key: `${z}/${tx}/${ty}`,
          src: `https://tile.openstreetmap.org/${z}/${wx}/${ty}.png`,
          x: tx * OSM_TILE - left,
          y: ty * OSM_TILE - top,
        });
      }
    }
  }

  const zoomTo = (next: number) => {
    const nz = Math.min(MAX_Z, Math.max(MIN_Z, next));
    if (nz === z) return;
    const k = 2 ** (nz - z);
    setOffset((o) => ({ x: o.x * k, y: o.y * k }));
    setZ(nz);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setOffset({ x: d.ox - (e.clientX - d.x), y: d.oy - (e.clientY - d.y) });
  };
  const endDrag = () => {
    drag.current = null;
  };

  return (
    <div ref={boxRef} className={cn('relative h-full w-full select-none overflow-hidden bg-muted', className)}>
      <div
        role="img"
        aria-label={`Карта: ${label}`}
        className="absolute inset-0 cursor-grab touch-pan-y active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() => zoomTo(z + 1)}
      >
        {tiles.map((t) => (
          <img
            key={t.key}
            src={t.src}
            alt=""
            draggable={false}
            loading="lazy"
            decoding="async"
            width={OSM_TILE}
            height={OSM_TILE}
            className="pointer-events-none absolute max-w-none"
            style={{ transform: `translate3d(${Math.round(t.x)}px, ${Math.round(t.y)}px, 0)` }}
          />
        ))}
        {/* Метка ЖК: тонкое кольцо и точка — без «капли» с бликом */}
        <span
          className="pointer-events-none absolute flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-primary bg-background/85"
          style={{ left: size.w / 2 - offset.x, top: size.h / 2 - offset.y }}
          aria-hidden
        >
          <span className="h-3 w-3 rounded-full bg-primary" />
        </span>
      </div>
      <div className="absolute left-3 top-3 flex flex-col overflow-hidden rounded-lg border border-border bg-background">
        <button
          type="button"
          onClick={() => zoomTo(z + 1)}
          disabled={z >= MAX_Z}
          aria-label="Приблизить"
          className="flex h-9 w-9 items-center justify-center text-foreground transition-colors hover:bg-muted disabled:opacity-40"
        >
          <Plus className="h-4 w-4" strokeWidth={1.75} aria-hidden />
        </button>
        <span className="h-px bg-border" aria-hidden />
        <button
          type="button"
          onClick={() => zoomTo(z - 1)}
          disabled={z <= MIN_Z}
          aria-label="Отдалить"
          className="flex h-9 w-9 items-center justify-center text-foreground transition-colors hover:bg-muted disabled:opacity-40"
        >
          <Minus className="h-4 w-4" strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      {offset.x !== 0 || offset.y !== 0 ? (
        <button
          type="button"
          onClick={() => setOffset({ x: 0, y: 0 })}
          className="absolute left-3 top-[92px] rounded-lg border border-border bg-background px-2.5 py-1.5 text-[12px] font-medium text-foreground hover:bg-muted"
        >
          К комплексу
        </button>
      ) : null}
      <p className="absolute bottom-0 right-0 bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground">
        ©{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">
          OpenStreetMap
        </a>
      </p>
    </div>
  );
}
