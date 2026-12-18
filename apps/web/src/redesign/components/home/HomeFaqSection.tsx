import { useMemo, useState } from 'react';
import { ComplexFaq } from '@/redesign/components/ComplexContentBlocks';
import ConsultationFlow from '@/redesign/components/ConsultationFlow';
import { settingOptional, useSiteSettings } from '@/redesign/hooks/useSiteSettings';
import { HOME_FAQ_SETTING_KEY, parseHomeFaq } from '@/redesign/lib/home-faq';

/**
 * Частые вопросы на главной: тот же блок, что в карточке ЖК (поиск, быстрые ответы, аккордеон).
 * Разметка FAQPage для поисковиков кладётся в HTML главной при пререндере (scripts/prerender-seo.mjs).
 * Текст — из админки (Настройки → Главная страница → «Частые вопросы на главной»), пусто — стандартный список.
 */
const HomeFaqSection = () => {
  const { data: settings } = useSiteSettings();
  const raw = settingOptional(settings, HOME_FAQ_SETTING_KEY);
  const items = useMemo(() => parseHomeFaq(raw), [raw]);
  const telegram = settingOptional(settings, 'telegram_url') || null;
  const [leadOpen, setLeadOpen] = useState(false);

  return (
    <section className="container-page section-y" aria-labelledby="home-faq-title">
      <h2 id="home-faq-title" className="text-section-title mb-4 max-sm:text-[1.375rem] sm:mb-6">
        Частые вопросы
      </h2>
      <ComplexFaq items={items} onAskManager={() => setLeadOpen(true)} telegramUrl={telegram} emptyHint="Менеджер ответит — обычно в течение рабочего дня." />
      <ConsultationFlow
        open={leadOpen}
        onOpenChange={setLeadOpen}
        context={{ surface: 'home', source: 'Главная: частые вопросы', requestType: 'CONSULTATION', title: 'Задать вопрос' }}
      />
    </section>
  );
};

export default HomeFaqSection;
