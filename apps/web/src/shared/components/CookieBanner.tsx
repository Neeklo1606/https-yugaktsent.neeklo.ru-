import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { btnClass } from '@/redesign/lib/button-styles';
import { useSiteSettings, settingOptional } from '@/redesign/hooks/useSiteSettings';
import { readAnalyticsConsent, writeAnalyticsConsent } from '@/shared/lib/analytics-consent';

export const COOKIE_NOTICE_STORAGE_KEY = 'yug_cookie_notice_v1';

function alreadyAccepted(): boolean {
  try {
    return localStorage.getItem(COOKIE_NOTICE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

const BANNER_ATTR = 'data-cookie-banner';

/**
 * Высота стопки закреплённых снизу панелей (нижнее меню, панель «Позвонить / Записаться»):
 * идём снизу вверх точками экрана и собираем fixed-элементы, прижатые друг к другу.
 * Страницы панели не размечают — меряем то, что реально на экране.
 */
function measureBottomStack(): number {
  if (typeof document === 'undefined' || typeof document.elementsFromPoint !== 'function') return 0;
  const vh = window.innerHeight;
  const x = Math.round(window.innerWidth / 2);
  let top = vh;
  for (let step = 0; step < 4; step += 1) {
    const probeY = top - 2;
    if (probeY <= vh / 2) break;
    let found: number | null = null;
    for (const el of document.elementsFromPoint(x, probeY)) {
      if (el.closest(`[${BANNER_ATTR}]`)) continue;
      let node: Element | null = el;
      while (node && node !== document.body) {
        if (getComputedStyle(node).position === 'fixed') break;
        node = node.parentElement;
      }
      if (!node || node === document.body) continue;
      const r = node.getBoundingClientRect();
      // Панель: прижата к низу стопки и не во весь экран (не шторка и не оверлей)
      if (r.bottom >= top - 4 && r.height < vh / 3 && r.top < top) {
        found = Math.min(found ?? r.top, r.top);
      }
    }
    if (found == null) break;
    top = found;
  }
  return Math.max(0, Math.round(vh - top));
}

/**
 * Уведомление о cookie (152-ФЗ): один раз, компактной полосой над нижними панелями
 * (меню, кнопки заявки) — ничего не перекрывает.
 * z-40 — ниже шторок и диалогов (z-50), иначе баннер закрывал кнопки в шторке параметров.
 * В служебном разделе не показывается.
 */
const CookieBanner = () => {
  const { pathname } = useLocation();
  const { data: settings } = useSiteSettings();
  // Счётчик задан в «Интеграциях» — нужен выбор: аналитика только с согласия
  const analytics = Boolean(settingOptional(settings, 'yandex_metrika_id'));
  const [noticeSeen, setNoticeSeen] = useState(alreadyAccepted());
  const [consent, setConsent] = useState(readAnalyticsConsent);
  const visible = analytics ? consent === null : !noticeSeen;
  const [stackH, setStackH] = useState<number | null>(null);

  useEffect(() => {
    if (!visible) return;
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setStackH(measureBottomStack()));
    };
    // Панели появляются после загрузки данных и прячутся при прокрутке — пересчитываем
    const timers = [0, 400, 1500, 4000].map((ms) => window.setTimeout(update, ms));
    let scrollTimer = 0;
    const onScroll = () => {
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(update, 260);
    };
    window.addEventListener('resize', update);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      timers.forEach((t) => window.clearTimeout(t));
      window.clearTimeout(scrollTimer);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', onScroll);
    };
  }, [visible, pathname]);

  if (!visible || pathname.startsWith('/admin') || pathname === '/login') return null;

  const accept = (choice: 'yes' | 'no' = 'yes') => {
    try {
      localStorage.setItem(COOKIE_NOTICE_STORAGE_KEY, '1');
    } catch {
      /* приватный режим: просто скрываем до перезагрузки */
    }
    setNoticeSeen(true);
    if (analytics) {
      writeAnalyticsConsent(choice);
      setConsent(choice);
    }
  };

  return (
    <div
      role="region"
      aria-label="Уведомление о cookie"
      {...{ [BANNER_ATTR]: '' }}
      style={stackH != null && (stackH > 0 || window.innerWidth < 1024) ? { bottom: stackH + 8 } : undefined}
      className="fixed inset-x-2 bottom-mobile-nav z-40 mx-auto flex max-w-[640px] flex-nowrap items-center gap-2 rounded-xl border border-border bg-card/95 py-1.5 pl-3 pr-1.5 shadow-raised backdrop-blur-sm transition-[bottom] duration-200 sm:gap-3 sm:py-2 sm:pl-4 sm:pr-2 lg:bottom-6"
    >
      {/* Одна строка: короткий текст со ссылкой и маленькие кнопки справа (~48 px на телефоне) */}
      <p className="min-w-0 flex-1 text-[12px] leading-tight text-foreground sm:text-[13px]">
        {analytics ? (
          <>
            <span className="sm:hidden">Cookie и Метрика — с согласия.</span>
            <span className="hidden sm:inline">Cookie помнят избранное и город, Метрика считает визиты — с вашего согласия.</span>
          </>
        ) : (
          <>
            <span className="sm:hidden">Используем cookie.</span>
            <span className="hidden sm:inline">Cookie нужны, чтобы помнить избранное и город.</span>
          </>
        )}{' '}
        <Link to="/cookies" className="whitespace-nowrap text-primary underline underline-offset-2">Подробнее</Link>
      </p>
      {analytics ? (
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={() => accept('no')} className={btnClass('ghost', { size: 'sm', className: '!min-h-11 !px-2 text-[12px] sm:!min-h-0 sm:h-8 sm:!px-3 sm:text-[13px]' })}>
            Только нужные
          </button>
          <button type="button" onClick={() => accept('yes')} className={btnClass('primary', { size: 'sm', className: 'min-h-11 px-3 text-[12px] sm:min-h-0 sm:h-8 sm:px-4 sm:text-[13px]' })}>
            Принять
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => accept()} className={btnClass('primary', { size: 'sm', className: 'h-8 shrink-0 px-3 text-[12px] sm:px-4 sm:text-[13px]' })}>
          Понятно
        </button>
      )}
    </div>
  );
};

export default CookieBanner;
