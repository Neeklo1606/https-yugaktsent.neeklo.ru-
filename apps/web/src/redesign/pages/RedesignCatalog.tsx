import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useSearchParams, Link } from 'react-router-dom';
import { AlertCircle, ArrowUpDown, Info, LayoutGrid, List, Map, MapPin, Search, SearchX, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { apiGet } from '@/lib/api';
import RedesignHeader from '@/redesign/components/RedesignHeader';
import FooterSection from '@/components/FooterSection';
import ComplexCard from '@/redesign/components/ComplexCard';
import ListingCard, { type ApiListingCardRow } from '@/redesign/components/ListingCard';
import FilterSidebar from '@/redesign/components/FilterSidebar';
import RegionSelector from '@/redesign/components/RegionSelector';
import CardGridSkeleton from '@/redesign/components/CardGridSkeleton';
import ListingsMapSearch, { type ListingMapItem } from '@/redesign/components/ListingsMapSearch';
import CatalogMapPanel, { AllCitiesMapLink, LazyMapSearch } from '@/redesign/components/catalog/CatalogMapPanel';
import { allCitiesMapHref } from '@/redesign/lib/map-all-regions';
import { cityVsAllText } from '@/redesign/lib/catalog-totals';
import CatalogHousingTabs from '@/redesign/components/catalog/CatalogHousingTabs';
import CatalogHousingEmpty from '@/redesign/components/catalog/CatalogHousingEmpty';
import { useCatalogLayoutPref } from '@/redesign/components/catalog/useCatalogLayoutPref';
import {
  HOUSING_COPY,
  housingFromSearchParams,
  withHousingParam,
  type HousingType,
} from '@/redesign/lib/catalog-housing';
import { useDefaultRegionId, type RegionRow } from '@/redesign/hooks/useDefaultRegionId';
import { useSiteBrand } from '@/redesign/hooks/useSiteBrand';
import { mapApiBlockListRowToResidentialComplex, type ApiBlockListRow } from '@/redesign/lib/blocks-from-api';
import {
  catalogFilterUrlSignature,
  catalogFiltersFromSearchParams,
  catalogFiltersIntoSearchParams,
} from '@/redesign/lib/catalog-url-sync';
import {
  CATALOG_SEARCH_DEBOUNCE_MS,
  filterKeyPart,
  replaceCatalogFiltersInUrl,
  syncDebouncedSearchInUrl,
} from '@/redesign/lib/catalog-interaction';
import { useDebouncedValue } from '@/redesign/hooks/useDebouncedValue';
import SaveSearchButton from '@/account/components/SaveSearchButton';
import CatalogActiveFilterChips from '@/redesign/components/CatalogActiveFilterChips';
import CatalogRoomCountChips from '@/redesign/components/CatalogRoomCountChips';
import CatalogFilterPresets from '@/redesign/components/CatalogFilterPresets';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import CatalogLandingPanel from '@/redesign/components/CatalogLandingPanel';
import SessionResumeBanner from '@/redesign/components/SessionResumeBanner';
import SavedSearchReminder from '@/redesign/components/SavedSearchReminder';
import CompareSessionChip from '@/shared/components/CompareSessionChip';
import { patchSessionSnapshot } from '@/shared/lib/session-continuity';
import { detectCatalogLanding } from '@/redesign/lib/catalog-landing';
import { buildCatalogSeoMeta, inRegionPhrase } from '@/redesign/lib/catalog-seo-meta';
import { applySmartQuery, hasSmartFilters, parseSmartQuery, smartQueryLabel } from '@/redesign/lib/smart-query';
import CatalogSearchHintsDropdown from '@/redesign/components/CatalogSearchHintsDropdown';
import type { CatalogHints } from '@/redesign/lib/catalog-hints-types';
import { normalizeSearchQuery } from '@/redesign/lib/search-normalize';
import {
  buildBlocksSearchParams,
  buildListingsSearchParams,
  LISTING_KIND_BY_OBJECT_TYPE,
} from '@/redesign/lib/catalog-api-params';
import { defaultFilters, type CatalogFilters, type ObjectType } from '@/redesign/data/types';
import {
  isMoscowRegion,
  OBJECT_TYPE_TABS,
  resetFiltersForObjectType,
} from '@/redesign/lib/catalog-filter-config';

const OBJECT_TYPE_TITLE: Record<ObjectType, string> = {
  apartments: 'Жилые комплексы',
  rooms: 'Комнаты',
  houses: 'Дома',
  land: 'Участки',
  dachas: 'Дачи',
  commercial: 'Коммерческая недвижимость',
};

type ViewMode = 'grid' | 'list' | 'map';

const PER_PAGE = 20;
/** Точки ЖК для карты рядом со списком: одним запросом, без пагинации списка */
const MAP_PER_PAGE = 200;

const CATALOG_SORT_VALUES = [
  'name_asc',
  'name_desc',
  'created_desc',
  'price_asc',
  'price_desc',
  'sales_start_asc',
  'area_asc',
  'area_desc',
] as const;
type CatalogSort = (typeof CATALOG_SORT_VALUES)[number];

function normalizeCitySlug(raw: string | null): string {
  return (raw ?? '').trim().toLowerCase();
}

function resolveRegionIdByCityParam(rows: RegionRow[] | undefined, cityRaw: string | null): number | null {
  if (!rows?.length) return null;
  const city = normalizeCitySlug(cityRaw);
  if (!city) return null;
  const byCode = rows.find((r) => (r.code ?? '').trim().toLowerCase() === city);
  if (byCode) return byCode.id;
  const byName = rows.find((r) => (r.name ?? '').trim().toLowerCase() === city);
  if (byName) return byName.id;
  return null;
}

function regionCenterFromRow(region?: RegionRow): [number, number] | null {
  const lat = Number(region?.mapCenterLat);
  const lng = Number(region?.mapCenterLng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : null;
}

function fallbackCoords(center: [number, number] | null, index: number): [number, number] | null {
  if (!center) return null;
  const ring = Math.floor(index / 12) + 1;
  const angle = (index % 12) * (Math.PI / 6);
  const radius = 0.018 * ring;
  return [
    center[0] + Math.sin(angle) * radius,
    center[1] + Math.cos(angle) * radius,
  ];
}

function parseCatalogSort(raw: string | null): CatalogSort {
  if (raw && (CATALOG_SORT_VALUES as readonly string[]).includes(raw)) {
    return raw as CatalogSort;
  }
  return DEFAULT_CATALOG_SORT;
}

/** Сортировка по умолчанию: покупателю важнее цена, чем алфавит (ТЗ v3, 4.3) */
const DEFAULT_CATALOG_SORT: CatalogSort = 'price_asc';

/** Подписи вариантов сортировки — те же, что в выпадающем списке */
const CATALOG_SORT_LABELS: Partial<Record<CatalogSort, string>> = {
  price_asc: 'Сначала дешевле',
  price_desc: 'Сначала дороже',
  area_asc: 'Площадь: меньше',
  area_desc: 'Площадь: больше',
  created_desc: 'Сначала новые',
  sales_start_asc: 'Старт продаж',
  name_asc: 'По названию',
};

function pluralRu(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** Открыт ли cookie-баннер (сам баннер не трогаем — смотрим, есть ли он в DOM) */
const COOKIE_BANNER_SELECTOR = '[aria-label="Уведомление о cookie"]';
function useCookieBannerOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const check = () => setOpen(document.querySelector(COOKIE_BANNER_SELECTOR) != null);
    check();
    const mo = new MutationObserver(check);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  return open;
}

/**
 * Плавающая кнопка карты на телефоне: прячется при прокрутке вниз (не закрывает цены карточек),
 * возвращается при прокрутке вверх и у самого верха страницы.
 */
function useHideOnScrollDown(): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const dy = y - last;
      if (Math.abs(dy) < 8) return;
      setHidden(dy > 0 && y > 120);
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return hidden;
}

/** Телефон (<640 px): короткая подсказка в поиске — длинная обрезалась */
function useNarrowScreen(): boolean {
  const query = '(max-width: 639px)';
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const onChange = () => setNarrow(mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return narrow;
}

const RedesignCatalog = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const fabHidden = useHideOnScrollDown();
  const narrowScreen = useNarrowScreen();

  const [view, setView] = useState<ViewMode>('grid');
  // Стартуем сразу с фильтрами из адреса: иначе на первом рендере черновик поиска
  // пуст, синхронизация считает его «устоявшимся» и вычищает search из URL.
  const [filters, setFilters] = useState<CatalogFilters>(() =>
    catalogFiltersFromSearchParams(new URLSearchParams(searchParams)),
  );
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [mapActive, setMapActive] = useState<string | null>(null);
  const [mapActiveListing, setMapActiveListing] = useState<number | null>(null);
  /** ЖК под курсором в списке — подсвечиваем его точку на карте */
  const [hoverSlug, setHoverSlug] = useState<string | null>(null);
  const { pref: layoutPref, setPref: setLayoutPref, isWide } = useCatalogLayoutPref();
  const cookieBannerOpen = useCookieBannerOpen();
  const { data: defaultRegionId, rows: regionRows, setStoredRegionId } = useDefaultRegionId();
  const { shortName } = useSiteBrand();
  const urlRegionIdRaw = searchParams.get('region_id');
  const urlRegionId = urlRegionIdRaw ? parseInt(urlRegionIdRaw, 10) : NaN;
  const cityParam = searchParams.get('city');
  const cityRegionId = useMemo(
    () => resolveRegionIdByCityParam(regionRows, cityParam),
    [regionRows, cityParam],
  );
  const regionId =
    Number.isFinite(urlRegionId) && urlRegionId > 0
      ? urlRegionId
      : (cityRegionId ?? defaultRegionId);
  const regionCenter = useMemo(
    () => regionCenterFromRow(regionRows?.find((r) => r.id === regionId)),
    [regionId, regionRows],
  );

  useEffect(() => {
    if (Number.isFinite(urlRegionId) && urlRegionId > 0) {
      if (defaultRegionId !== urlRegionId) {
        setStoredRegionId(urlRegionId);
      }
      return;
    }
    if (cityRegionId != null && cityRegionId !== defaultRegionId) {
      setStoredRegionId(cityRegionId);
    }
  }, [urlRegionId, cityRegionId, defaultRegionId, setStoredRegionId]);

  const geoPreset = searchParams.get('geo_preset') ?? undefined;
  const geoPolygon = searchParams.get('geo_polygon') ?? undefined;
  const geoLat = searchParams.get('geo_lat');
  const geoLng = searchParams.get('geo_lng');
  const geoRadius = searchParams.get('geo_radius_m');
  /** Тип жилья ЖК (квартиры / апартаменты / коттеджи) — отдельный параметр, не `type` */
  const housing = housingFromSearchParams(searchParams);

  const catalogUrlSig = useMemo(
    () => catalogFilterUrlSignature(new URLSearchParams(searchParams)),
    [searchParams.toString()],
  );

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    setFilters(catalogFiltersFromSearchParams(sp));
  }, [catalogUrlSig]);

  const urlView = searchParams.get('view');
  useEffect(() => {
    if (urlView === 'grid' || urlView === 'list' || urlView === 'map') {
      setView(urlView);
    }
  }, [urlView]);

  const handleViewChange = useCallback(
    (mode: ViewMode) => {
      setView(mode);
      setSearchParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          if (mode === 'grid') p.delete('view');
          else p.set('view', mode);
          return p;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const debouncedSearch = useDebouncedValue(filters.search, CATALOG_SEARCH_DEBOUNCE_MS);
  const isSearchPending = filters.search !== debouncedSearch;
  /** «2к до 8 млн» в строке поиска сразу работает как фильтры, даже до нажатия Enter */
  const smartFilters = useMemo(() => applySmartQuery({ ...filters, search: debouncedSearch }), [filters, debouncedSearch]);

  useEffect(() => {
    syncDebouncedSearchInUrl(setSearchParams, filters.search, debouncedSearch);
  }, [debouncedSearch, filters.search, setSearchParams]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const qs = window.location.search;
    if (qs) {
      patchSessionSnapshot({ catalogHref: `/catalog${qs}` });
    }
  }, [searchParams]);

  const regionLoading = regionId == null;
  const catalogSort = parseCatalogSort(searchParams.get('sort'));

  const isApartmentMode = filters.objectType === 'apartments';
  /** «Все квартиры» с главной: новостройки списком квартир, а не жилых комплексов */
  const flatsMode = searchParams.get('group') === 'flats';
  const useBlocksCatalog = isApartmentMode && filters.marketType !== 'secondary' && !flatsMode;
  const listingKind = LISTING_KIND_BY_OBJECT_TYPE[filters.objectType];
  const regionName = useMemo(
    () => regionRows?.find((row) => row.id === regionId)?.name ?? null,
    [regionId, regionRows],
  );
  const catalogLanding = useMemo(
    () => detectCatalogLanding(filters, { sort: catalogSort }),
    [filters, catalogSort],
  );
  const catalogSeo = useMemo(
    () => buildCatalogSeoMeta(debouncedSearch, filters, { sort: catalogSort, regionName, siteName: shortName }),
    [debouncedSearch, filters, catalogSort, regionName, shortName],
  );
  const pageTitle =
    catalogLanding.kind === 'district' || catalogLanding.kind === 'subway'
      ? catalogSeo.title.replace(regionName ? `${regionName} · ` : '', '')
      : housing && isApartmentMode && !flatsMode
        ? HOUSING_COPY[housing].title
        : OBJECT_TYPE_TITLE[filters.objectType] ?? OBJECT_TYPE_TITLE.apartments;

  const listingsInfinite = useInfiniteQuery({
    queryKey: [
      'listings',
      'catalog',
      'infinite',
      regionId,
      listingKind,
      filters.objectType,
      debouncedSearch,
      filters.priceMin,
      filters.priceMax,
      filterKeyPart(filters.rooms),
      filters.areaMin,
      filters.areaMax,
      filters.landAreaMin,
      filters.landAreaMax,
      filters.distanceMin,
      filters.distanceMax,
      filterKeyPart(filters.directions),
      filterKeyPart(filters.houseLocation),
      filters.floorMin,
      filters.floorMax,
      filterKeyPart(filters.landPurpose),
      filterKeyPart(filters.commercialTypes),
      filterKeyPart(filters.houseMaterials),
      filterKeyPart(filters.district),
      filters.marketType,
      catalogSort,
    ],
    initialPageParam: 1,
    // Пока грузится новая выдача, показываем прежнюю, а не скелетон на весь экран
    placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }) => {
      const sp = buildListingsSearchParams({
        filters: smartFilters,
        regionId,
        kind: listingKind,
        page: pageParam,
        perPage: PER_PAGE,
      });
      // API объявлений умеет price/area/floor/created — раньше сортировка сюда не доходила
      if (catalogSort !== 'name_asc' && catalogSort !== 'name_desc' && catalogSort !== 'sales_start_asc') sp.set('sort', catalogSort);
      return apiGet<{
        data: ApiListingCardRow[];
        meta: { page: number; per_page: number; total: number; total_pages: number };
      }>(`/listings?${sp}`);
    },
    getNextPageParam: (lastPage) => {
      const { page, total_pages: totalPages } = lastPage.meta;
      if (page >= totalPages) return undefined;
      return page + 1;
    },
    enabled: regionId != null,
  });

  // Flat (non-paginated) query for map view showing individual listings
  const listingsMapQuery = useQuery({
    queryKey: ['listings', 'catalog', 'map', regionId, listingKind, filters.objectType, debouncedSearch, filters.priceMin, filters.priceMax, filterKeyPart(filters.rooms), filters.areaMin, filters.areaMax, filters.landAreaMin, filters.landAreaMax, filters.distanceMin, filters.distanceMax, filterKeyPart(filters.directions), filterKeyPart(filters.houseLocation), filters.floorMin, filters.floorMax, filterKeyPart(filters.landPurpose), filterKeyPart(filters.commercialTypes), filterKeyPart(filters.houseMaterials), filterKeyPart(filters.district), filters.marketType],
    queryFn: async () => {
      const sp = buildListingsSearchParams({
        filters: smartFilters,
        regionId,
        kind: listingKind,
        page: 1,
        perPage: 200,
      });
      return apiGet<{ data: ApiListingCardRow[] }>(`/listings?${sp}`);
    },
    enabled: regionId != null && view === 'map',
    staleTime: 2 * 60 * 1000,
  });

  const blocksInfinite = useInfiniteQuery({
    queryKey: [
      'blocks',
      'catalog',
      'infinite',
      regionId,
      debouncedSearch,
      catalogSort,
      filters.priceMin,
      filters.priceMax,
      filters.areaMin,
      filters.areaMax,
      filters.floorMin,
      filters.floorMax,
      filterKeyPart(filters.deadline),
      filterKeyPart(filters.status),
      filters.objectType,
      filters.marketType,
      filterKeyPart(filters.district),
      filterKeyPart(filters.subway),
      filterKeyPart(filters.builder),
      filterKeyPart(filters.rooms),
      filterKeyPart(filters.landPurpose),
      filterKeyPart(filters.commercialTypes),
      filterKeyPart(filters.houseMaterials),
      geoPreset, geoPolygon, geoLat, geoLng, geoRadius,
      housing,
    ],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      const sp = buildBlocksSearchParams({
        filters: smartFilters,
        regionId,
        page: pageParam,
        perPage: PER_PAGE,
        sort: catalogSort,
        geo: { geoPreset, geoPolygon, geoLat, geoLng, geoRadius },
        housing,
      });
      return apiGet<{
        data: ApiBlockListRow[];
        meta: { page: number; per_page: number; total: number; total_pages: number };
      }>(`/blocks?${sp}`);
    },
    getNextPageParam: (lastPage) => {
      const { page, total_pages: totalPages } = lastPage.meta;
      if (page >= totalPages) return undefined;
      return page + 1;
    },
    enabled: useBlocksCatalog && regionId != null,
    staleTime: 300_000,
    placeholderData: keepPreviousData,
  });

  // Pass listing kind to districts query so only relevant districts are shown
  const districtKind = listingKind ?? 'APARTMENT';
  const districtsQuery = useQuery({
    queryKey: ['districts', regionId, districtKind],
    queryFn: () => apiGet<{ name: string }[]>(`/districts?region_id=${regionId}&kind=${districtKind}`),
    enabled: regionId != null,
    select: (r) => r.map((x) => x.name),
  });

  /** Сколько квартир в выбранном городе и на всём сайте: без этого число города принимают за весь каталог */
  const cityTotalsQuery = useQuery({
    queryKey: ['blocks', 'catalog-counts', regionId],
    queryFn: () => apiGet<{ blocks: number; apartments: number }>(`/blocks/catalog-counts?region_id=${regionId}`),
    enabled: regionId != null && isApartmentMode,
    staleTime: 120_000,
  });
  const allTotalsQuery = useQuery({
    queryKey: ['blocks', 'catalog-counts', 'all'],
    queryFn: () => apiGet<{ blocks: number; apartments: number }>('/blocks/catalog-counts'),
    enabled: isApartmentMode,
    staleTime: 120_000,
  });

  const kindCountsQuery = useQuery({
    queryKey: ['stats', 'listing-kind-counts', regionId],
    queryFn: () => apiGet<Record<string, number>>(`/stats/listing-kind-counts?region_id=${regionId}`),
    enabled: regionId != null,
    staleTime: 60_000,
  });

  const kindCounts = kindCountsQuery.data ?? {};
  const objectKindLinks = useMemo(() => {
    const withCounts = OBJECT_TYPE_TABS.map((x) => ({ ...x, count: kindCounts[x.countKey] ?? 0 }));
    // Счётчики ещё не пришли или API молчит — показываем все типы, чтобы не запереть пользователя
    if (withCounts.every((x) => x.count === 0)) return withCounts;
    return withCounts.filter((x) => x.count > 0 || x.type === filters.objectType);
  }, [kindCounts, filters.objectType]);
  // Агентство продаёт новостройки: если других типов с объектами нет, ряд «Квартиры 0 · Дома 0…»
  // только занимает экран. Не на квартирах (старая ссылка) — показываем, чтобы было куда вернуться.
  const kindsWithObjects = objectKindLinks.filter((x) => x.count > 0).length;
  const showKindSwitcher = objectKindLinks.length > 1 && (kindsWithObjects > 1 || filters.objectType !== 'apartments');
  /** Таб «Вторичка» показываем только там, где она есть в данных. */
  const secondaryCountQuery = useQuery({
    queryKey: ['listings', 'secondary-availability', regionId],
    queryFn: async () => {
      const sp = buildListingsSearchParams({
        filters: { ...defaultFilters, objectType: 'apartments', marketType: 'secondary' },
        regionId,
        kind: 'APARTMENT',
        page: 1,
        perPage: 1,
      });
      const res = await apiGet<{ meta?: { total?: number } }>(`/listings?${sp}`);
      return res.meta?.total ?? 0;
    },
    enabled: regionId != null && isApartmentMode,
    staleTime: 5 * 60 * 1000,
  });
  const hasSecondary = (secondaryCountQuery.data ?? 0) > 0;

  const marketTabs = useMemo(
    () =>
      [
        { value: 'all' as const, label: 'Все' },
        { value: 'new' as const, label: 'Новостройки' },
        ...(hasSecondary || filters.marketType === 'secondary'
          ? [{ value: 'secondary' as const, label: 'Вторичка' }]
          : []),
      ],
    [hasSecondary, filters.marketType],
  );

  const moscowMetro = useMemo(
    () => isMoscowRegion(regionRows, regionId),
    [regionId, regionRows],
  );

  const subwaysQuery = useQuery({
    queryKey: ['subways', regionId],
    queryFn: () => apiGet<{ name: string }[]>(`/subways?region_id=${regionId}`),
    enabled: regionId != null,
    select: (r) => r.map((x) => x.name),
  });

  const buildersQuery = useQuery({
    queryKey: ['builders', regionId],
    queryFn: () => apiGet<{ name: string; blocksCount?: number }[]>(`/builders?region_id=${regionId}`),
    enabled: regionId != null,
  });
  const builderNames = useMemo(() => buildersQuery.data?.map((x) => x.name), [buildersQuery.data]);
  const builderCounts = useMemo(
    () => Object.fromEntries((buildersQuery.data ?? []).map((x) => [x.name, x.blocksCount ?? 0])),
    [buildersQuery.data],
  );

  const deadlinesQuery = useQuery({
    queryKey: ['blocks', 'deadlines', regionId],
    queryFn: () => apiGet<string[]>(`/blocks/deadlines?region_id=${regionId ?? 1}`),
    enabled: Boolean(regionId),
    staleTime: 5 * 60 * 1000,
  });

  const rows = useMemo(
    () =>
      blocksInfinite.data?.pages.flatMap((p) => p.data).map(mapApiBlockListRowToResidentialComplex) ?? [],
    [blocksInfinite.data],
  );

  const listingRows = useMemo<ApiListingCardRow[]>(
    () => listingsInfinite.data?.pages.flatMap((p) => p.data) ?? [],
    [listingsInfinite.data],
  );

  const filtered = rows;

  // Карта ЖК: рядом со списком на широком экране или вместо списка («Карта»).
  // Пока человек сам не выбирал раскладку, карту рядом включаем только если на ней будет
  // что показать: у большинства найденных ЖК есть координаты. Иначе — обычная сетка карточек.
  const plottableRows = useMemo(() => rows.filter((c) => c.hasCoords !== false).length, [rows]);
  const autoSplit = rows.length > 0 && plottableRows * 2 >= rows.length;
  const effectiveLayout = layoutPref ?? (autoSplit ? 'split' : 'list');
  const splitMapWanted = isWide && effectiveLayout === 'split' && view !== 'map';
  const blocksMapQuery = useQuery({
    queryKey: [
      'blocks', 'catalog', 'map-points', regionId, debouncedSearch,
      filters.priceMin, filters.priceMax, filters.areaMin, filters.areaMax,
      filters.floorMin, filters.floorMax,
      filterKeyPart(filters.deadline), filterKeyPart(filters.status),
      filters.marketType, filterKeyPart(filters.district), filterKeyPart(filters.subway),
      filterKeyPart(filters.builder), filterKeyPart(filters.rooms),
      geoPreset, geoPolygon, geoLat, geoLng, geoRadius,
      housing,
    ],
    queryFn: async () => {
      const sp = buildBlocksSearchParams({
        filters: smartFilters,
        regionId,
        page: 1,
        perPage: MAP_PER_PAGE,
        sort: catalogSort,
        geo: { geoPreset, geoPolygon, geoLat, geoLng, geoRadius },
        housing,
      });
      return apiGet<{ data: ApiBlockListRow[]; meta: { total: number } }>(`/blocks?${sp}`);
    },
    enabled: useBlocksCatalog && regionId != null && (splitMapWanted || view === 'map'),
    staleTime: 300_000,
    placeholderData: keepPreviousData,
  });
  const mapComplexes = useMemo(
    () => blocksMapQuery.data?.data.map(mapApiBlockListRowToResidentialComplex) ?? [],
    [blocksMapQuery.data],
  );

  const handleFiltersChange = useCallback(
    (f: CatalogFilters) => {
      const next = { ...f, search: normalizeSearchQuery(f.search) };
      setFilters(next);
      replaceCatalogFiltersInUrl(setSearchParams, next, regionId);
    },
    [setSearchParams, regionId],
  );

  const handleSearchInputChange = useCallback((search: string) => {
    setFilters((prev) => ({ ...prev, search }));
  }, []);

  // Подсказки под строкой поиска: ЖК, районы, улицы + распознанная фраза
  const [searchFocused, setSearchFocused] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const hintsQueryText = filters.search.trim();
  const hintsEnabled = searchFocused && hintsQueryText.length >= 2 && regionId != null;
  const { data: searchHints, isFetching: searchHintsLoading } = useQuery({
    queryKey: ['search', 'catalog-hints', regionId, debouncedSearch.trim()],
    queryFn: () =>
      apiGet<CatalogHints>(`/search/catalog-hints?region_id=${regionId}&q=${encodeURIComponent(debouncedSearch.trim())}&limit=10`),
    enabled: hintsEnabled && debouncedSearch.trim().length >= 2,
    staleTime: 20_000,
  });
  const smartParsed = useMemo(() => parseSmartQuery(filters.search), [filters.search]);
  const smartHint = hasSmartFilters(smartParsed) ? smartQueryLabel(smartParsed) : null;
  useEffect(() => {
    if (!searchFocused) return;
    const onDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) setSearchFocused(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [searchFocused]);

  const handleResetFilters = useCallback(() => {
    handleFiltersChange({ ...defaultFilters, objectType: filters.objectType });
  }, [handleFiltersChange, filters.objectType]);

  const handleRegionSelect = useCallback(
    (nextRegionId: number) => {
      setStoredRegionId(nextRegionId);
      setSearchParams((prev) => {
        const p = new URLSearchParams(prev);
        p.set('region_id', String(nextRegionId));
        p.delete('city');
        return p;
      }, { replace: true });
    },
    [setSearchParams, setStoredRegionId],
  );

  const handleSortChange = useCallback(
    (value: string) => {
      const next = parseCatalogSort(value);
      setSearchParams((prev) => {
        const p = new URLSearchParams(prev);
        if (next === DEFAULT_CATALOG_SORT) p.delete('sort');
        else p.set('sort', next);
        return p;
      }, { replace: true });
    },
    [setSearchParams],
  );

  const blocksTotal = blocksInfinite.data?.pages[0]?.meta.total ?? 0;
  const listingsTotal = listingsInfinite.data?.pages[0]?.meta.total ?? 0;
  // Если выбран режим «Квартиры», но в регионе нет ЖК — показываем standalone APARTMENT-объявления.
  // С выбранным типом жилья пустая выдача — честное «пока нет», а не подмена квартирами
  const apartmentsAsListings =
    isApartmentMode &&
    (!useBlocksCatalog || (!housing && blocksInfinite.isFetched && blocksTotal === 0 && listingsTotal > 0));
  const showBlocks = useBlocksCatalog && !apartmentsAsListings;

  const totalRemote = showBlocks ? blocksTotal : listingsTotal;

  function getListingCardPhoto(l: ApiListingCardRow): string | null {
    const extras = l.apartment?.extraPhotoUrls;
    if (Array.isArray(extras) && extras.length) return extras[0] as string;
    if (l.house?.photoUrl) return l.house.photoUrl;
    const hExtras = l.house?.extraPhotoUrls;
    if (Array.isArray(hExtras) && hExtras.length) return hExtras[0] as string;
    if (l.land?.photoUrl) return l.land.photoUrl;
    if (l.commercial) return null;
    return null;
  }
  const loading = regionLoading
    || (showBlocks && blocksInfinite.isPending && !blocksInfinite.data)
    || (!showBlocks && listingsInfinite.isPending && !listingsInfinite.data);
  const loadError = showBlocks ? blocksInfinite.isError : listingsInfinite.isError;
  const hasMore = showBlocks ? Boolean(blocksInfinite.hasNextPage) : Boolean(listingsInfinite.hasNextPage);
  const fetchingMore = showBlocks ? blocksInfinite.isFetchingNextPage : listingsInfinite.isFetchingNextPage;
  const totalShown = showBlocks ? filtered.length : listingRows.length;
  const fetchNext = () => {
    if (showBlocks) void blocksInfinite.fetchNextPage();
    else void listingsInfinite.fetchNextPage();
  };

  const mapHref = useMemo(() => {
    const params = withHousingParam(catalogFiltersIntoSearchParams(new URLSearchParams(), filters), housing);
    if (regionId != null) params.set('region_id', String(regionId));
    return `/map${params.toString() ? `?${params.toString()}` : ''}`;
  }, [filters, regionId, housing]);
  /** Большая карта со всеми городами (те же фильтры, без районов/метро города) */
  const allCitiesHref = useMemo(
    () => ((regionRows?.length ?? 0) > 1 ? allCitiesMapHref(new URLSearchParams(mapHref.split('?')[1] ?? '')) : null),
    [mapHref, regionRows],
  );

  const showHousingTabs = isApartmentMode && filters.marketType !== 'secondary' && !flatsMode;
  const handleHousingChange = useCallback(
    (next: HousingType | null) => {
      setMapActive(null);
      setSearchParams((prev) => withHousingParam(new URLSearchParams(prev), next), { replace: true });
    },
    [setSearchParams],
  );
  /** Выбран тип жилья, а ЖК такого типа нет (коттеджи пока) — заявка вместо «ничего не нашлось» */
  const housingEmpty =
    housing != null && showBlocks && !loading && !loadError && !blocksInfinite.isPlaceholderData && totalShown === 0;
  const splitActive = splitMapWanted && showBlocks && !housingEmpty;
  const mapToggleVisible = !housingEmpty && (view === 'map' || totalShown > 0);

  // Клик по точке на карте рядом со списком — подсвечиваем карточку и докручиваем к ней
  useEffect(() => {
    if (!splitActive || !mapActive) return;
    const el = document.querySelector<HTMLElement>(`[data-complex-slug="${CSS.escape(mapActive)}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top >= 88 && r.bottom <= window.innerHeight) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }, [mapActive, splitActive]);

  /** Последний вид списка (плитка/список) — куда возвращает «Списком» с карты */
  const lastListViewRef = useRef<'grid' | 'list'>('grid');
  useEffect(() => {
    if (view !== 'map') lastListViewRef.current = view;
  }, [view]);

  const renderComplex = (c: (typeof filtered)[number], index: number, variant: 'grid' | 'list') => {
    const slug = c.slug;
    const active = splitActive && slug === mapActive;
    return (
      <div
        key={c.id}
        data-complex-slug={slug}
        onMouseEnter={splitActive ? () => setHoverSlug(slug) : undefined}
        onMouseLeave={splitActive ? () => setHoverSlug((cur) => (cur === slug ? null : cur)) : undefined}
        className={cn(
          'cv-auto-card flex flex-col rounded-card transition-shadow [&>*]:flex-1',
          active && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
        )}
      >
        <ComplexCard complex={c} variant={variant} priority={variant === 'grid' && index < 2} cityFallback={regionName ?? undefined} />
      </div>
    );
  };

  const refreshing = showBlocks ? blocksInfinite.isPlaceholderData : listingsInfinite.isPlaceholderData;
  const unitForms = HOUSING_COPY[housing ?? 'flat'].forms;
  const unitWord = showBlocks
    ? pluralRu(totalRemote ?? 0, unitForms[0], unitForms[1], unitForms[2])
    : isApartmentMode
      ? pluralRu(totalRemote ?? 0, 'квартира', 'квартиры', 'квартир')
      : pluralRu(totalRemote ?? 0, 'объект', 'объекта', 'объектов');
  const foundLine = loading
    ? 'Ищем…'
    : loadError
      ? null
      : totalRemote != null
        ? `Найдено ${totalRemote.toLocaleString('ru-RU')} ${unitWord}`
        : null;
  const activeFilterCount = [
    filters.priceMin != null || filters.priceMax != null,
    filters.rooms.length > 0,
    filters.areaMin != null || filters.areaMax != null,
    filters.floorMin != null || filters.floorMax != null,
    filters.deadline.length > 0,
    filters.status.length > 0,
    filters.builder.length > 0,
    filters.district.length > 0,
  ].filter(Boolean).length;
  const cityTotals = cityVsAllText(regionName, cityTotalsQuery.data?.apartments, allTotalsQuery.data?.apartments);
  const regionIn = regionName ? inRegionPhrase(regionName).replace(/^ (в|—) /, '') : regionName;
  const headingBase = flatsMode && isApartmentMode ? 'Квартиры в новостройках' : pageTitle;
  const heading = regionName && isApartmentMode ? `${headingBase}${flatsMode ? ':' : ' в'} ${flatsMode ? regionName : regionIn}` : headingBase;

  const sidebarProps = {
    filters,
    onChange: handleFiltersChange,
    totalCount: filtered.length,
    districtOptions: districtsQuery.data,
    subwayOptions: subwaysQuery.data,
    builderOptions: builderNames,
    builderCounts,
    deadlineOptions: deadlinesQuery.data,
    objectTypeOptions: OBJECT_TYPE_TABS.map((x) => x.type),
    showMetro: moscowMetro,
    hasBlocks: showBlocks,
  };

  const setGroupFlats = (flats: boolean) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (flats) {
          next.set('group', 'flats');
          // Тип жилья — фильтр ЖК; в списке квартир он не применяется
          next.delete('housing');
        } else next.delete('group');
        return next;
      },
      { replace: true },
    );
  const showGroupSwitch = isApartmentMode && filters.marketType !== 'secondary';
  /** «ЖК / Квартиры списком» — вторичный выбор: маленький сегмент, не отдельная строка */
  const groupSwitch = (className: string) =>
    showGroupSwitch ? (
      <div className={cn('shrink-0 rounded-lg bg-surface-soft p-0.5', className)} role="group" aria-label="Что показывать">
        {(
          [
            [false, 'ЖК', 'Жилые комплексы'],
            [true, 'Квартиры', 'Квартиры списком'],
          ] as const
        ).map(([flats, short, full]) => (
          <button
            key={full}
            type="button"
            aria-pressed={flatsMode === flats}
            // Видимая подпись («ЖК») входит в доступное имя — так голосовое управление находит кнопку
            aria-label={full.startsWith(short) ? full : `${short} — ${full.toLowerCase()}`}
            onClick={() => setGroupFlats(flats)}
            className={cn(
              'h-9 whitespace-nowrap rounded-md px-2.5 text-[13px] font-medium transition-colors sm:h-8 sm:px-3',
              flatsMode === flats ? 'bg-card text-foreground shadow-card' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span className="sm:hidden">{short}</span>
            <span className="hidden sm:inline">{full}</span>
          </button>
        ))}
      </div>
    ) : null;

  /**
   * Планшет и шире: «что показывать» — подписанный выбор из двух пилюль с текстом.
   * Внешне не похож на иконочный переключатель вида (плитка / список / карта) — не читается как дубль.
   */
  const groupChoiceWide = showGroupSwitch ? (
    <div className="hidden shrink-0 items-center gap-2 sm:flex" role="group" aria-label="Что показывать">
      <span className="text-[13px] text-muted-foreground">Показывать:</span>
      {(
        [
          [false, 'Жилые комплексы'],
          [true, 'Квартиры списком'],
        ] as const
      ).map(([flats, label]) => (
        <button
          key={label}
          type="button"
          aria-pressed={flatsMode === flats}
          onClick={() => setGroupFlats(flats)}
          className={cn(
            'h-8 whitespace-nowrap rounded-full border px-3 text-[13px] font-medium transition-colors',
            flatsMode === flats ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  ) : null;

  /**
   * Один переключатель вида: плитка / список / карта. На ≥1280 px «Карта» у ЖК — это карта
   * рядом со списком (раскладка запоминается), ниже — карта вместо списка.
   */
  const splitCapable = isWide && showBlocks && !housingEmpty;
  const viewSwitch = (
    <div className="hidden items-center gap-0.5 rounded-lg border border-border bg-card p-1 sm:flex" role="group" aria-label="Вид">
      {(
        [
          ['grid', LayoutGrid, 'Плитка'],
          ['list', List, 'Список'],
          ['map', Map, splitCapable ? 'Список + карта' : 'Карта'],
        ] as const
      ).map(([mode, Icon, title]) => {
        const pressed = splitCapable
          ? mode === 'map'
            ? splitActive || view === 'map'
            : !splitActive && view === mode
          : view === mode;
        return (
          <button
            key={mode}
            title={title}
            aria-label={title}
            aria-pressed={pressed}
            type="button"
            onClick={() => {
              if (!splitCapable) {
                handleViewChange(mode);
                return;
              }
              if (mode === 'map') {
                setLayoutPref('split');
                if (view === 'map') handleViewChange(lastListViewRef.current);
              } else {
                setLayoutPref('list');
                handleViewChange(mode);
              }
            }}
            className={cn('flex h-9 w-9 items-center justify-center rounded-md transition-colors', pressed ? 'bg-surface-soft text-foreground' : 'text-muted-foreground hover:text-foreground')}
          >
            <Icon className="h-4 w-4" />
          </button>
        );
      })}
    </div>
  );

  const sortOptions = (
    <SelectContent>
      <SelectItem value="price_asc">Сначала дешевле</SelectItem>
      <SelectItem value="price_desc">Сначала дороже</SelectItem>
      {showBlocks ? null : (
        <>
          <SelectItem value="area_asc">Площадь: меньше</SelectItem>
          <SelectItem value="area_desc">Площадь: больше</SelectItem>
        </>
      )}
      <SelectItem value="created_desc">Сначала новые</SelectItem>
      {showBlocks ? <SelectItem value="sales_start_asc">Старт продаж</SelectItem> : null}
      <SelectItem value="name_asc">По названию</SelectItem>
    </SelectContent>
  );
  const filtersButton = (className?: string) => (
    <button
      type="button"
      onClick={() => setShowMobileFilters(true)}
      className={cn(
        'relative inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 text-[14px] font-medium hover:bg-surface-soft lg:hidden',
        activeFilterCount > 0 && 'border-primary/50 text-primary',
        className,
      )}
    >
      <SlidersHorizontal className="h-4 w-4" aria-hidden />
      Фильтры
      {activeFilterCount ? (
        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground">{activeFilterCount}</span>
      ) : null}
    </button>
  );
  const saveSearchButton = (
    <SaveSearchButton
      filters={filters}
      regionId={regionId}
      geo={{
        geo_lat: geoLat ? Number(geoLat) : undefined,
        geo_lng: geoLng ? Number(geoLng) : undefined,
        geo_radius_m: geoRadius ? Number(geoRadius) : undefined,
        geo_polygon: geoPolygon ?? undefined,
        geo_preset: geoPreset ?? undefined,
      }}
    />
  );

  return (
    <div className="min-h-screen bg-background">
      <RedesignHeader />

      <div className="border-b border-border bg-card">
        <div className={cn('container-page py-3', splitActive && 'xl:max-w-none')}>
          <div className="flex items-center gap-2">
            <div ref={searchBoxRef} className="relative flex-1 lg:max-w-[640px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                type="search"
                aria-label="Поиск по каталогу"
                placeholder={narrowScreen ? 'ЖК или «2к до 8 млн»' : 'ЖК, улица или «2к до 8 млн»'}
                className={cn('h-11 pl-10', isSearchPending && 'border-focus')}
                value={filters.search}
                onChange={(e) => handleSearchInputChange(e.target.value)}
                onFocus={() => setSearchFocused(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setSearchFocused(false);
                    if (smartHint) handleFiltersChange(applySmartQuery(filters));
                  } else if (e.key === 'Escape') {
                    setSearchFocused(false);
                  }
                }}
                aria-busy={isSearchPending}
              />
              {hintsEnabled ? (
                <CatalogSearchHintsDropdown
                  hints={searchHints}
                  isLoading={searchHintsLoading && !searchHints}
                  className="absolute left-0 right-0 top-full z-[60] mt-2 max-h-[min(60vh,420px)] overflow-y-auto"
                  onPick={() => setSearchFocused(false)}
                  smart={
                    smartHint
                      ? {
                          label: smartHint,
                          onApply: () => {
                            setSearchFocused(false);
                            handleFiltersChange(applySmartQuery(filters));
                          },
                        }
                      : null
                  }
                />
              ) : null}
            </div>
            {/* С 1024 px вход в карту один — переключатель вида над выдачей (плюс «Карта» в шапке) */}
            <Link to={mapHref} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-[14px] font-medium hover:bg-surface-soft sm:px-4 lg:hidden">
              <MapPin className="h-4 w-4 text-primary" aria-hidden />
              <span className="hidden sm:inline">На карте</span>
              <span className="sr-only sm:hidden">На карте</span>
            </Link>
          </div>
          {(regionRows?.length ?? 0) > 1 ? (
            <RegionSelector regions={regionRows} selectedRegionId={regionId} onSelect={handleRegionSelect} className="mt-3 max-w-[900px]" />
          ) : regionRows === undefined ? (
            // Список городов ещё грузится: держим место под переключатель (44 px на телефоне, 36 px дальше), иначе каталог прыгает вниз (CLS)
            <div className="mt-3 h-11 sm:h-9" aria-hidden />
          ) : null}
        </div>
      </div>

      <main
        id="main"
        className={cn(
          'container-page pt-4 lg:py-6',
          // Телефон/планшет: под плавающей кнопкой карты остаётся место — последняя карточка не прячется
          mapToggleVisible ? 'pb-24' : 'pb-4',
          splitActive && 'xl:max-w-none',
        )}
      >
        <SessionResumeBanner className="mb-2" />
        <SavedSearchReminder className="mb-2" />

        <div className="mb-3 flex flex-col gap-3 lg:mb-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <h1 className="text-[22px] font-semibold leading-tight tracking-tight sm:text-[26px] lg:text-[32px]">{heading}</h1>
            <div className="mt-1 flex min-h-5 items-center justify-between gap-2">
              {foundLine ? (
                <p className="min-w-0 truncate text-[14px] text-muted-foreground tabular-nums" aria-live="polite">
                  {/* На телефоне без «Найдено» — строка делит место с сегментом «ЖК / Квартиры» */}
                  {foundLine.startsWith('Найдено ') ? (
                    <>
                      <span className="hidden sm:inline">Найдено </span>
                      {foundLine.slice('Найдено '.length)}
                    </>
                  ) : (
                    foundLine
                  )}
                </p>
              ) : <span />}
              {/* Телефон: «ЖК / Квартиры» — маленький сегмент в строке «Найдено», без отдельного ряда */}
              {groupSwitch('sm:hidden')}
            </div>
            {/* Высота строки занята заранее — список не сдвигается, когда приходят числа */}
            {isApartmentMode ? (
              <p className="mt-0.5 h-5 truncate text-[13px] leading-5 text-muted-foreground tabular-nums">
                {cityTotals ? (
                  <Link to="/novostroyki" className="underline-offset-2 hover:text-foreground hover:underline">
                    {cityTotals}
                  </Link>
                ) : null}
              </p>
            ) : null}
          </div>
          {/* С 640 px — ряд управления; на телефоне его заменяет липкая панель ниже */}
          <div className="hidden items-center gap-2 sm:flex">
            {saveSearchButton}
            {filtersButton()}
            <Select value={catalogSort} onValueChange={handleSortChange}>
              {/* У combobox имя берётся только из aria-label; в нём и видимый текст варианта (Lighthouse: button-name, label-in-name) */}
              <SelectTrigger
                className="h-11 min-w-0 flex-1 text-[14px] sm:w-[230px] sm:flex-none"
                aria-label={`Сортировка: ${CATALOG_SORT_LABELS[catalogSort] ?? ''}`.trim()}
              >
                <SelectValue placeholder="Сортировка" />
              </SelectTrigger>
              {sortOptions}
            </Select>
            {viewSwitch}
          </div>
        </div>

        {/*
         * Телефон: одна липкая строка под шапкой — «Фильтры», сортировка и комнаты чипами.
         * Остаётся под пальцем при прокрутке выдачи, как у агрегаторов; комнаты листаются вбок.
         */}
        <div className="sticky top-16 z-30 -mx-4 mb-3 flex items-center gap-2 bg-background/95 px-4 py-2 shadow-[0_1px_0_hsl(var(--border)/0.7)] backdrop-blur-md sm:hidden">
          {filtersButton('h-10 px-3')}
          <Select value={catalogSort} onValueChange={handleSortChange}>
            <SelectTrigger
              className="h-10 w-10 shrink-0 justify-center px-0 [&>svg:last-child]:hidden"
              aria-label={`Сортировка: ${CATALOG_SORT_LABELS[catalogSort] ?? ''}`.trim()}
            >
              <ArrowUpDown className="h-4 w-4" aria-hidden />
              <span className="sr-only">
                <SelectValue placeholder="Сортировка" />
              </span>
            </SelectTrigger>
            {sortOptions}
          </Select>
          <CatalogRoomCountChips
            filters={filters}
            regionId={regionId}
            onChange={handleFiltersChange}
            showCounts={!housing}
            className="chess-fade-x mx-0 min-w-0 flex-1 px-0 pr-6"
          />
        </div>
        {/* «Сохранить поиск» есть только у вошедших; гостю блок пустой и скрыт */}
        <div className="mb-3 empty:hidden sm:hidden">{saveSearchButton}</div>

        {showHousingTabs || showGroupSwitch ? (
          // Без табов типа на телефоне ряд пустой (сегмент «ЖК / Квартиры» стоит в строке «Найдено»)
          <div className={cn('mb-3 items-end justify-between gap-4', showHousingTabs ? 'flex' : 'hidden sm:flex')}>
            {showHousingTabs ? (
              <CatalogHousingTabs value={housing} onChange={handleHousingChange} className="min-w-0 flex-1 sm:flex-none" />
            ) : <span />}
            {groupChoiceWide}
          </div>
        ) : null}

        {/* «Все / Новостройки» без вторички — выбор без выбора: вкладки только когда вторичка есть */}
        {isApartmentMode && (hasSecondary || filters.marketType === 'secondary') && (
          <div className="mb-3 inline-flex rounded-lg bg-surface-soft p-1" role="tablist" aria-label="Рынок">
            {marketTabs.map((tab) => (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={filters.marketType === tab.value}
                onClick={() => handleFiltersChange({ ...filters, marketType: tab.value })}
                className={cn(
                  'h-9 rounded-md px-4 text-[14px] font-medium transition-colors',
                  filters.marketType === tab.value ? 'bg-card text-foreground shadow-card' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {showKindSwitcher && (
          <div className="mb-3 flex flex-wrap items-center gap-1.5" aria-label="Тип объекта">
            {objectKindLinks.map((x) => (
              <button
                key={x.type}
                type="button"
                aria-pressed={filters.objectType === x.type}
                onClick={() => {
                  if (x.type === filters.objectType) return;
                  handleFiltersChange(resetFiltersForObjectType(filters, x.type));
                }}
                className={cn(
                  'inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[14px] transition-colors',
                  filters.objectType === x.type ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:border-primary/40',
                )}
              >
                {x.label}
                <span className="tabular-nums opacity-70">{x.count.toLocaleString('ru-RU')}</span>
              </button>
            ))}
          </div>
        )}

        {/* Комнаты и подборки на телефоне — в панели «Фильтры»: первая карточка видна без прокрутки */}
        <div className="hidden sm:block">
          <CatalogRoomCountChips
            filters={filters}
            regionId={regionId}
            onChange={handleFiltersChange}
            // API объявлений не знает тип жилья — числа по комнатам с ним были бы неправдой
            showCounts={!housing}
            // С 1024 px комнатность есть в боковой панели — сверху не дублируем
            className="mb-2 lg:hidden"
          />
          <CatalogFilterPresets filters={filters} onChange={handleFiltersChange} showNewBuildPresets={showBlocks} className="mb-2" />
        </div>
        <CatalogActiveFilterChips filters={filters} onChange={handleFiltersChange} className="mb-3" />

        {!regionId && !regionLoading && <p className="mb-4 text-sm text-muted-foreground">Каталог временно недоступен.</p>}

        <div className="flex gap-6">
          <aside className="hidden w-[272px] shrink-0 lg:block" aria-label="Фильтры">
            <div className="sticky top-24 rounded-card border border-border bg-card px-4 py-2">
              <FilterSidebar {...sidebarProps} showObjectTypeSwitcher={false} />
            </div>
          </aside>

          <div
            id="catalog-results"
            className={cn('min-w-0 flex-1 scroll-mt-20 transition-opacity', refreshing && 'opacity-60')}
            aria-busy={refreshing || loading}
          >
            <h2 className="sr-only">Результаты поиска</h2>
            {loadError && (
              <div className="mb-4 flex flex-col items-start gap-3 rounded-card border border-destructive/20 bg-destructive/5 p-4 sm:flex-row sm:items-center">
                <AlertCircle className="h-5 w-5 shrink-0 text-destructive" aria-hidden />
                <p className="flex-1 text-[14px] text-foreground">Не удалось загрузить каталог. Проверьте соединение и попробуйте ещё раз.</p>
                <Button variant="secondary" size="sm" onClick={() => void (showBlocks ? blocksInfinite.refetch() : listingsInfinite.refetch())}>
                  Повторить
                </Button>
              </div>
            )}
            {/* Только если просили ЖК, а их нет: при выборе «Квартиры» пояснение было бы неправдой */}
            {apartmentsAsListings && useBlocksCatalog && (
              <div className="mb-4 flex items-start gap-2 rounded-card border border-border bg-surface-soft px-4 py-3 text-[14px] text-foreground">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                <span>Жилых комплексов здесь пока нет — показываем отдельные квартиры.</span>
              </div>
            )}
            {loading && totalShown === 0 && view !== 'map' && <CardGridSkeleton count={6} variant={view === 'list' ? 'list' : 'grid'} />}
            {view === 'grid' && !(loading && totalShown === 0) && (
              <div
                className={cn(
                  'grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2',
                  splitActive ? 'xl:grid-cols-1 min-[1680px]:grid-cols-2' : 'xl:grid-cols-3 2xl:grid-cols-4',
                )}
              >
                {showBlocks
                  ? filtered.map((c, index) => renderComplex(c, index, 'grid'))
                  : listingRows.map((l) => <ListingCard key={l.id} listing={l} />)}
              </div>
            )}
            {view === 'list' && !(loading && totalShown === 0) && (
              <div className="space-y-3">
                {showBlocks
                  ? filtered.map((c, index) => renderComplex(c, index, 'list'))
                  : listingRows.map((l) => <ListingCard key={l.id} listing={l} variant="list" />)}
              </div>
            )}
            {view === 'map' && showBlocks && !housingEmpty && (
              <div className="relative h-[calc(100dvh-220px)] min-h-[400px]">
                <LazyMapSearch
                  complexes={mapComplexes}
                  regionId={regionId}
                  regionCenter={regionCenter}
                  activeSlug={mapActive}
                  onSelect={setMapActive}
                  onShowList={() => handleViewChange(lastListViewRef.current)}
                  compact
                  useViewportApi={false}
                />
                {allCitiesHref ? <AllCitiesMapLink href={allCitiesHref} /> : null}
              </div>
            )}
            {view === 'map' && !showBlocks && (() => {
              const mapData = listingsMapQuery.data?.data ?? listingRows;
              const useApproximateCoords = filters.objectType === 'apartments' && filters.marketType === 'secondary';
              const mapItems: ListingMapItem[] = mapData
                .map((l, index) => {
                  const fallback = useApproximateCoords ? fallbackCoords(regionCenter, index) : null;
                  const lat = l.lat ?? fallback?.[0] ?? null;
                  const lng = l.lng ?? fallback?.[1] ?? null;
                  if (lat == null || lng == null) return null;
                  return {
                    id: l.id,
                    lat,
                    lng,
                    price: l.price,
                    title: l.title ?? null,
                    kind: l.kind,
                    address: l.address ?? null,
                    photoUrl: getListingCardPhoto(l),
                  };
                })
                .filter((l): l is ListingMapItem => l != null);
              if (mapItems.length === 0) {
                return (
                  <div className="h-[calc(100dvh-220px)] min-h-[400px] flex flex-col items-center justify-center gap-3 text-sm text-muted-foreground border border-dashed border-border rounded-card p-6 text-center">
                    <MapPin className="h-6 w-6 text-muted-foreground" aria-hidden />
                    <p className="font-medium text-foreground">Нет объектов с координатами для отображения на карте</p>
                    <button onClick={() => handleViewChange('grid')} className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 transition-colors">
                      Показать плиткой
                    </button>
                  </div>
                );
              }
              return (
                <div className="h-[calc(100dvh-220px)] min-h-[400px]">
                  <ListingsMapSearch
                    listings={mapItems}
                    regionId={regionId}
                    regionCenter={regionCenter}
                    activeId={mapActiveListing}
                    onSelect={setMapActiveListing}
                    compact
                  />
                </div>
              );
            })()}
            {view !== 'map' && totalShown > 0 && (
              <div className="flex flex-col items-center gap-2 mt-8">
                {hasMore ? (
                  <Button
                    variant="secondary"
                    className="min-w-[220px]"
                    disabled={fetchingMore}
                    onClick={fetchNext}
                  >
                    {fetchingMore ? 'Загрузка…' : 'Показать ещё'}
                  </Button>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  Показано {totalShown}
                  {totalRemote != null ? ` из ${totalRemote}` : ''}
                </p>
              </div>
            )}
            {housingEmpty && housing ? (
              <CatalogHousingEmpty housing={housing} regionName={regionName} onShowAll={() => handleHousingChange(null)} />
            ) : null}
            {!housingEmpty && !loading && totalShown === 0 && view !== 'map' && (
              <div className="text-center py-16">
                <div className="w-14 h-14 rounded-full bg-surface-soft flex items-center justify-center mx-auto mb-3">
                  <SearchX className="w-6 h-6 text-muted-foreground" aria-hidden />
                </div>
                <p className="text-foreground text-[17px] font-semibold mb-1">Ничего не нашлось</p>
                <p className="text-muted-foreground text-[14px] mb-4">
                  Попробуйте расширить цену или убрать часть фильтров
                </p>
                <Button variant="outline" size="sm" onClick={handleResetFilters}>
                  Сбросить фильтры
                </Button>
                {objectKindLinks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 justify-center">
                    {objectKindLinks
                      .filter((x) => x.type !== filters.objectType)
                      .map((x) => (
                        <button
                          key={x.type}
                          type="button"
                          onClick={() => handleFiltersChange({
                            ...defaultFilters,
                            objectType: x.type,
                            search: filters.search,
                            priceMin: filters.priceMin,
                            priceMax: filters.priceMax,
                          })}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border border-primary text-primary hover:bg-primary/10"
                        >
                          Открыть «{x.label}» ({x.count})
                        </button>
                      ))}
                  </div>
                )}
              </div>
            )}

            <CatalogLandingPanel
              regionId={regionId}
              regionName={regionName}
              landing={catalogLanding}
            />
          </div>

          {splitActive ? (
            <CatalogMapPanel
              complexes={mapComplexes}
              total={blocksMapQuery.data?.meta.total ?? null}
              regionId={regionId}
              regionCenter={regionCenter}
              activeSlug={mapActive}
              highlightSlug={hoverSlug}
              onSelect={setMapActive}
              onShowList={() => setLayoutPref('list')}
              allCitiesHref={allCitiesHref}
            />
          ) : null}
        </div>
      </main>

      {/* Телефон и планшет: карта вместо списка одной кнопкой. С 1024 px — переключатель вида; пока открыт cookie-баннер, кнопку прячем */}
      {mapToggleVisible && !cookieBannerOpen ? (
        <button
          type="button"
          onClick={() => {
            handleViewChange(view === 'map' ? lastListViewRef.current : 'map');
            // Над выдачей на телефоне много фильтров — сразу показываем саму карту/список
            requestAnimationFrame(() => document.getElementById('catalog-results')?.scrollIntoView({ block: 'start' }));
          }}
          aria-pressed={view === 'map'}
          aria-hidden={fabHidden && view !== 'map' ? true : undefined}
          tabIndex={fabHidden && view !== 'map' ? -1 : undefined}
          className={cn(
            'fixed bottom-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom)+20px)] left-1/2 z-40 inline-flex h-11 -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-graphite px-5 text-[15px] font-medium text-white shadow-raised transition-[transform,opacity,background-color] duration-200 hover:bg-graphite/90 lg:hidden',
            // При прокрутке вниз уезжает, чтобы не закрывать цены; на карте видна всегда
            fabHidden && view !== 'map' && 'pointer-events-none translate-y-[calc(100%+var(--mobile-nav-h)+40px)] opacity-0',
          )}
        >
          {view === 'map' ? <List className="h-4 w-4" aria-hidden /> : <MapPin className="h-4 w-4" aria-hidden />}
          {view === 'map' ? 'Показать списком' : 'Показать на карте'}
        </button>
      ) : null}

      <Sheet open={showMobileFilters} onOpenChange={setShowMobileFilters}>
        <SheetContent side="bottom" className="flex max-h-[92svh] flex-col rounded-t-sheet p-0">
          <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-border" aria-hidden />
          <SheetHeader className="shrink-0 px-4 pb-1 pt-2 text-left">
            <SheetTitle>Фильтры</SheetTitle>
            <SheetDescription className="sr-only">Параметры поиска по каталогу</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
            {/* Телефон: быстрые подборки живут здесь, а не над выдачей (комнаты — в фильтрах ниже) */}
            <div className="sm:hidden">
              <CatalogFilterPresets filters={filters} onChange={handleFiltersChange} showNewBuildPresets={showBlocks} className="mb-1 mt-1" />
            </div>
            {/* Типы и рынок выбираются над выдачей — там только те, где есть объекты */}
            <FilterSidebar {...sidebarProps} showObjectTypeSwitcher={false} />
          </div>
          <div className="flex shrink-0 gap-2 border-t border-border bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Button variant="secondary" onClick={handleResetFilters}>
              Сбросить
            </Button>
            <Button className="flex-1" onClick={() => setShowMobileFilters(false)}>
              {loading || refreshing || totalRemote == null ? 'Показать объекты' : `Показать ${totalRemote.toLocaleString('ru-RU')}`}
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      <CompareSessionChip />
      <FooterSection reserveMobileNav />
    </div>
  );
};

export default RedesignCatalog;
