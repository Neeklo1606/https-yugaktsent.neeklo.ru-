import { useState } from 'react';
import { BadgeCheck, FileCheck2, Landmark, KeyRound, Phone } from 'lucide-react';
import RedesignHeader from '@/redesign/components/RedesignHeader';
import FooterSection from '@/components/FooterSection';
import ConsultationFlow from '@/redesign/components/ConsultationFlow';
import MortgageCalculator from '@/redesign/components/mortgage/MortgageCalculator';
import LeadForm from '@/shared/components/LeadForm';
import Reveal from '@/shared/components/Reveal';
import { typo } from '@/shared/lib/typography';

/** Как проходит одобрение — по шагам, без обещаний «одобрим всем» */
const STEPS: { title: string; text: string; icon: typeof Phone }[] = [
  { title: 'Заявка', text: 'Оставляете телефон или результат расчёта — перезвоним в рабочее время и уточним доход, семью и бюджет.', icon: Phone },
  { title: 'Программа и банки', text: 'Подбираем программу и банки, где условия подходят именно вам. Льготную программу подтверждает банк для выбранного лота.', icon: Landmark },
  { title: 'Решение банка', text: 'Помогаем собрать документы и подать заявку в несколько банков. Решение и ставку определяет банк.', icon: FileCheck2 },
  { title: 'Сделка', text: 'Выбираем квартиру под одобренную сумму, проверяем документы и сопровождаем до регистрации.', icon: KeyRound },
];

const RedesignMortgage = () => {
  const [leadOpen, setLeadOpen] = useState(false);
  const [calcSummary, setCalcSummary] = useState<string | undefined>();

  return (
    <div className="min-h-screen bg-background">
      <RedesignHeader />
      <main id="main">
        <section className="container-page pb-8 pt-6 sm:pt-10 lg:pb-12">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-[13px] font-medium text-primary">
            <BadgeCheck className="h-3.5 w-3.5" aria-hidden />
            Кредитный брокер в команде
          </p>
          <h1 className="text-section-title mt-3">{typo('Ипотека на новостройки юга')}</h1>
          <p className="text-lead mt-2 max-w-[640px]">
            {typo('Двигайте ползунки — платёж, переплата и нужный доход считаются сразу. Понравился расчёт — отправьте его ипотечному специалисту.')}
          </p>

          <MortgageCalculator
            className="mt-6 lg:mt-8"
            title={null}
            onLead={(summary) => {
              setCalcSummary(summary);
              setLeadOpen(true);
            }} />
        </section>

        <section className="container-page pb-10 lg:pb-16" aria-labelledby="mortgage-steps-title">
          <h2 id="mortgage-steps-title" className="text-title">
            Как оформить ипотеку
          </h2>
          <ol className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-4">
            {STEPS.map((s, i) => {
              const Icon = s.icon;
              return (
                <Reveal as="li" key={s.title} delay={i * 70} className="relative rounded-2xl border border-border bg-card p-4 sm:p-5">
                  <div className="flex items-center justify-between">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <Icon className="h-5 w-5" aria-hidden />
                    </span>
                    <span className="text-[13px] font-semibold tabular-nums text-muted-foreground">0{i + 1}</span>
                  </div>
                  <h3 className="mt-4 text-[17px] font-semibold leading-snug">{s.title}</h3>
                  <p className="mt-1.5 text-[14px] leading-relaxed text-muted-foreground">{typo(s.text)}</p>
                </Reveal>
              );
            })}
          </ol>
        </section>

        <section className="container-page pb-10 lg:pb-16" aria-labelledby="mortgage-help-title">
          <div className="grid gap-6 rounded-3xl bg-surface-soft p-4 sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(340px,420px)] lg:gap-10">
            <div className="lg:py-4">
              <h2 id="mortgage-help-title" className="text-title">
                {typo('Узнать доступную сумму')}
              </h2>
              <p className="mt-3 max-w-[520px] text-[15px] leading-relaxed text-muted-foreground">
                {typo('Оставьте имя и телефон — специалист перезвонит, уточнит доход и состав семьи и подскажет, в какие банки подавать заявку. Это бесплатно и ни к чему не обязывает.')}
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-card p-4 sm:p-6">
              <LeadForm embedded title="" source="Ипотека" requestType="MORTGAGE" submitLabel="Подобрать ипотеку" />
            </div>
          </div>
        </section>
      </main>
      <FooterSection reserveMobileNav />

      <ConsultationFlow
        open={leadOpen}
        onOpenChange={setLeadOpen}
        context={{ surface: 'home', source: 'Ипотека: калькулятор', requestType: 'MORTGAGE', title: 'Подобрать ипотеку', contextFooter: calcSummary }}
      />
    </div>
  );
};

export default RedesignMortgage;
