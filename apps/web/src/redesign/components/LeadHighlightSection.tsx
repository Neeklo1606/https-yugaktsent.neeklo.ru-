import LeadForm from '@/shared/components/LeadForm';
import { typo } from '@/shared/lib/typography';

type Props = {
  /** Метка источника заявки: с какой страницы пришла */
  source?: string;
};

/**
 * Лид-блок «Получите подборку»: тёмная панель с заголовком слева и формой справа.
 * Весь блок помещается в один экран: форма видна вместе с заголовком.
 * Форма — имя, телефон, согласие; комментарий по ссылке «Добавить комментарий».
 */
const LeadHighlightSection = ({ source = 'home:selection' }: Props) => (
  <section className="section-y" aria-labelledby="lead-highlight-title">
    <div className="container-page">
      <div className="overflow-hidden rounded-sheet bg-graphite">
        <div className="grid gap-2 p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_minmax(360px,420px)] lg:items-center lg:gap-12 lg:p-5">
          <div className="px-3 pb-4 pt-5 sm:px-6 sm:pt-7 lg:py-10 lg:pl-9 lg:pr-0">
            <h2 id="lead-highlight-title" className="text-section-title max-w-[560px] text-white">
              {typo('Получите подборку объектов под ваш бюджет')}
            </h2>
            <p className="mt-4 max-w-[460px] text-[16px] leading-relaxed text-white/70">
              {typo('Оставьте имя и телефон. Менеджер уточнит город, бюджет и сроки и пришлёт подходящие новостройки.')}
            </p>
          </div>

          <div className="rounded-card bg-card p-5 sm:p-7">
            <LeadForm embedded title="" source={source} requestType="SELECTION" submitLabel="Получить подборку" />
          </div>
        </div>
      </div>
    </div>
  </section>
);

export default LeadHighlightSection;
