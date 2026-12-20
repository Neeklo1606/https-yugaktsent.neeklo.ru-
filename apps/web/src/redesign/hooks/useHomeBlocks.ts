import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { persistedQueryOptions, writePersisted } from '@/shared/lib/persisted-query';
import { useDefaultRegionId } from '@/redesign/hooks/useDefaultRegionId';
import { mapApiBlockListRowToResidentialComplex, type ApiBlockListRow } from '@/redesign/lib/blocks-from-api';
import { complexMinPrice } from '@/redesign/lib/card-visual';

/**
 * Итоги главной (число ЖК и квартир) считаются сложением по этому списку, поэтому он обязан
 * вмещать все ЖК: при прежних 24 двадцать пятый ЖК молча выпал бы из «всего N квартир».
 * Предел API — 500.
 */
export const HOME_BLOCKS_PER_PAGE = 200;

/**
 * Один запрос комплексов на всю главную.
 *
 * Раньше первый экран и блок «Популярные ЖК» ходили в /blocks каждый сам
 * за себя: два одинаковых по сути запроса подряд задерживали отрисовку
 * первого экрана. Теперь оба читают из одного кэша React Query.
 */
export function useHomeBlocks(opts?: { allRegions?: boolean }) {
  const { data: selectedRegionId } = useDefaultRegionId();
  // «Популярные ЖК» показывают все города агентства, остальное на главной — выбранный город
  const regionId = opts?.allRegions ? 'all' : selectedRegionId;

  return useQuery({
    queryKey: ['blocks', 'home', regionId],
    enabled: regionId != null,
    staleTime: 300_000,
    queryFn: async () => {
      const sp = new URLSearchParams();
      if (regionId !== 'all') sp.set('region_id', String(regionId));
      sp.set('per_page', String(HOME_BLOCKS_PER_PAGE));
      sp.set('page', '1');
      sp.set('sort', 'created_desc');
      sp.set('require_active_listings', 'true');
      return writePersisted(`home-blocks-${regionId}`, await apiGet<{ data: ApiBlockListRow[] }>(`/blocks?${sp}`));
    },
    // Повторный визит: первый экран рисуется сразу из кэша, свежий список — в фоне
    ...persistedQueryOptions<{ data: ApiBlockListRow[] }>(`home-blocks-${regionId}`),
  });
}

/** Порядок городов в подписи первого экрана — от моря вглубь, как в текстах сайта */
const CITY_ORDER = ['Анапа', 'Новороссийск', 'Краснодар', 'Майкоп'];

/**
 * Итог по всем городам для подписи над поиском: «Анапа, … · 16 ЖК и 11 178 квартир».
 * Берётся из того же кэша, что «Популярные ЖК» (allRegions) — лишнего запроса нет.
 */
export function useHomeBlocksTotals(): { cities: string[]; complexes: number; flats: number } | null {
  const { data } = useHomeBlocks({ allRegions: true });
  const rows = data?.data ?? [];
  if (rows.length === 0) return null;
  const flats = rows.reduce((sum, b) => sum + (b._count?.listings ?? 0), 0);
  const names = [...new Set(rows.map((b) => b.region?.name).filter((n): n is string => Boolean(n)))];
  names.sort((a, b) => (CITY_ORDER.indexOf(a) + 99) % 99 - ((CITY_ORDER.indexOf(b) + 99) % 99) || a.localeCompare(b, 'ru'));
  return { cities: names, complexes: rows.length, flats };
}

export type HomeCityStat = {
  regionId: number;
  name: string;
  complexes: number;
  flats: number;
  /** Минимальная цена квартиры среди ЖК города, ₽ (как «от» на карточках) */
  priceFrom: number | null;
  /** 0 — застройщик известен не у всех ЖК, число не показываем */
  builders: number;
};

/**
 * Сводка по городам из того же кэша ЖК (allRegions): число ЖК, квартир, «от» и застройщиков.
 * Только реальные данные каталога — для карты городов и блока «Почему мы» на главной.
 */
export function useHomeCityStats(): { cities: HomeCityStat[]; builders: number; complexes: number; flats: number } | null {
  const { data } = useHomeBlocks({ allRegions: true });
  return useMemo(() => {
    const rows = data?.data ?? [];
    if (rows.length === 0) return null;
    const byRegion = new Map<number, { stat: HomeCityStat; builders: Set<string>; unknownBuilder: boolean }>();
    const allBuilders = new Set<string>();
    let unknownBuilder = false;
    for (const b of rows) {
      const region = b.region;
      if (!region?.id || !region.name) continue;
      let entry = byRegion.get(region.id);
      if (!entry) {
        entry = { stat: { regionId: region.id, name: region.name, complexes: 0, flats: 0, priceFrom: null, builders: 0 }, builders: new Set(), unknownBuilder: false };
        byRegion.set(region.id, entry);
      }
      entry.stat.complexes += 1;
      entry.stat.flats += b._count?.listings ?? 0;
      const min = complexMinPrice(mapApiBlockListRowToResidentialComplex(b));
      if (min != null && (entry.stat.priceFrom == null || min < entry.stat.priceFrom)) entry.stat.priceFrom = min;
      // Застройщик: из справочника, иначе текстом из карточки ЖК (как в посадочных)
      const content = (b as { content?: { builderName?: unknown } | null }).content;
      const builder = b.builder?.name?.trim() || (typeof content?.builderName === 'string' ? content.builderName : '');
      // «ГК ССК (ООО СЗ …)» и «ГК ССК» — один застройщик
      const builderKey = builder.replace(/\s*\(.*$/, '').trim();
      if (builderKey) {
        entry.builders.add(builderKey);
        allBuilders.add(builderKey);
      } else {
        entry.unknownBuilder = true;
        unknownBuilder = true;
      }
    }
    const cities = [...byRegion.values()].map(({ stat, builders, unknownBuilder: u }) => ({ ...stat, builders: u ? 0 : builders.size }));
    const rank = (n: string) => (CITY_ORDER.indexOf(n) + 99) % 99;
    cities.sort((a, z) => rank(a.name) - rank(z.name) || a.name.localeCompare(z.name, 'ru'));
    return {
      cities,
      builders: unknownBuilder ? 0 : allBuilders.size,
      complexes: cities.reduce((s, c) => s + c.complexes, 0),
      flats: cities.reduce((s, c) => s + c.flats, 0),
    };
  }, [data]);
}
