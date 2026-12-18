import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import MortgageCalculator from '@/redesign/components/mortgage/MortgageCalculator';
import ConsultationFlow from '@/redesign/components/ConsultationFlow';
import { typo } from '@/shared/lib/typography';

/**
 * Ипотечный калькулятор на главной (созвон 18.12: «ипотеку и частые вопросы — на главную»).
 * Тот же калькулятор, что на /mortgage и в ЖК: ставки программ и банков — из админки (Настройки → Ипотека).
 */
const HomeMortgageSection = () => {
  const [leadOpen, setLeadOpen] = useState(false);
  const [summary, setSummary] = useState<string | undefined>();

  return (
    <section className="container-page section-y" aria-labelledby="home-mortgage-title">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3 sm:mb-5 lg:mb-7">
        <div>
          <h2 id="home-mortgage-title" className="text-section-title max-sm:text-[1.375rem]">
            Ипотечный калькулятор
          </h2>
          <p className="text-lead mt-2 max-w-[640px]">
            {typo('Посчитайте платёж по семейной или базовой ипотеке — подберём банк и программу под ваш доход.')}
          </p>
        </div>
        <Link
          to="/mortgage"
          className="inline-flex h-11 items-center gap-1.5 rounded-xl text-[15px] font-semibold text-primary transition-colors hover:bg-primary/5 max-sm:-ml-2 max-sm:px-2 sm:gap-2 sm:border sm:border-primary/70 sm:px-4"
        >
          Об ипотеке
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>

      <MortgageCalculator
        title={null}
        onLead={(s) => {
          setSummary(s);
          setLeadOpen(true);
        }}
      />

      <ConsultationFlow
        open={leadOpen}
        onOpenChange={setLeadOpen}
        context={{ surface: 'home', source: 'Главная: ипотечный калькулятор', requestType: 'MORTGAGE', title: 'Подобрать ипотеку', contextFooter: summary }}
      />
    </section>
  );
};

export default HomeMortgageSection;
