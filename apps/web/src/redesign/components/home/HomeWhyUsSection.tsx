import Reveal from '@/shared/components/Reveal';
import CountUp from '@/shared/components/CountUp';
import { useHomeCityStats } from '@/redesign/hooks/useHomeBlocks';
import { useSiteBrand } from '@/redesign/hooks/useSiteBrand';
import { cn } from '@/lib/utils';
import { typo } from '@/shared/lib/typography';

/**
 * Этапы сделки — что агентство делает на каждом шаге. Формулировки — из уже согласованных текстов
 * сайта (проверка документов, кредитный брокер, сопровождение до ключей), без новых обещаний.
 */
const DEAL_STEPS: { title: string; text: string }[] = [
  { title: 'Подбор', text: 'Уточняем задачу и бюджет, присылаем квартиры из актуальных выгрузок застройщиков.' },
  { title: 'Показ', text: 'Показываем ЖК и квартиры, рассказываем о районе, сроках сдачи и отделке.' },
  { title: 'Ипотека', text: 'Кредитный брокер подбирает программу и банки, помогает с документами.' },
  { title: 'Проверка', text: 'Проверяем документы застройщика и договор до задатка.' },
  { title: 'Сделка', text: 'Сопровождаем сделку до регистрации и ключей.' },
];

/**
 * «Почему мы» на главной: цифры — только из каталога (ЖК, квартиры, города, застройщики),
 * без выдуманных лет, сделок и отзывов; ниже — этапы сделки линией.
 */
const HomeWhyUsSection = () => {
  const stats = useHomeCityStats();
  const { shortName } = useSiteBrand();

  const tiles = stats
    ? [
        { value: stats.flats, label: 'квартир в продаже сейчас' },
        { value: stats.complexes, label: 'жилых комплексов в каталоге' },
        { value: stats.cities.length, label: stats.cities.length === 1 ? 'город юга' : 'города юга' },
        { value: stats.builders, label: 'застройщиков в каталоге' },
      ].filter((t) => t.value > 0)
    : null;

  return (
    <section className="section-y bg-foreground text-background" aria-labelledby="home-why-title">
      <div className="container-page">
        <div className="max-w-[720px]">
          <p className="text-sm font-medium text-background/60">{shortName}</p>
          <h2 id="home-why-title" className="text-section-title mt-2 max-sm:text-[1.375rem]">
            {typo('Новостройки юга от застройщиков — в одном каталоге')}
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-background/70 sm:text-[17px]">
            {typo('Цены и наличие приходят из фидов застройщиков и обновляются несколько раз в сутки. Ведём покупателя от подбора до ключей.')}
          </p>
        </div>

        {/* Цифры каталога: место зарезервировано, пока данные грузятся — без сдвига страницы */}
        <dl className={cn('mt-8 grid min-h-[196px] grid-cols-2 gap-px overflow-hidden rounded-2xl bg-background/10 sm:min-h-[116px] lg:mt-10', tiles?.length === 3 ? 'sm:grid-cols-3 max-sm:[&>:first-child]:col-span-2' : 'lg:grid-cols-4')}>
          {(tiles ?? Array.from({ length: 4 }, () => null)).map((t, i) => (
            <div key={i} className="flex flex-col justify-between gap-2 bg-foreground p-4 sm:p-6">
              <dt className="order-2 text-[13px] leading-snug text-background/60 sm:text-sm">{t?.label ?? ' '}</dt>
              <dd className="order-1 text-[30px] font-semibold leading-none tracking-tight sm:text-[44px]">
                {t ? <CountUp value={t.value} /> : <span className="inline-block h-8 w-20 rounded-md bg-background/10" />}
              </dd>
            </div>
          ))}
        </dl>

        <Reveal as="div" className="mt-12 lg:mt-16">
          <h3 className="text-[20px] font-semibold sm:text-[22px]">Как проходит покупка</h3>
          <ol className="relative mt-6 grid gap-6 pl-10 lg:grid-cols-5 lg:gap-6 lg:pl-0 lg:pt-12">
            {/* Линия этапов: вертикальная на телефоне, горизонтальная на десктопе; рисуется через scale */}
            <span className="deal-line absolute bottom-3 left-[15px] top-3 w-px bg-background/25 lg:bottom-auto lg:left-4 lg:right-4 lg:top-[15px] lg:h-px lg:w-auto" aria-hidden />
            {DEAL_STEPS.map((s, i) => (
              <li key={s.title} className="relative">
                <span className="absolute -left-10 top-0 flex h-8 w-8 items-center justify-center rounded-full border border-background/30 bg-foreground text-[13px] font-semibold tabular-nums lg:-top-12 lg:left-0">
                  {i + 1}
                </span>
                <p className="text-[17px] font-semibold leading-8 lg:leading-snug">{s.title}</p>
                <p className="mt-1 text-[14px] leading-relaxed text-background/65">{typo(s.text)}</p>
              </li>
            ))}
          </ol>
        </Reveal>
      </div>
    </section>
  );
};

export default HomeWhyUsSection;
