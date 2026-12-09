import { Link, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { Menu, Phone, Send, X, Youtube } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSiteSettings, settingOptional } from '@/redesign/hooks/useSiteSettings';
import { useSiteBrand } from '@/redesign/hooks/useSiteBrand';
import { telHref } from '@/lib/contact-links';
import MaxIcon from '@/shared/components/icons/MaxIcon';
import { socialUrl } from '@/shared/lib/social-links';
import MobileTabBar from '@/redesign/components/MobileTabBar';
import ConsultationFlow from '@/redesign/components/ConsultationFlow';
import HeaderCitySwitch from '@/redesign/components/HeaderCitySwitch';
import { btnClass } from '@/redesign/lib/button-styles';
import FavoritesBadgeIcon from '@/redesign/components/FavoritesBadgeIcon';
import { useFavorites } from '@/shared/hooks/useFavorites';
import { useHasPublishedNews } from '@/shared/hooks/useHasPublishedNews';

/**
 * Пять пунктов меню. «Каталог недвижимости» убран (созвон 24.11): дублировал «Новостройки» —
 * обе ссылки вели в один каталог. «Новостройки» подсвечены на любом адресе каталога.
 */
const NAV_ITEMS: { label: string; href: string; match: (path: string, search: string) => boolean }[] = [
  { label: 'Новостройки', href: '/catalog', match: (p) => p.startsWith('/catalog') },
  { label: 'Ипотека', href: '/mortgage', match: (p) => p.startsWith('/mortgage') },
  { label: 'О компании', href: '/about', match: (p) => p.startsWith('/about') },
  { label: 'Новости', href: '/news', match: (p) => p.startsWith('/news') },
  { label: 'Контакты', href: '/contacts', match: (p) => p.startsWith('/contacts') },
];

/** Только в мобильном меню: в шапке десктопа хватает пяти пунктов */
const MOBILE_EXTRA_ITEMS: typeof NAV_ITEMS = [
  { label: 'Карта', href: '/map', match: (p) => p.startsWith('/map') },
  { label: 'Избранное', href: '/favorites', match: (p) => p.startsWith('/favorites') },
];

type HeaderProps = {
  /**
   * Нижняя панель навигации на телефоне. На страницах ЖК и объекта у них своя
   * липкая панель действий — второй слой снизу не нужен (ТЗ v3, 4.1).
   */
  mobileTabBar?: boolean;
};

const RedesignHeader = ({ mobileTabBar = true }: HeaderProps) => {
  const { data: siteSettings } = useSiteSettings();
  const { shortName, logoUrl } = useSiteBrand();
  const location = useLocation();
  // «Новости» в меню — только когда в разделе есть публикации: пустой раздел хуже отсутствующего
  const hasNews = useHasPublishedNews();
  const navItems = hasNews ? NAV_ITEMS : NAV_ITEMS.filter((i) => i.href !== '/news');

  const [menuOpen, setMenuOpen] = useState(false);
  const [leadOpen, setLeadOpen] = useState(false);

  // Ссылки на каналы заполняет заказчик в админке; пустые — иконку не рисуем.
  // Пока настройки не загрузились (первый кадр, SSR-оболочка) — адреса заказчика по умолчанию.
  const telegramUrl = socialUrl(siteSettings, 'telegram_url');
  const youtubeUrl = socialUrl(siteSettings, 'youtube_url');
  const maxUrl = socialUrl(siteSettings, 'max_url');
  const phoneMain = settingOptional(siteSettings, 'phone_main');

  // Навигация по ссылке из выехавшей панели не должна оставлять её открытой
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [menuOpen]);

  const isActive = (item: (typeof NAV_ITEMS)[number]) => item.match(location.pathname, location.search);

  /**
   * Каналы связи в шапке — Telegram, MAX, YouTube (правка заказчика 09.12: MAX вместо ВКонтакте;
   * ВК, Дзен и Rutube — в подвале). Рисуем только те, у которых в настройках заполнен адрес.
   * Иконка, ведущая в никуда, хуже отсутствующей.
   */
  const SOCIALS: { url?: string; label: string; icon: typeof Send | typeof MaxIcon; mobile: boolean }[] = [
    { url: telegramUrl, label: 'Telegram', icon: Send, mobile: true },
    // MAX — надписью, а не «облачком»: облачко в шапке не узнавали как MAX (правка 09.12, день 2)
    { url: maxUrl, label: 'MAX', icon: MaxIcon, mobile: true },
    { url: youtubeUrl, label: 'YouTube', icon: Youtube, mobile: false },
  ];

  const filledSocials = SOCIALS.filter((s) => s.url);

  /** Значки каналов в строке шапки; на телефоне — только мессенджеры (YouTube — в меню и подвале) */
  const socialIcons = (variant: 'desktop' | 'mobile') =>
    filledSocials
      .filter((s) => variant === 'desktop' || s.mobile)
      .map(({ url, label, icon: Icon }) => (
        <a
          key={label}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={label}
          title={label}
          className={cn(
            'flex items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted hover:text-primary',
            variant === 'desktop' ? 'h-9 w-9' : 'press h-10 w-10',
            // На самых узких телефонах (< 375 px) в строке остаётся только MAX — Telegram в меню
            variant === 'mobile' && label === 'Telegram' && 'max-[374px]:hidden',
            // Без нижнего меню (страницы ЖК, квартиры) в шапке ещё «Избранное» — до 430 px Telegram уходит в меню
            variant === 'mobile' && label === 'Telegram' && !mobileTabBar && 'max-[429px]:hidden',
          )}
        >
          <Icon className={label === 'MAX' ? 'h-7 w-7' : 'h-[18px] w-[18px]'} />
        </a>
      ));

  return (
    <>
      <header className="sticky top-0 z-50 border-b border-border bg-background/95 shadow-sm backdrop-blur-md">
        <div className="container-page flex h-16 items-center gap-2 lg:h-[72px] xl:gap-4">
          {/* В самом логотипе уже есть название — подписывать его ещё раз незачем */}
          <Link to="/" className="flex shrink-0 items-center" aria-label={shortName}>
            <img
              src={logoUrl}
              alt={shortName}
              width={194}
              height={48}
              className="h-10 w-auto max-[359px]:h-8 xl:h-12"
              decoding="async"
            />
          </Link>

          <div className="hidden lg:block">
            <HeaderCitySwitch />
          </div>

          <nav className="mx-auto hidden items-center gap-1 lg:flex" aria-label="Основное меню">
            {navItems.map((item) => (
              <Link
                key={item.href}
                to={item.href}
                aria-current={isActive(item) ? 'page' : undefined}
                className={cn(
                  'whitespace-nowrap rounded-lg px-2 py-2 text-[15px] font-medium transition-colors xl:px-3',
                  isActive(item)
                    ? 'bg-primary/10 text-primary'
                    : 'text-foreground hover:bg-muted hover:text-primary',
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-1 lg:gap-2">
            {phoneMain ? (
              <>
                {/* Номер текстом — с 1360 px; уже на его месте значок, чтобы в строку влезли каналы связи */}
                <a
                  href={telHref(phoneMain)}
                  className="hidden items-center gap-2 whitespace-nowrap px-2 text-[15px] font-semibold text-foreground transition-colors hover:text-primary min-[1360px]:inline-flex"
                >
                  <Phone className="h-4 w-4 shrink-0" aria-hidden />
                  {phoneMain}
                </a>
                <a
                  href={telHref(phoneMain)}
                  aria-label={`Позвонить ${phoneMain}`}
                  className="press flex h-10 w-10 items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted hover:text-primary lg:h-11 lg:w-11 min-[1360px]:hidden"
                >
                  <Phone className="h-[18px] w-[18px]" />
                </a>
              </>
            ) : null}

            {/* На телефоне «Избранное» есть в нижнем меню — в шапке второй раз не нужно */}
            <FavoritesHeaderLink className={mobileTabBar ? 'hidden lg:flex' : 'flex'} />

            {/*
              Каналы связи (правка 09.12, день 2: заказчик не видел MAX — раньше значки были только с 1536 px).
              Десктоп — с 1280 px все три; 1024–1279 px строка занята меню, там каналы в подвале.
              Телефон и планшет — MAX и Telegram рядом с телефоном, YouTube — в меню (бургер) и подвале.
            */}
            <div className="hidden items-center xl:flex">{socialIcons('desktop')}</div>
            <div className="flex items-center lg:hidden">{socialIcons('mobile')}</div>

            <button
              type="button"
              onClick={() => setLeadOpen(true)}
              className={cn(btnClass('primary'), 'hidden h-10 px-5 lg:inline-flex')}
            >
              {/* до 1700 px короткая подпись — место заняло избранное */}
              <span className="min-[1700px]:hidden">Заявка</span>
              <span className="hidden min-[1700px]:inline">Оставить заявку</span>
            </button>

            <button
              type="button"
              aria-label={menuOpen ? 'Закрыть меню' : 'Открыть меню'}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className="-mr-1.5 flex h-10 w-10 items-center justify-center rounded-xl transition-colors hover:bg-muted lg:hidden"
            >
              {menuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
            </button>
          </div>
        </div>
      </header>

      {menuOpen ? (
        <div className="fixed inset-0 top-16 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Закрыть меню"
            className="absolute inset-0 bg-foreground/30 animate-in fade-in-0 duration-200 motion-reduce:animate-none"
            onClick={() => setMenuOpen(false)}
          />
          {/* Нижнее меню (z-50) перекрывает низ панели — запас под него, иначе последний канал (YouTube) не докрутить */}
          <nav
            className={cn(
              'absolute inset-x-0 top-0 max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-b border-border bg-background px-4 pb-6 pt-3 shadow-lg animate-in fade-in-0 slide-in-from-top-2 duration-200 motion-reduce:animate-none',
              mobileTabBar && 'pb-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom)+1.5rem)]',
            )}
            aria-label="Мобильное меню"
          >
            <HeaderCitySwitch variant="mobile" />
            <div className="flex flex-col">
              {[...navItems, ...MOBILE_EXTRA_ITEMS].map((item) => (
                <Link
                  key={item.href}
                  to={item.href}
                  className={cn(
                    'press flex min-h-[52px] items-center rounded-xl px-4 text-[17px] font-medium transition-colors',
                    isActive(item) ? 'bg-primary/10 text-primary' : 'text-foreground hover:bg-muted',
                  )}
                >
                  {item.label}
                </Link>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setLeadOpen(true);
              }}
              className={cn(btnClass('primary'), 'mt-4 h-12 w-full')}
            >
              Оставить заявку
            </button>

            {phoneMain ? (
              <a
                href={telHref(phoneMain)}
                className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-border text-base font-semibold text-foreground"
              >
                <Phone className="h-4 w-4 shrink-0" aria-hidden />
                {phoneMain}
              </a>
            ) : null}

            {filledSocials.length > 0 ? (
              <div className="mt-5 border-t border-border pt-4">
                <p className="mb-2 px-1 text-[13px] font-medium text-muted-foreground">
                  Мы в соцсетях
                </p>
                <div className="flex flex-col">
                  {filledSocials.map(({ url, label, icon: Icon }) => (
                    <a
                      key={label}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex min-h-[48px] items-center gap-3 rounded-xl px-2 text-[15px] font-medium text-foreground transition-colors hover:bg-muted"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-primary">
                        <Icon className={label === 'MAX' ? 'h-6 w-6' : 'h-[18px] w-[18px]'} />
                      </span>
                      {label}
                    </a>
                  ))}
                </div>
              </div>
            ) : null}
          </nav>
        </div>
      ) : null}

      {mobileTabBar ? <MobileTabBar /> : null}

      <ConsultationFlow
        open={leadOpen}
        onOpenChange={setLeadOpen}
        context={{ surface: 'home', source: 'header', title: 'Оставить заявку' }}
      />
    </>
  );
};

export default RedesignHeader;

function FavoritesHeaderLink({ className }: { className?: string }) {
  const { count } = useFavorites();
  return (
    <Link
      to="/favorites"
      aria-label={count > 0 ? `Избранное: ${count}` : 'Избранное'}
      title="Избранное"
      className={cn('press h-11 w-11 items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted hover:text-primary lg:h-10 lg:w-10', className)}
    >
      <FavoritesBadgeIcon />
    </Link>
  );
}
