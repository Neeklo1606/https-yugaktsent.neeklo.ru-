import { useCallback, useMemo, useState } from 'react';
import { ApiConnectionStrip } from '@/components/ApiConnectionStrip';
import RedesignHeader from '@/redesign/components/RedesignHeader';
import HeroBanner from '@/redesign/components/hero/HeroBanner';
import QuickSearch from '@/redesign/components/home/QuickSearch';
import PopularComplexesSection from '@/redesign/components/home/PopularComplexesSection';
import HomeApartmentsSection from '@/redesign/components/home/HomeApartmentsSection';
import HomeAboutSection from '@/redesign/components/home/HomeAboutSection';
import HomeCitiesSection from '@/redesign/components/home/HomeCitiesSection';
import HomeWhyUsSection from '@/redesign/components/home/HomeWhyUsSection';
import CityQuiz from '@/redesign/components/home/CityQuiz';
import HomeMortgageSection from '@/redesign/components/home/HomeMortgageSection';
import HomeFaqSection from '@/redesign/components/home/HomeFaqSection';
import LatestNews from '@/components/LatestNews';
import LeadHighlightSection from '@/redesign/components/LeadHighlightSection';
import FooterSection from '@/components/FooterSection';
import DeferredSection from '@/shared/components/DeferredSection';
import { mapApiBlockListRowToResidentialComplex } from '@/redesign/lib/blocks-from-api';
import { useHomeBlocks } from '@/redesign/hooks/useHomeBlocks';
import { useDefaultRegionId } from '@/redesign/hooks/useDefaultRegionId';

/**
 * Главная: первый экран → быстрый подбор (город → комнаты → бюджет) → популярные ЖК →
 * квартиры в продаже (указатель по комнатности + планировки) → квиз → ипотечный калькулятор → о компании с экспертом →
 * новости → частые вопросы → заявка → подвал.
 * Сняты с главной: «Горячие предложения» и «Старт продаж» (дублировали ЖК и показывали
 * карточки без фото), квиз (вызывается кнопкой «Подобрать объект»), карта (есть в нижнем меню).
 */
const RedesignIndex = () => {
  const blocks = useHomeBlocks({ allRegions: true });
  const { data: regionId } = useDefaultRegionId();

  // ЖК, у которых фото битое на стороне источника: на главной их не показываем (ТЗ v3, 4.4)
  const [brokenCovers, setBrokenCovers] = useState<ReadonlySet<string>>(() => new Set());
  const markBroken = useCallback((id: string) => setBrokenCovers((prev) => (prev.has(id) ? prev : new Set(prev).add(id))), []);

  const candidates = useMemo(() => {
    const rows = blocks.data?.data ?? [];
    // В подборку — только ЖК с квартирами в продаже и с настоящим фото. Без фото — в каталоге, не здесь
    const pool = rows.filter((b) => (b._count?.listings ?? 0) > 0 && (b.images?.length ?? 0) > 0);
    const promoted = pool.filter((b) => b.isPromoted);
    // Сначала ЖК выбранного города, затем остальных городов
    const own = (b: (typeof pool)[number]) => b.region?.id === regionId ? 0 : 1;
    return (promoted.length >= 3 ? promoted : pool)
      .slice()
      .sort((a, z) => own(a) - own(z) || (z._count?.listings ?? 0) - (a._count?.listings ?? 0))
      .slice(0, 12)
      // ЖК без адреса в фиде подписываем его городом, а не выбранным (на главной — оба города)
      .map((b) =>
        mapApiBlockListRowToResidentialComplex(
          b.addresses?.length || !b.region?.name ? b : ({ ...b, addresses: [{ address: b.region.name }] } as typeof b),
        ),
      );
  }, [blocks.data, regionId]);
  const withCovers = candidates.filter((c) => !brokenCovers.has(c.id));
  // Не отбрасываем ЖК ради ровных рядов (так пропадала «Долина»): показываем все подходящие, до 8
  const featured = withCovers.slice(0, 8);

  return (
    <div className="min-h-screen bg-background">
      <RedesignHeader />
      <ApiConnectionStrip />
      <main id="main">
      {/* Десктоп: поиск по центру баннера; телефон и планшет — под баннером (20.11) */}
      <HeroBanner search={<QuickSearch variant="hero" />} />
      <div className="lg:hidden">
        <QuickSearch variant="below" />
      </div>

      {blocks.isPending && featured.length === 0 ? (
        // Место под «Популярные ЖК», пока грузится список: иначе блок появляется из ничего и сдвигает страницу (CLS)
        <section className="container-page section-y" aria-hidden>
          <div className="mb-5 h-11 w-56 animate-pulse rounded-xl bg-muted lg:mb-7" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className={`h-[519px] animate-pulse rounded-card bg-muted lg:h-[504px] ${i > 0 ? 'hidden sm:block' : ''} ${i > 1 ? 'sm:hidden lg:block' : ''} ${i > 2 ? 'lg:hidden xl:block' : ''}`} />
            ))}
          </div>
        </section>
      ) : (
        <PopularComplexesSection complexes={featured} onCoverError={markBroken} />
      )}

      {/* Ниже первых экранов — собираются по мере прокрутки (быстрее первая загрузка на телефоне) */}
      {/* Квартиры: указатель по комнатности + планировки — один блок вместо «Квартир в продаже» и «Купить квартиру» */}
      {/* Города края на схеме: реальные ЖК, квартиры и цены по каждому городу (12.2026) */}
      <DeferredSection minHeight={760}>
        <HomeCitiesSection />
      </DeferredSection>
      <DeferredSection minHeight={880}>
        <HomeApartmentsSection />
      </DeferredSection>
      {/* «Почему мы»: цифры только из каталога + этапы сделки (12.2026) */}
      <DeferredSection minHeight={900}>
        <HomeWhyUsSection />
      </DeferredSection>
      {/* Квиз «подбор города» — одной карточкой, ниже первых подборок (созвон 24.11) */}
      <DeferredSection minHeight={320}>
        <CityQuiz />
      </DeferredSection>
      {/* Ипотечный калькулятор — созвон 18.12 */}
      <DeferredSection minHeight={760}>
        <HomeMortgageSection />
      </DeferredSection>
      <DeferredSection minHeight={620}>
        <HomeAboutSection />
      </DeferredSection>
      <DeferredSection minHeight={520}>
        <LatestNews />
      </DeferredSection>
      {/* Частые вопросы — созвон 18.12 */}
      <DeferredSection minHeight={640}>
        <HomeFaqSection />
      </DeferredSection>
      <DeferredSection minHeight={420}>
        <LeadHighlightSection />
      </DeferredSection>
      </main>
      <DeferredSection minHeight={480}>
        <FooterSection reserveMobileNav />
      </DeferredSection>
    </div>
  );
};

export default RedesignIndex;
