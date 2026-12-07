import { formatArea } from '@/redesign/lib/listing-format';
import { useParams, Link, useLocation, Navigate } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  MapPin,
  Heart,
  Share2,
  FileText,
} from 'lucide-react';
import RedesignHeader from '@/redesign/components/RedesignHeader';
import FooterSection from '@/components/FooterSection';
import LeadForm from '@/shared/components/LeadForm';
import ConversionCTABar from '@/redesign/components/ConversionCTABar';
import ConsultationFlow from '@/redesign/components/ConsultationFlow';
import ConversionDebugOverlay from '@/redesign/components/ConversionDebugOverlay';
import { CONVERSION_CTA, type ConsultationContext } from '@/redesign/lib/conversion-cta';
import { prefersReducedMotion } from '@/redesign/lib/map-sidebar-scroll-utils';
import ApartmentMediaGallery from '@/redesign/components/ApartmentMediaGallery';
import ApartmentPriceTrust from '@/redesign/components/ApartmentPriceTrust';
import ApartmentCharacteristics from '@/redesign/components/ApartmentCharacteristics';
import ComplexAnchorNav, { type ComplexSection } from '@/redesign/components/ComplexAnchorNav';
import ApartmentSameLayout from '@/redesign/components/ApartmentSameLayout';
import type { ApiListingCardRow } from '@/redesign/components/ListingCard';
import { apiGet, apiGetOrNull } from '@/lib/api';
import {
  buildApartmentFacts,
  buildApartmentSubtitle,
  pickPriceNeighbors,
  pickSameLayoutPeers,
  priceNeighborWindow,
  resolveBuildingDeadline,
  type BlockBuildingRef,
  type LayoutPeerRow,
} from '@/redesign/lib/apartment-page-facts';
import { mapListingDetailToApartmentPage, type ApiListingDetail } from '@/redesign/lib/listing-page-from-api';
import { formatDisplayPrice, isPriceFallbackText, PRICE_ON_REQUEST_CLASS } from '@/redesign/lib/display-price';
import { cn } from '@/lib/utils';
import { useFavorites } from '@/shared/hooks/useFavorites';
import { shareCurrentPage } from '@/lib/share-page';
import { useEntitySeoMeta, useNoIndex } from '@/shared/hooks/useEntitySeoMeta';
import { useYandexMapsReady } from '@/shared/hooks/useYandexMapsReady';
import { useInViewOnce } from '@/shared/hooks/useInViewOnce';
import { buildCatalogFilterUrl } from '@/redesign/lib/catalog-filter-links';
import { useDefaultRegionId } from '@/redesign/hooks/useDefaultRegionId';
import { useSiteBrand } from '@/redesign/hooks/useSiteBrand';
import Reveal from '@/shared/components/Reveal';
import { apartmentSeo } from '@/shared/seo/structured-seo';

const SEO_SITE_URL = (import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined)?.replace(/\/+$/, '') || 'https://yugaktsent.neeklo.ru';
import RelatedListingsCarousel from '@/discovery/components/RelatedListingsCarousel';
import CompareSessionChip from '@/shared/components/CompareSessionChip';
import { recordBrowseHistory } from '@/shared/lib/record-browse-history';
import { listingHref } from '@/shared/lib/browse-history-local';
import { ObjectPageSkeleton, PageLoadError, PageNotFound } from '@/redesign/components/PageLoadState';
import { ApiError } from '@/lib/api';

function parseNumericListingId(id: string | undefined): number | null {
  if (!id) return null;
  const n = Number.parseInt(id, 10);
  if (!Number.isFinite(n) || String(n) !== id) return null;
  return n;
}

declare global {
  interface Window { ymaps: any; }
}

type PriceNeighborApiRow = ApiListingCardRow & { blockId?: number | null };

/** Сколько строк просим у API на каждую сторону от цены: хватает на 8 карточек из разных ЖК */
const PRICE_NEIGHBOR_PAGE = 100;

function isValidImageSrc(src?: string | null): src is string {
  return Boolean(src && !src.endsWith('/placeholder.svg'));
}

function sectionHeading(title: string, subtitle?: string) {
  return (
    <div className="mb-4">
      <h2 className="text-lg sm:text-xl font-bold">{title}</h2>
      {subtitle ? <p className="text-sm text-muted-foreground mt-1">{subtitle}</p> : null}
    </div>
  );
}

const RedesignApartment = () => {
  const { id: idParam } = useParams<{ id: string }>();
  const location = useLocation();
  const { isListingFavorite, toggleListing } = useFavorites();
  const { data: defaultRegionId } = useDefaultRegionId();
  const { shortName } = useSiteBrand();
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInView = useInViewOnce(mapRef);
  const { ready: ymapsReady } = useYandexMapsReady({ enabled: mapInView });
  const mapInstanceRef = useRef<any>(null);
  const mapInitializedRef = useRef(false);
  const [activeSection, setActiveSection] = useState('');
  const [consultOpen, setConsultOpen] = useState(false);
  const [consultContext, setConsultContext] = useState<ConsultationContext | null>(null);
  const listingId = parseNumericListingId(idParam);

  /** Объекты живут только в API: выдуманных подстановок больше нет. */
  const mockResult = null;

  const listingQuery = useQuery({
    queryKey: ['listing', 'detail', listingId],
    queryFn: () => apiGet<ApiListingDetail>(`/listings/${listingId}`),
    enabled: listingId != null,
    retry: false,
  });

  const apiPage = useMemo(() => {
    if (!listingQuery.data) return null;
    return mapListingDetailToApartmentPage(listingQuery.data);
  }, [listingQuery.data]);

  const blockId = listingQuery.data?.blockId ?? listingQuery.data?.block?.id ?? null;

  const complexSlug = listingQuery.data?.block?.slug ?? null;
  const rawApartment = listingQuery.data?.apartment ?? null;
  const aptRooms = apiPage?.apartment.rooms;
  const aptArea = apiPage?.apartment.area ?? 0;
  const aptPrice = apiPage?.apartment.price ?? 0;

  /** Корпуса ЖК со сроками сдачи (тот же ключ кэша, что и на странице ЖК) */
  const blockQuery = useQuery({
    queryKey: ['block', 'slug', complexSlug],
    queryFn: () =>
      apiGetOrNull<{ buildings?: BlockBuildingRef[] }>(`/blocks/${encodeURIComponent(complexSlug || '')}`),
    enabled: Boolean(complexSlug),
    staleTime: 600_000,
  });
  const blockBuildings = (blockQuery.data as { buildings?: BlockBuildingRef[] } | null | undefined)?.buildings ?? null;

  /** Факты квартиры только из настоящих полей источника: корпус/секция, срок, кухня, отделка */
  const facts = useMemo(() => {
    if (!rawApartment) return null;
    const deadline = resolveBuildingDeadline({
      apartmentDeadline: rawApartment.buildingDeadline ?? null,
      buildingId: listingQuery.data?.buildingId ?? null,
      buildingName: listingQuery.data?.building?.name ?? rawApartment.buildingName ?? null,
      buildings: blockBuildings,
    });
    return buildApartmentFacts({
      apartment: rawApartment,
      buildingName: listingQuery.data?.building?.name ?? null,
      deadline,
    });
  }, [rawApartment, blockBuildings, listingQuery.data?.buildingId, listingQuery.data?.building?.name]);

  /**
   * «Та же планировка на других этажах»: API уже отбирает по ЖК, комнатности и площади,
   * поэтому грузим только квартиры этого ЖК с той же комнатностью и площадью ±0,5 м².
   */
  const sameLayoutQuery = useQuery({
    queryKey: ['listings', 'same-layout', blockId, aptRooms, aptArea],
    queryFn: async () => {
      type Page = { data: LayoutPeerRow[]; meta?: { total_pages?: number } };
      const url =
        `/listings?block_id=${blockId}&kind=APARTMENT&status=ACTIVE&rooms=${aptRooms}` +
        `&area_total_min=${Math.max(0, aptArea - 0.5).toFixed(2)}&area_total_max=${(aptArea + 0.5).toFixed(2)}` +
        `&per_page=100&sort=floor_asc`;
      const first = await apiGet<Page>(url);
      // В больших ЖК подходящих по площади бывает чуть больше сотни — берём не больше двух страниц
      if ((first.meta?.total_pages ?? 1) < 2) return first;
      const second = await apiGet<Page>(`${url}&page=2`);
      return { data: [...(first.data ?? []), ...(second.data ?? [])] };
    },
    enabled: Boolean(apiPage && blockId != null && listingId != null && aptRooms != null && aptArea > 0),
    staleTime: 60_000,
  });

  const sameLayoutPeers = useMemo(() => {
    if (!apiPage || listingId == null || !sameLayoutQuery.data) return [];
    return pickSameLayoutPeers({
      currentId: listingId,
      area: apiPage.apartment.area,
      planUrl: rawApartment?.planUrl ?? null,
      price: apiPage.apartment.price > 0 ? apiPage.apartment.price : null,
      rows: sameLayoutQuery.data.data,
      buildings: blockBuildings,
      korpus: facts?.korpus ?? null,
    });
  }, [apiPage, listingId, sameLayoutQuery.data, rawApartment?.planUrl, blockBuildings, facts?.korpus]);

  /**
   * «Похожие по цене» в других ЖК: та же комнатность, цена ±20 %, площадь ±15 %.
   * Два запроса — ближайшие дешевле и ближайшие дороже, — затем отбор на клиенте
   * (без текущего ЖК, без дублей ЖК + комнатность + площадь).
   */
  const regionIdOfListing = (listingQuery.data as { regionId?: number | null } | undefined)?.regionId ?? null;
  const priceNeighborsFn = useCallback(async () => {
    if (listingId == null || aptRooms == null || aptPrice <= 0 || aptArea <= 0) return { data: [] };
    const w = priceNeighborWindow(aptPrice, aptArea);
    const base =
      `/listings?kind=APARTMENT&status=ACTIVE&rooms=${aptRooms}` +
      (regionIdOfListing != null ? `&region_id=${regionIdOfListing}` : '') +
      `&area_total_min=${w.areaMin}&area_total_max=${w.areaMax}&per_page=${PRICE_NEIGHBOR_PAGE}`;
    const [cheaper, pricier] = await Promise.all([
      apiGet<{ data: PriceNeighborApiRow[] }>(`${base}&price_min=${w.priceMin}&price_max=${Math.round(aptPrice)}&sort=price_desc`),
      apiGet<{ data: PriceNeighborApiRow[] }>(`${base}&price_min=${Math.round(aptPrice)}&price_max=${w.priceMax}&sort=price_asc`),
    ]);
    return {
      data: pickPriceNeighbors({
        rows: [...(cheaper.data ?? []), ...(pricier.data ?? [])],
        currentId: listingId,
        currentBlockId: blockId,
        rooms: aptRooms,
        price: aptPrice,
        area: aptArea,
        limit: 8,
        // В Анапе в окне цены обычно 3–5 других ЖК: до 4 разных планировок от каждого
        perBlock: 4,
      }),
    };
  }, [listingId, aptRooms, aptPrice, aptArea, regionIdOfListing, blockId]);

  const apt = mockResult?.apartment ?? apiPage?.apartment;
  const complex = mockResult?.complex ?? apiPage?.complex;
  const building = mockResult?.building ?? apiPage?.building;

  const mediaImages = useMemo(() => {
    const fromListing =
      listingQuery.data && Array.isArray((listingQuery.data as ApiListingDetail & { mediaFiles?: { url?: string }[] }).mediaFiles)
        ? ((listingQuery.data as ApiListingDetail & { mediaFiles?: { url?: string | null }[] }).mediaFiles ?? [])
            .map((file) => file.url)
            .filter((url): url is string => isValidImageSrc(url))
        : [];
    const fromApartment = apt?.galleryImages?.filter(isValidImageSrc) ?? [];
    return Array.from(new Set([...fromApartment, ...fromListing]));
  }, [apt?.galleryImages, listingQuery.data]);

  const entitySeo = useMemo(() => {
    if (!apt) return null;
    const detail = listingQuery.data as (ApiListingDetail & { region?: { name?: string | null } | null; block?: { name?: string | null; slug?: string | null } | null; building?: { name?: string | null } | null; apartment?: { buildingName?: string | null } | null }) | undefined;
    const path = listingId != null ? `/apartment/${listingId}` : location.pathname;
    const seo = apartmentSeo({
      id: listingId ?? apt.id,
      rooms: Number.isFinite(apt.rooms) ? apt.rooms : null,
      area: apt.area || null,
      floor: apt.floor || null,
      floorsTotal: apt.totalFloors || null,
      price: apt.price || null,
      complexName: complex?.name ?? detail?.block?.name ?? null,
      complexSlug: detail?.block?.slug ?? complex?.slug ?? null,
      // Порядок как в scripts/prerender-seo.mjs — title в HTML и после загрузки совпадает
      building: detail?.apartment?.buildingName || detail?.building?.name || apt.buildingName || null,
      city: detail?.region?.name ?? null,
      image: mediaImages[0] ?? (isValidImageSrc(apt.planImage) ? apt.planImage : null),
      siteUrl: SEO_SITE_URL,
      brand: shortName,
    });
    return {
      title: seo.title,
      description: seo.description,
      pathname: path,
      imageUrl: mediaImages[0] ?? null,
      jsonLd: seo.jsonLd,
    };
  }, [apt, complex, listingId, listingQuery.data, location.pathname, mediaImages, shortName]);
  useEntitySeoMeta(entitySeo);

  const loading = listingId != null && listingQuery.isPending;
  const apiFailed = listingId != null && (listingQuery.isError || (listingQuery.isFetched && !apiPage));
  useNoIndex(apiFailed);

  const fetchedKind = listingQuery.data?.kind;
  const fetchedHasBlock = !!listingQuery.data?.block;

  const navSections = useMemo((): ComplexSection[] => {
    if (!apt) return [];
    const s: ComplexSection[] = [
      { id: 'gallery', label: 'Планировка' },
      { id: 'characteristics', label: 'Характеристики' },
      { id: 'description', label: 'Описание' },
    ];
    if (sameLayoutPeers.length > 0) s.push({ id: 'same-layout', label: 'Та же планировка' });
    s.push({ id: 'lead', label: 'Заявка' });
    return s;
  }, [apt, sameLayoutPeers.length]);

  const initMap = useCallback(() => {
    if (!ymapsReady || !complex || mapInstanceRef.current || !mapRef.current || !window.ymaps) return;
    window.ymaps.ready(() => {
      if (!mapRef.current || mapInstanceRef.current) return;
      const map = new window.ymaps.Map(mapRef.current, {
        center: complex.coords,
        zoom: 15,
        controls: ['zoomControl'],
      });
      map.geoObjects.add(
        new window.ymaps.Placemark(
          complex.coords,
          {
            balloonContentHeader: `<strong>${complex.name}</strong>`,
            balloonContentBody: `<div>${complex.address}</div>`,
          },
          { preset: 'islands#blueCircleDotIcon' },
        ),
      );
      mapInstanceRef.current = map;
      mapInitializedRef.current = true;
    });
  }, [ymapsReady, complex]);

  const scrollToSection = useCallback(
    (id: string) => {
      setActiveSection(id);
      document.getElementById(id)?.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'start',
      });
      if (id === 'map') window.setTimeout(() => initMap(), 150);
    },
    [initMap],
  );

  useEffect(() => {
    if (!navSections.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible[0]?.target.id) setActiveSection(visible[0].target.id);
      },
      { rootMargin: '-20% 0px -55% 0px', threshold: [0, 0.25, 0.5] },
    );
    navSections.forEach(({ id }) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [navSections, apt?.id]);

  useEffect(() => {
    if (!complex) return;
    const el = document.getElementById('map');
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) initMap();
      },
      { threshold: 0.1 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [complex, initMap]);

  useEffect(() => {
    if (listingId == null || !apt || !complex) return;
    const title = `${complex.name} · ${formatArea(apt.area)}`;
    void recordBrowseHistory(
      'LISTING',
      listingId,
      title,
      listingHref(listingId, 'APARTMENT', complex.slug),
    );
  }, [listingId, apt?.id, apt?.area, complex?.name, complex?.slug]);

  useEffect(() => {
    mapInstanceRef.current?.destroy?.();
    mapInstanceRef.current = null;
    mapInitializedRef.current = false;
  }, [complex?.coords[0], complex?.coords[1]]);

  const shouldRedirectToListing =
    listingId != null &&
    listingQuery.isFetched &&
    listingQuery.data &&
    (fetchedKind !== 'APARTMENT' || !fetchedHasBlock);

  if (shouldRedirectToListing) {
    return <Navigate to={`/listing/${listingId}`} replace />;
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <RedesignHeader mobileTabBar={false} />
        <ObjectPageSkeleton label="Загружаем квартиру" />
      </div>
    );
  }

  // Сбой сети/сервера (не 404) — предлагаем повторить, а не «Квартира не найдена»
  const loadFailed =
    listingQuery.isError && !(listingQuery.error instanceof ApiError && listingQuery.error.status === 404);
  if (loadFailed) {
    return (
      <div className="min-h-screen bg-background">
        <RedesignHeader mobileTabBar={false} />
        <PageLoadError onRetry={() => void listingQuery.refetch()} retrying={listingQuery.isFetching} />
      </div>
    );
  }

  if (apiFailed || !apt || !complex || !building) {
    return (
      <div className="min-h-screen bg-background">
        <RedesignHeader mobileTabBar={false} />
        <PageNotFound title="Квартира не найдена" text="Возможно, она уже продана или ссылка устарела. Похожие варианты — в каталоге." />
      </div>
    );
  }

  /** ЖК — апарт-отель (housingType из блока в ответе /listings/:id): «апартаменты» вместо «квартир» */
  const isAparthotel = (listingQuery.data?.block as { housingType?: string | null } | null | undefined)?.housingType === 'aparthotel';
  const roomLabel = apt.rooms === 0 ? 'Студия' : `${apt.rooms}-комнатная`;
  /** Заголовок объекта: у апарт-отеля — «Апартаменты, 41,4 м²»; комнатность остаётся в характеристиках */
  const titleLabel = isAparthotel ? 'Апартаменты' : roomLabel;
  const unitsWord = isAparthotel ? 'апартаменты' : 'квартиры';
  /** «№196 · Литер 16.1 · секция 3 · 12 этаж из 12 · сдача 2 кв. 2027» — только из имеющихся данных */
  const subtitle = facts ? buildApartmentSubtitle(facts) : '';
  const kitchenReal = facts ? facts.kitchenArea : apt.kitchenArea > 0 ? apt.kitchenArea : null;
  const finishingReal = facts?.finishingName ?? apt.finishing;
  /** Без настоящих координат ЖК карту рисовать нечем — прячем и кнопку, и саму карту */
  const hasCoords = complex.hasCoords === true;
  const hasAddress = Boolean(complex.address?.trim() && complex.address !== '—');
  const isSold = apt.status === 'sold';
  const isReserved = apt.status === 'reserved';

  const listingLiked = listingId != null && isListingFavorite(listingId);

  const handleListingFavorite = (e: React.MouseEvent) => {
    e.preventDefault();
    if (listingId == null) return;
    // Гостю — в localStorage, без входа (ТЗ v3, 4.1)
    void toggleListing(listingId);
  };

  const handleShare = (e: React.MouseEvent) => {
    e.preventDefault();
    void shareCurrentPage({ title: `${complex.name} · ${roomLabel}` });
  };

  const baseConsultContext: ConsultationContext = {
    surface: 'apartment',
    source: `apartment:${apt.id}`,
    blockId: blockId ?? undefined,
    listingId: listingId ?? undefined,
    sold: isSold,
    requestType: isSold ? 'CONSULTATION' : 'CONSULTATION',
    contextFooter: `${roomLabel}, ${formatArea(apt.area)} · ${complex.name}`,
  };

  const regionId = defaultRegionId ?? null;
  const districtCatalogUrl =
    regionId && complex.district && complex.district !== '—'
      ? buildCatalogFilterUrl(regionId, { district: complex.district })
      : null;
  const catalogUrl = regionId ? buildCatalogFilterUrl(regionId) : '/catalog';

  const openConsultation = (ctx: ConsultationContext) => {
    setConsultContext(ctx);
    setConsultOpen(true);
  };


  return (
    <div className="min-h-screen bg-background">
      <RedesignHeader mobileTabBar={false} />

      <main id="main" className="max-w-[1400px] mx-auto px-4 py-4 sm:py-6">
        <nav aria-label="Хлебные крошки" className="mb-4 flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-[13px] text-muted-foreground sm:text-sm">
          <Link to="/" className="inline-flex min-h-8 items-center hover:text-foreground">Главная</Link>
          <span>/</span>
          <Link to={catalogUrl} className="inline-flex min-h-8 items-center hover:text-foreground">Новостройки</Link>
          {districtCatalogUrl ? (
            <>
              <span className="hidden sm:inline">/</span>
              <Link to={districtCatalogUrl} className="hidden min-h-8 items-center truncate hover:text-foreground sm:inline-flex">
                {complex.district}
              </Link>
            </>
          ) : null}
          <span>/</span>
          <Link to={`/complex/${complex.slug}`} className="inline-flex min-h-8 items-center truncate max-w-[140px] hover:text-foreground sm:max-w-none">
            {complex.name}
          </Link>
          {/* Текущая страница — в заголовке карточки; на телефоне крошки в одну строку */}
          <span className="hidden sm:inline">/</span>
          <span className="hidden truncate font-medium text-foreground sm:inline">
            {titleLabel}, {formatArea(apt.area)}
          </span>
        </nav>

        {isSold || isReserved ? (
          <div
            className={cn(
              'mb-4 rounded-xl border px-4 py-3 text-sm',
              isSold ? 'border-muted bg-muted/40 text-muted-foreground' : 'border-warning/30 bg-warning-soft text-warning',
            )}
          >
            {isSold
              ? 'Эта квартира продана. Вы можете посмотреть похожие предложения ниже.'
              : 'Квартира в брони. Оставьте заявку, и менеджер уточнит актуальность.'}
          </div>
        ) : null}

        {/*
          С ПК: слева планировка, меню разделов и всё описание, справа — карточка с ценой и кнопками.
          Карточка липнет под шапкой, пока листают левую колонку, и останавливается перед «Похожими» и заявкой.
          На телефоне порядок прежний: планировка → карточка → разделы.
        */}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-x-5 lg:gap-y-0 xl:grid-cols-[minmax(0,1fr)_420px]">
          <div className="min-w-0 lg:col-start-1 lg:row-start-1 lg:h-[clamp(460px,calc(100vh-190px),680px)]">
            <ApartmentMediaGallery
              planSrc={apt.planImage}
              finishingSrc={apt.finishingImage}
              gallerySrcs={mediaImages}
              title={`${titleLabel}, ${formatArea(apt.area)}`}
            />
          </div>
          {/* p-2/-m-2 — чтобы прокрутка на низких экранах не срезала тень карточки */}
          <aside
            aria-label="Цена и запись на просмотр"
            className="min-w-0 lg:sticky lg:top-20 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:-m-2 lg:max-h-[calc(100vh-88px)] lg:self-start lg:overflow-y-auto lg:overscroll-contain lg:p-2 lg:scrollbar-hide"
          >
            <ApartmentPriceTrust
              apartment={apt}
              complexName={complex.name}
              complexSlug={complex.slug}
              buildingName={building.name}
              address={complex.address}
              roomLabel={titleLabel}
              deadline={facts?.deadline ?? building.deadline}
              subtitle={subtitle}
              kitchenArea={facts ? facts.kitchenArea : undefined}
              finishingName={facts?.finishingName ?? null}
              updatedAt={listingQuery.data?.updatedAt ?? null}
              actions={[
                {
                  key: 'fav',
                  icon: <Heart className={cn('w-4 h-4', listingLiked && 'fill-destructive text-destructive')} />,
                  label: listingLiked ? 'В избранном' : 'В избранное',
                  disabled: listingId == null,
                  active: listingLiked,
                  onClick: handleListingFavorite as unknown as () => void,
                },
                {
                  key: 'pdf',
                  icon: <FileText className="w-4 h-4" />,
                  label: 'Презентация PDF',
                  href: listingId != null ? `/presentation/listing/${listingId}` : `/presentation/${complex.slug}`,
                },
                {
                  key: 'share',
                  icon: <Share2 className="w-4 h-4" />,
                  label: 'Поделиться',
                  onClick: handleShare as unknown as () => void,
                },
              ]}
              cta={
                <ConversionCTABar
                  layout="stack"
                  context={baseConsultContext}
                  onConsultation={openConsultation}
                  consultationLabel={isSold ? CONVERSION_CTA.consultation : CONVERSION_CTA.viewing}
                />
              }
            />
          </aside>

          <div className="min-w-0 lg:col-start-1 lg:row-start-2">
            {/* Без обёртки: sticky держится в пределах всей левой колонки.
                Цена и кнопка уже в липкой карточке справа — в меню разделов их не дублируем */}
            <ComplexAnchorNav
              sections={navSections}
              activeId={activeSection || navSections[0]?.id || ''}
              onNavigate={scrollToSection}
              className="mt-2 mb-8 lg:mt-6"
            />

            <div className="space-y-12 sm:space-y-14">
              <Reveal>
                <ApartmentCharacteristics
                  apartment={apt}
                  building={building}
                  complex={complex}
                  roomLabel={roomLabel}
                  facts={facts}
                />
              </Reveal>

              {/* Описание и карта рядом — как «О комплексе» на странице ЖК */}
              <Reveal as="section" id="description" className="scroll-mt-36">
                {sectionHeading(hasCoords ? 'О квартире и расположение' : 'О квартире')}
                <div className={cn('grid gap-4', hasCoords && 'lg:grid-cols-2')}>
                  <div className="rounded-2xl border border-border/70 bg-card p-5 sm:p-6">
                    <p className="text-[15px] leading-relaxed text-muted-foreground">
                      {/* Этаж — в фактах карточки цены, в описании не повторяем */}
                      {titleLabel} площадью {formatArea(apt.area)} в ЖК «{complex.name}».
                      {finishingReal?.toLowerCase() === 'без отделки'
                        ? ' Без отделки.'
                        : finishingReal
                          ? ` Отделка: ${finishingReal.toLowerCase()}.`
                          : ''}
                      {kitchenReal ? ` Кухня ${formatArea(kitchenReal)}.` : ''}
                    </p>
                    {complex.description?.trim() && complex.description !== `Жилой комплекс «${complex.name}».` ? (
                      <p className="mt-4 border-t border-border pt-4 text-[15px] leading-relaxed text-muted-foreground">
                        {complex.description.replace(/<[^>]+>/g, '').slice(0, 800)}
                        {complex.description.length > 800 ? '…' : ''}
                      </p>
                    ) : null}
                    {hasAddress && !hasCoords ? (
                      <p id="map" className="mt-4 flex items-center gap-2 border-t border-border pt-4 text-sm">
                        <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="font-medium">{complex.address}</span>
                      </p>
                    ) : null}
                    <Link
                      to={`/complex/${complex.slug}`}
                      className="mt-4 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
                    >
                      Все {unitsWord} в ЖК «{complex.name}» →
                    </Link>
                  </div>
                  {/* Без координат карту рисовать нечем — адрес остаётся строкой в описании (ТЗ v3, 4.6) */}
                  {hasCoords ? (
                    <div id="map" className="scroll-mt-36 flex flex-col overflow-hidden rounded-2xl border border-border/70 bg-card">
                      {hasAddress ? (
                        <div className="flex flex-wrap items-center gap-2 border-b border-border p-4 text-sm">
                          <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <span className="font-medium">{complex.address}</span>
                        </div>
                      ) : null}
                      <div ref={mapRef} className="min-h-[260px] flex-1 bg-muted" />
                    </div>
                  ) : null}
                </div>
              </Reveal>

              {/* Вместо одинаковых карточек «Похожие в ЖК» — строки с той же планировкой на других этажах */}
              <ApartmentSameLayout peers={sameLayoutPeers} />
            </div>
          </div>
        </div>

        <div className="mt-12 space-y-12 sm:mt-14 sm:space-y-14">
          {listingId != null ? (
            <RelatedListingsCarousel
              title="Похожие по цене в других ЖК"
              queryFn={priceNeighborsFn}
              queryKey={['listings', 'price-neighbors-other-blocks', listingId, aptRooms, aptPrice, aptArea, blockId]}
              enabled={Boolean(apiPage) && aptPrice > 0}
              excludeId={listingId}
              className="scroll-mt-28"
            />
          ) : null}

          <Reveal as="section" id="lead" className="scroll-mt-36">
            <div className="grid gap-6 rounded-2xl bg-brand-soft p-5 ring-1 ring-primary/15 sm:p-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,520px)] lg:items-center lg:gap-10">
              <div>
                <h2 className="text-[22px] font-bold leading-tight tracking-tight sm:text-[26px]">
                  {isSold ? 'Подберём похожую квартиру' : 'Запишем на просмотр'}
                </h2>
                <p className="mt-2 max-w-md text-[15px] text-muted-foreground">
                  {isSold
                    ? 'Эта квартира продана — расскажем о похожих в этом и соседних ЖК.'
                    : `${roomLabel}, ${formatArea(apt.area)} в «${complex.name}»: уточним цену, условия покупки и покажем квартиру.`}
                </p>
              </div>
              <div className="rounded-xl bg-card p-4 shadow-card sm:p-5">
                <LeadForm
                  title=""
                  embedded
                  source={`Квартира: ${apt.id}`}
                  blockId={blockId ?? undefined}
                  listingId={listingId ?? undefined}
                  requestType="CONSULTATION"
                  contextFooter={
                    isSold
                      ? `Запрос по проданной квартире ${roomLabel}, ${formatArea(apt.area)} · ${complex.name}`
                      : undefined
                  }
                />
              </div>
            </div>
          </Reveal>
        </div>
      </main>

      {/* Один липкий слой снизу: цена и действия вместо нижнего меню (ТЗ v3, 4.1), как на странице ЖК */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] backdrop-blur-sm lg:hidden">
        <ConversionCTABar
          layout="bar"
          className="mx-auto max-w-[1400px]"
          context={baseConsultContext}
          onConsultation={openConsultation}
          consultationLabel={isSold ? CONVERSION_CTA.consultation : CONVERSION_CTA.viewing}
          leading={
            <>
              <span
                className={cn(
                  'truncate text-[15px] font-bold tabular-nums',
                  isPriceFallbackText(formatDisplayPrice(apt.price)) && PRICE_ON_REQUEST_CLASS,
                )}
              >
                {formatDisplayPrice(apt.price)}
              </span>
              <span className="truncate text-[12px] text-muted-foreground">
                {/* «1-комнатная, 39,4 м²» на 375 px обрезалась — коротко «1-к., 39,4 м²» */}
                {roomLabel.replace(/-комнатн\S*/i, '-к.')}, {formatArea(apt.area)}
              </span>
            </>
          }
        />
      </div>

      <ConsultationFlow
        open={consultOpen}
        onOpenChange={setConsultOpen}
        context={consultContext}
      />
      <ConversionDebugOverlay />

      <CompareSessionChip />

      <FooterSection className="pb-24 lg:pb-0" />
    </div>
  );
};

export default RedesignApartment;
