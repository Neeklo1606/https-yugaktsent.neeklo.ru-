/**
 * Режим карты «Все города»: точки ЖК всех регионов присутствия на одной карте.
 *
 * В адресе карты — `region_id=all`. Сохранённый город пользователя (шапка, sessionStorage)
 * при этом не меняется: «все города» — только вид карты, а не выбор города.
 */

/** Значение `region_id` в адресе карты для режима «Все города» */
export const ALL_REGIONS_PARAM = 'all';

/**
 * Центр по умолчанию, если у регионов нет координат: Краснодарский край + Адыгея
 * (между Анапой, Краснодаром и Майкопом).
 */
export const ALL_REGIONS_FALLBACK_CENTER: [number, number] = [44.85, 38.7];

/** Масштаб, при котором видно Анапу, Новороссийск, Краснодар и Майкоп сразу */
export const ALL_REGIONS_ZOOM = 8;

export type MapRegionSelection =
  | { mode: 'all' }
  | { mode: 'region'; regionId: number }
  | { mode: 'default' };

/** Разбор `region_id` из адреса: число — город, `all` — все города, иначе — город по умолчанию. */
export function parseMapRegionParam(raw: string | null | undefined): MapRegionSelection {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === ALL_REGIONS_PARAM) return { mode: 'all' };
  if (!/^\d+$/.test(v)) return { mode: 'default' };
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? { mode: 'region', regionId: n } : { mode: 'default' };
}

type RegionCenterRow = {
  mapCenterLat?: number | string | null;
  mapCenterLng?: number | string | null;
};

/** Центр «всех городов» — середина рамки по центрам регионов (без координат — запасной центр). */
export function allRegionsCenter(rows: RegionCenterRow[] | null | undefined): [number, number] {
  const pts = (rows ?? [])
    .map((r) => [Number(r.mapCenterLat), Number(r.mapCenterLng)] as const)
    .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0));
  if (pts.length === 0) return ALL_REGIONS_FALLBACK_CENTER;
  const lats = pts.map((p) => p[0]);
  const lngs = pts.map((p) => p[1]);
  const round = (n: number) => Math.round(n * 1e4) / 1e4;
  return [
    round((Math.min(...lats) + Math.max(...lats)) / 2),
    round((Math.min(...lngs) + Math.max(...lngs)) / 2),
  ];
}

/** Сумма счётчиков по типам объектов из нескольких регионов */
export function mergeKindCounts(parts: Array<Record<string, number> | null | undefined>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of parts) {
    if (!part) continue;
    for (const [k, v] of Object.entries(part)) {
      const n = typeof v === 'number' && Number.isFinite(v) ? v : 0;
      out[k] = (out[k] ?? 0) + n;
    }
  }
  return out;
}

/** Объединение списков строк без повторов, по возрастанию («2026 Q4» < «2027 Q1», «Альфа» < «Бета») */
export function mergeUniqueSorted(parts: Array<string[] | null | undefined>): string[] {
  const set = new Set<string>();
  for (const part of parts) {
    for (const s of part ?? []) {
      if (typeof s === 'string' && s.trim()) set.add(s);
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
}

/**
 * Один и тот же запрос по каждому региону и склейка ответов.
 * Регион, ответивший ошибкой, пропускаем: остальные города всё равно показываем.
 */
export async function fetchAcrossRegions<T, R>(
  regionIds: number[],
  fetchOne: (regionId: number) => Promise<T>,
  merge: (parts: T[]) => R,
): Promise<R> {
  const settled = await Promise.allSettled(regionIds.map((id) => fetchOne(id)));
  const ok = settled.filter((s): s is PromiseFulfilledResult<Awaited<T>> => s.status === 'fulfilled').map((s) => s.value as T);
  if (ok.length === 0 && settled.length > 0) {
    const firstErr = settled.find((s): s is PromiseRejectedResult => s.status === 'rejected');
    throw firstErr?.reason ?? new Error('Не удалось загрузить данные по городам');
  }
  return merge(ok);
}

/** Адрес карты «Все города» с сохранением прочих параметров (фильтры, тип жилья) */
export function allCitiesMapHref(params: URLSearchParams): string {
  const p = new URLSearchParams(params);
  p.set('region_id', ALL_REGIONS_PARAM);
  p.delete('city');
  // Районы и метро — свои у каждого города, в режиме «все» не применяются
  p.delete('district_names');
  p.delete('subway_names');
  p.delete('view');
  p.delete('layout');
  return `/map?${p.toString()}`;
}
