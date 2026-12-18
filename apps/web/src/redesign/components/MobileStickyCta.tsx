import { useEffect, useState } from 'react';
import { Phone, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import ConsultationFlow from '@/redesign/components/ConsultationFlow';
import { usePhoneAction } from '@/redesign/hooks/usePhoneAction';
import type { ConsultationContext } from '@/redesign/lib/conversion-cta';

/** На каких страницах показываем плавающую кнопку и что она предлагает */
const CTA_BY_PATH: Record<string, { label: string; context: ConsultationContext }> = {
  '/': {
    label: 'Подобрать квартиру',
    context: { surface: 'home', source: 'Телефон: плавающая кнопка', title: 'Подобрать квартиру', requestType: 'SELECTION' },
  },
  '/mortgage': {
    label: 'Получить одобрение',
    context: { surface: 'home', source: 'Ипотека: плавающая кнопка', title: 'Получить одобрение ипотеки', requestType: 'MORTGAGE' },
  },
};

/** Ниже этой прокрутки кнопка появляется — первый экран и поиск остаются чистыми */
const SHOW_AFTER_PX = 640;
const COOKIE_BANNER_SELECTOR = '[aria-label="Уведомление о cookie"]';

/**
 * Плавающая кнопка «Подобрать квартиру / Позвонить» над нижним меню телефона.
 * Всегда в DOM (без монтирования при прокрутке): прячется прозрачностью и сдвигом, `inert`, пока не нужна.
 * Пока открыт cookie-баннер — не показываем, чтобы не перекрывать его.
 */
const MobileStickyCta = ({ pathname }: { pathname: string }) => {
  const cta = CTA_BY_PATH[pathname];
  const [shown, setShown] = useState(false);
  const [open, setOpen] = useState(false);
  const { handlePhoneClick } = usePhoneAction();

  useEffect(() => {
    if (!cta) return;
    let raf = 0;
    const check = () => {
      raf = 0;
      const next = window.scrollY > SHOW_AFTER_PX && !document.querySelector(COOKIE_BANNER_SELECTOR);
      setShown((prev) => (prev === next ? prev : next));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    check();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [cta]);

  if (!cta) return null;

  return (
    <>
      <div
        className={cn(
          'pointer-events-none absolute inset-x-0 bottom-full px-3 pb-2.5 transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none',
          shown ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0',
        )}
        // inert: скрытые кнопки не ловят фокус и нажатия
        {...(!shown ? { inert: '' } : {})}
      >
        <div className="pointer-events-auto flex gap-2 rounded-2xl border border-border bg-background p-1.5 shadow-[0_8px_28px_rgb(0_0_0/0.16)]">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="press flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-primary text-[15px] font-semibold text-primary-foreground"
          >
            <Sparkles className="h-[18px] w-[18px]" aria-hidden />
            {cta.label}
          </button>
          <button
            type="button"
            aria-label="Позвонить"
            onClick={() => handlePhoneClick({ context: cta.context, onFallbackConsultation: () => setOpen(true) })}
            className="press flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-card text-foreground"
          >
            <Phone className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </div>
      <ConsultationFlow open={open} onOpenChange={setOpen} context={cta.context} />
    </>
  );
};

export default MobileStickyCta;
