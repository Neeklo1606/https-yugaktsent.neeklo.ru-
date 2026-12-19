import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Home, LayoutGrid, MapPin, Phone } from 'lucide-react';
import FavoritesBadgeIcon from '@/redesign/components/FavoritesBadgeIcon';
import MobileStickyCta from '@/redesign/components/MobileStickyCta';
import { cn } from '@/lib/utils';
import { isTabActive, isTypingTarget } from '@/redesign/lib/mobile-tab-bar';

const TAB_CLASS =
  'press flex h-full min-w-0 flex-col items-center justify-center gap-0.5 text-[11px] font-medium leading-none transition-colors';

/** Разделы нижнего меню; «Избранное» со счётчиком — между картой и контактами (20.11, как у Аякса) */
const TABS = [
  { to: '/', label: 'Главная', icon: Home },
  { to: '/catalog', label: 'Каталог', icon: LayoutGrid },
  { to: '/map', label: 'Карта', icon: MapPin },
  { to: '/favorites', label: 'Избранное', icon: null },
  { to: '/contacts', label: 'Контакты', icon: Phone },
] as const;

/**
 * Нижняя навигация для телефонов, как в приложении:
 * - прячется при прокрутке вниз и возвращается при прокрутке вверх, чтобы не съедать экран;
 * - прячется, пока открыта клавиатура (иначе на iOS панель всплывает над клавиатурой и закрывает поле);
 * - повторное касание открытой вкладки прокручивает страницу наверх (у самого верха — обычный переход,
 *   например каталог со сброшенными фильтрами).
 * Высота = --mobile-nav-h + safe-area; страницы резервируют её через .pb-mobile-nav.
 */
const MobileTabBar = () => {
  const location = useLocation();
  const [hidden, setHidden] = useState(false);
  const [typing, setTyping] = useState(false);
  const lastY = useRef(0);

  useEffect(() => {
    lastY.current = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const delta = y - lastY.current;
      // Малые колебания игнорируем, иначе панель дрожит
      if (Math.abs(delta) < 8) return;
      setHidden(delta > 0 && y > 80);
      lastY.current = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => setTyping(isTypingTarget(e.target));
    // Фокус ушёл — проверяем, куда: при переходе между полями формы панель не мигает
    const onFocusOut = () => window.setTimeout(() => setTyping(isTypingTarget(document.activeElement)), 0);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  // Новая страница — панель снова видна
  useEffect(() => setHidden(false), [location.pathname]);

  const onTabClick = (e: MouseEvent<HTMLAnchorElement>, active: boolean) => {
    if (!active || window.scrollY < 4) return;
    e.preventDefault();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  };

  return (
    <nav
      aria-label="Основная навигация"
      className={cn(
        'fixed bottom-0 left-0 right-0 z-50 border-t border-border bg-background/95 backdrop-blur-md will-change-transform lg:hidden',
        'pb-[env(safe-area-inset-bottom,0px)] transition-transform duration-200 ease-out',
        (hidden || typing) && 'translate-y-[calc(100%+env(safe-area-inset-bottom,0px))]',
      )}
    >
      {/* Плавающая «Подобрать квартиру / Позвонить» — на главной и в ипотеке; остаётся видна, когда меню уезжает вниз */}
      <MobileStickyCta pathname={location.pathname} />
      <div className="grid h-[var(--mobile-nav-h)] grid-cols-5">
        {TABS.map(({ to, label, icon: Icon }) => {
          const active = isTabActive(to, location.pathname);
          return (
            <Link
              key={to}
              to={to}
              aria-current={active ? 'page' : undefined}
              onClick={(e) => onTabClick(e, active)}
              className={cn(TAB_CLASS, active ? 'text-primary' : 'text-muted-foreground hover:text-foreground')}
            >
              {/* Активная вкладка — спокойная подложка за иконкой, как в нативных приложениях */}
              <span
                className={cn(
                  'flex h-7 w-14 items-center justify-center rounded-full transition-[background-color,transform] duration-200',
                  active ? 'scale-100 bg-primary/10' : 'scale-90 bg-transparent',
                )}
              >
                {Icon ? (
                  <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.1 : 1.8} aria-hidden />
                ) : (
                  <FavoritesBadgeIcon className="h-[22px] w-[22px]" strokeWidth={active ? 2.1 : 1.8} />
                )}
              </span>
              <span className={cn('max-w-full truncate px-0.5', active && 'font-semibold')}>{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
};

export default MobileTabBar;
