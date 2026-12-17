import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQueries } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { apiGet } from '@/lib/api';
import ListingCard, { type ApiListingCardRow } from '@/redesign/components/ListingCard';
import SnapRail from '@/redesign/components/home/SnapRail';
import Reveal from '@/shared/components/Reveal';
import { useDefaultRegionId } from '@/redesign/hooks/useDefaultRegionId';
import { useHomeBlocks } from '@/redesign/hooks/useHomeBlocks';
import { homeApartmentsPerBlock, pickHomeApartments } from '@/redesign/lib/home-apartments';
import { ROOM_INDEX, firstPositivePrice, roomIndexHref, visibleRoomIndex, type RoomIndexCell } from '@/redesign/lib/home-room-index';
import { buildListingsSearchParams } from '@/redesign/lib/catalog-api-params';
import { formatPriceFrom } from '@/redesign/lib/display-price';
import { pluralRu } from '@/redesign/lib/listing-format';
import { defaultFilters, type CatalogFilters } from '@/redesign/data/types';

const SHOW = 8;

/**
 * «Квартиры в продаже» — один блок вместо двух (раньше рядом стоял «Купить квартиру»
 * с теми же квартирами, разложенными по комнатности).
 * Сверху — указатель по комнатности: «Студии · от 8,3 млн ₽ · 122 квартиры», каждая ячейка ведёт
 * в каталог с этим фильтром (ссылки прежнего блока сохранены). Ниже — восемь конкретных планировок:
 * по запросу на каждый ЖК из «Популярных», только свободные лоты с планировкой и жилым этажом,
 * без повторов одной планировки, по очереди из разных комплексов.
 */
const HomeApartmentsSection = () => {
  const { data: regionId } = useDefaultRegionId();
  const blocks = useHomeBlocks();
  const blockIds = useMemo(
    () => (blocks.data?.data ?? []).filter((b) => (b._count?.listings ?? 0) > 0).map((b) => b.id).slice(0, 6),
    [blocks.data],
  );

  // Сколько лотов брать на ЖК — по числу ЖК: чем их больше, тем меньше нужно с каждого (см. homeApartmentsPerBlock)
  const perBlock = homeApartmentsPerBlock(blockIds.length);
  const results = useQueries({
    queries: blockIds.map((id) => ({
      queryKey: ['home', 'apartments', id, perBlock],
      staleTime: 5 * 60_000,
      queryFn: async () => {
        const sp = new URLSearchParams({ block_id: String(id), kind: 'APARTMENT', status: 'ACTIVE', per_page: String(perBlock), sort: 'created_desc' });
        // Отсекаем на сервере кладовые: в фиде «Хозяина Морей» они идут студиями на −1 этаже
        sp.set('area_total_min', '18');
        sp.set('floor_min', '1');
        return (await apiGet<{ data?: ApiListingCardRow[] }>(`/listings?${sp}`)).data ?? [];
      },
    })),
  });

  // Указатель по комнатности: число квартир и цена «от» — по выбранному городу, из того же API, что каталог
  const index = useQueries({
    queries: ROOM_INDEX.map((t) => {
      const filters: CatalogFilters = { ...defaultFilters, objectType: 'apartments', marketType: 'new', rooms: [t.rooms] };
      return {
        queryKey: ['home', 'room-index', regionId, t.rooms],
        enabled: regionId != null,
        staleTime: 5 * 60_000,
        queryFn: async (): Promise<RoomIndexCell> => {
          const sp = buildListingsSearchParams({ filters, regionId, page: 1, perPage: 3 });
          sp.set('sort', 'price_asc');
          const res = await apiGet<{ data?: { price?: string | number | null }[]; meta?: { total?: number } }>(`/listings?${sp}`);
          return { ...t, total: res.meta?.total ?? 0, minPrice: firstPositivePrice(res.data) };
        },
      };
    }),
  });

  // isPending, а не isLoading: пока город не определён, запрос выключен и isLoading=false —
  // секция пропадала, а потом появлялась и сдвигала страницу
  const isLoading = blocks.isPending || results.some((r) => r.isPending);
  const pages = results.map((r) => r.data);
  const rows = useMemo(() => pickHomeApartments(pages.flatMap((p) => p ?? []), SHOW), [pages]);
  const indexLoading = index.some((r) => r.isPending);
  const cells = visibleRoomIndex(index.map((r) => r.data));
  if (!isLoading && rows.length === 0 && !indexLoading && cells.length === 0) return null;

  const allHref = `/catalog?type=apartments&market=new&group=flats${regionId != null ? `&region_id=${regionId}` : ''}`;

  return (
    <section className="container-page section-y" aria-labelledby="flats-title">
      <Reveal className="flex flex-col items-start gap-1 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
        <div>
          <h2 id="flats-title" className="text-section-title">
            Квартиры в продаже
          </h2>
          <p className="text-lead mt-2 max-w-[560px]">Выберите комнатность или планировку — цены из актуальной выгрузки застройщиков.</p>
        </div>
        <Link to={allHref} className="press inline-flex min-h-11 shrink-0 items-center gap-1 text-[15px] font-medium text-primary underline-offset-4 hover:underline">
          Все квартиры
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </Reveal>

      {/* Указатель: на телефоне — лента, листается пальцем; с 640 px — одна строка ячеек через тонкие разделители */}
      <nav aria-label="Квартиры по комнатности" className="-mx-4 mt-5 sm:mx-0 lg:mt-7">
        <ul className="flex snap-x snap-mandatory gap-2 overflow-x-auto overscroll-x-contain scroll-px-4 px-4 pb-1 scrollbar-hide sm:grid sm:snap-none sm:auto-cols-fr sm:grid-flow-col sm:gap-0 sm:overflow-hidden sm:rounded-card sm:border sm:border-border sm:bg-card sm:px-0 sm:pb-0">
          {/* Ячейки показываем разом, когда пришли все: по одной они вставали бы перед уже видимыми и лента сдвигалась */}
          {indexLoading
            ? ROOM_INDEX.map((t) => (
                <li key={t.rooms} className="w-[148px] shrink-0 sm:w-auto sm:border-l sm:border-border sm:first:border-l-0" aria-hidden>
                  <div className="h-[92px] rounded-xl border border-border bg-card p-3.5 sm:rounded-none sm:border-0 lg:p-5">
                    <div className="shimmer h-4 w-20 rounded" />
                    <div className="shimmer mt-2.5 h-5 w-24 rounded" />
                  </div>
                </li>
              ))
            : cells.map((c) => (
                <li key={c.rooms} className="w-[148px] shrink-0 snap-start sm:w-auto sm:min-w-0 sm:border-l sm:border-border sm:first:border-l-0">
                  <Link
                    to={roomIndexHref(c.rooms, regionId)}
                    className="press-card group flex h-full flex-col rounded-xl border border-border bg-card p-3.5 transition-colors hover:bg-surface-soft sm:rounded-none sm:border-0 lg:p-5"
                  >
                    <span className="text-[15px] font-medium text-foreground group-hover:text-primary">{c.title}</span>
                    {c.minPrice != null ? <span className="text-price mt-1 text-[17px] leading-tight text-foreground lg:text-[19px]">{formatPriceFrom(c.minPrice)}</span> : null}
                    <span className="mt-1 text-[13px] tabular-nums text-muted-foreground">
                      {c.total.toLocaleString('ru-RU')} {pluralRu(c.total, ['квартира', 'квартиры', 'квартир'])}
                    </span>
                  </Link>
                </li>
              ))}
        </ul>
      </nav>

      <div className="mt-6 lg:mt-8">
        {isLoading && rows.length === 0 ? (
          // Высота как у готовой ленты: на телефоне один ряд карточек (~312 px), на десктопе два ряда по 4
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-5" aria-hidden>
            {Array.from({ length: SHOW }, (_, i) => (
              <div key={i} className={`shimmer h-[312px] rounded-card lg:h-[360px] ${i > 1 ? 'hidden lg:block' : ''}`} />
            ))}
          </div>
        ) : rows.length > 0 ? (
          <SnapRail label="Планировки в продаже" desktopCols={4} compact>
            {rows.map((l) => (
              <ListingCard key={l.id} listing={l} />
            ))}
          </SnapRail>
        ) : null}
      </div>
    </section>
  );
};

export default HomeApartmentsSection;
