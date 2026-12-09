import { describe, expect, it } from 'vitest';
import {
  ALL_REGIONS_FALLBACK_CENTER,
  allCitiesMapHref,
  allRegionsCenter,
  fetchAcrossRegions,
  mergeKindCounts,
  mergeUniqueSorted,
  parseMapRegionParam,
} from '@/redesign/lib/map-all-regions';

describe('parseMapRegionParam', () => {
  it('«all» в любом регистре — все города', () => {
    expect(parseMapRegionParam('all')).toEqual({ mode: 'all' });
    expect(parseMapRegionParam(' ALL ')).toEqual({ mode: 'all' });
  });

  it('число — конкретный город', () => {
    expect(parseMapRegionParam('9')).toEqual({ mode: 'region', regionId: 9 });
    expect(parseMapRegionParam('12')).toEqual({ mode: 'region', regionId: 12 });
  });

  it('пусто, ноль, мусор — город по умолчанию', () => {
    for (const raw of [null, undefined, '', '0', '-3', 'abc', '9abc', '1.5']) {
      expect(parseMapRegionParam(raw)).toEqual({ mode: 'default' });
    }
  });
});

describe('allRegionsCenter', () => {
  const rows = [
    { mapCenterLat: 44.895, mapCenterLng: 37.3163 }, // Анапа
    { mapCenterLat: 45.0355, mapCenterLng: 38.9753 }, // Краснодар
    { mapCenterLat: 44.6098, mapCenterLng: 40.1006 }, // Майкоп
    { mapCenterLat: '44.7235', mapCenterLng: '37.7686' }, // Новороссийск (строки из API)
  ];

  it('середина рамки по центрам всех городов', () => {
    const [lat, lng] = allRegionsCenter(rows);
    expect(lat).toBeCloseTo((44.6098 + 45.0355) / 2, 3);
    expect(lng).toBeCloseTo((37.3163 + 40.1006) / 2, 3);
  });

  it('регионы без координат пропускаются', () => {
    expect(allRegionsCenter([{ mapCenterLat: null, mapCenterLng: null }, rows[0]])).toEqual([44.895, 37.3163]);
  });

  it('нет координат совсем — запасной центр на юге России', () => {
    expect(allRegionsCenter([])).toEqual(ALL_REGIONS_FALLBACK_CENTER);
    expect(allRegionsCenter(undefined)).toEqual(ALL_REGIONS_FALLBACK_CENTER);
    expect(allRegionsCenter([{ mapCenterLat: 0, mapCenterLng: 0 }])).toEqual(ALL_REGIONS_FALLBACK_CENTER);
  });
});

describe('mergeKindCounts', () => {
  it('складывает счётчики по типам', () => {
    expect(
      mergeKindCounts([
        { APARTMENT: 5199, HOUSE: 0 },
        { APARTMENT: 508, LAND: 2 },
        null,
      ]),
    ).toEqual({ APARTMENT: 5707, HOUSE: 0, LAND: 2 });
  });
});

describe('mergeUniqueSorted', () => {
  it('сроки сдачи без повторов и по порядку', () => {
    expect(
      mergeUniqueSorted([
        ['2026 Q4', '2027 Q1', '2028 Q3'],
        ['2025 Q1', '2026 Q4', '2028 Q3'],
        undefined,
      ]),
    ).toEqual(['2025 Q1', '2026 Q4', '2027 Q1', '2028 Q3']);
  });

  it('пустые строки отбрасываются', () => {
    expect(mergeUniqueSorted([['Б', ' ', 'А']])).toEqual(['А', 'Б']);
  });
});

describe('fetchAcrossRegions', () => {
  it('запрашивает каждый регион и склеивает', async () => {
    const seen: number[] = [];
    const res = await fetchAcrossRegions(
      [9, 10, 11, 12],
      async (id) => {
        seen.push(id);
        return [String(id)];
      },
      (parts) => parts.flat(),
    );
    expect(seen).toEqual([9, 10, 11, 12]);
    expect(res).toEqual(['9', '10', '11', '12']);
  });

  it('ошибка одного региона не ломает остальные', async () => {
    const res = await fetchAcrossRegions(
      [9, 10],
      async (id) => {
        if (id === 10) throw new Error('500');
        return id;
      },
      (parts) => parts,
    );
    expect(res).toEqual([9]);
  });

  it('все регионы с ошибкой — ошибка наружу', async () => {
    await expect(
      fetchAcrossRegions([9], async () => {
        throw new Error('boom');
      }, (p) => p),
    ).rejects.toThrow('boom');
  });
});

describe('allCitiesMapHref', () => {
  it('ставит region_id=all и убирает районы/метро/город, фильтры сохраняет', () => {
    const href = allCitiesMapHref(
      new URLSearchParams('region_id=9&city=anapa&district_names=Центр&subway_names=X&rooms=1,2&price_max=9000000&view=map'),
    );
    const sp = new URLSearchParams(href.split('?')[1]);
    expect(href.startsWith('/map?')).toBe(true);
    expect(sp.get('region_id')).toBe('all');
    expect(sp.get('city')).toBeNull();
    expect(sp.get('district_names')).toBeNull();
    expect(sp.get('subway_names')).toBeNull();
    expect(sp.get('view')).toBeNull();
    expect(sp.get('rooms')).toBe('1,2');
    expect(sp.get('price_max')).toBe('9000000');
  });
});

describe('markerIdsSignature (смена города на карте)', () => {
  it('тот же набор меток в другом порядке — та же подпись: масштаб под старые метки не подгоняем', async () => {
    const { markerIdsSignature } = await import('@/redesign/hooks/useMapClusterLayer');
    expect(markerIdsSignature(['b', 'a', 'c'])).toBe(markerIdsSignature(['c', 'b', 'a']));
    expect(markerIdsSignature(['a', 'b'])).not.toBe(markerIdsSignature(['a', 'b', 'c']));
  });
});
