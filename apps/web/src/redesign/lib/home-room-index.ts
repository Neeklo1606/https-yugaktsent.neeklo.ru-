import { catalogFiltersIntoSearchParams } from '@/redesign/lib/catalog-url-sync';
import { defaultFilters } from '@/redesign/data/types';

/** Указатель по комнатности на главной (блок «Квартиры в продаже») */
export const ROOM_INDEX: readonly { rooms: number; title: string }[] = [
  { rooms: 0, title: 'Студии' },
  { rooms: 1, title: '1-комнатные' },
  { rooms: 2, title: '2-комнатные' },
  { rooms: 3, title: '3-комнатные' },
  { rooms: 4, title: '4+ комнат' },
];

export type RoomIndexCell = { rooms: number; title: string; total: number; minPrice: string | number | null };

/** Каталог квартир-новостроек с одной комнатностью — та же ссылка, что была у плиток «Купить квартиру» */
export function roomIndexHref(rooms: number, regionId: number | null | undefined): string {
  const sp = catalogFiltersIntoSearchParams(new URLSearchParams(), { ...defaultFilters, objectType: 'apartments', marketType: 'new', rooms: [rooms] });
  if (regionId != null) sp.set('region_id', String(regionId));
  return `/catalog?${sp.toString()}`;
}

/** Первая настоящая цена в выдаче «сначала дешевле»: нули и пустые цены фида пропускаем */
export function firstPositivePrice(rows: readonly { price?: string | number | null }[] | undefined): string | number | null {
  for (const r of rows ?? []) {
    const n = typeof r.price === 'number' ? r.price : Number(r.price);
    if (r.price != null && Number.isFinite(n) && n > 0) return r.price;
  }
  return null;
}

/** Ячейки, которые есть смысл показать: пришли данные и квартиры в продаже есть. Порядок — как в ROOM_INDEX. */
export function visibleRoomIndex(cells: readonly (RoomIndexCell | undefined)[]): RoomIndexCell[] {
  return cells.filter((c): c is RoomIndexCell => c != null && c.total > 0);
}
