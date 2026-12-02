import { Link } from 'react-router-dom';
import LegalLayout, { LegalSection } from '@/pages/legal/LegalLayout';
import { COOKIE_NOTICE_STORAGE_KEY } from '@/shared/components/CookieBanner';
import { useSiteSettings, settingOptional } from '@/redesign/hooks/useSiteSettings';
import { ANALYTICS_CONSENT_KEY, writeAnalyticsConsent } from '@/shared/lib/analytics-consent';

/** Раздел «Аналитика» зависит от «Интеграций»: счётчик подключён — описываем его и даём отказаться */
function AnalyticsSection() {
  const { data: settings } = useSiteSettings();
  const metrika = settingOptional(settings, 'yandex_metrika_id');
  if (!metrika) {
    return (
      <p>
        Сейчас счётчики посещаемости (например, Яндекс Метрика) на сайте не установлены. Если они
        появятся, эта страница будет обновлена до их подключения, а посетитель сможет отказаться от
        аналитических cookie, не теряя доступа к сайту.
      </p>
    );
  }
  return (
    <>
      <p>
        Сайт использует Яндекс Метрику (ООО «Яндекс», Россия), чтобы считать посещения и понимать, какие страницы
        полезны. Счётчик включается только после вашего согласия в уведомлении о cookie («Принять») и не загружается,
        если вы выбрали «Только нужные». Метрика получает идентификатор браузера, IP-адрес, тип устройства,
        просмотренные страницы, источник перехода и действия на странице; Яндекс обрабатывает их по поручению
        оператора, отчёты оператор видит в обезличенном виде. Подробнее — в{' '}
        <Link to="/privacy" className="underline underline-offset-2">Политике обработки персональных данных</Link>.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-left text-foreground">
              <th className="py-2 pr-3 font-semibold">Cookie Метрики</th>
              <th className="py-2 pr-3 font-semibold">Зачем</th>
              <th className="py-2 font-semibold">Срок</th>
            </tr>
          </thead>
          <tbody className="align-top">
            {METRIKA_COOKIES.map((r) => (
              <tr key={r.name} className="border-b border-border">
                <td className="py-2 pr-3 font-mono text-xs text-foreground">{r.name}</td>
                <td className="py-2 pr-3">{r.purpose}</td>
                <td className="py-2">{r.term}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Метрика может ставить и другие служебные cookie с префиксом <code>_ym</code> по правилам сервиса. Ваш выбор
        хранится в записи <code>{ANALYTICS_CONSENT_KEY}</code>.
      </p>
      <p>
        <button type="button" className="text-primary underline underline-offset-2" onClick={() => writeAnalyticsConsent('no')}>
          Отказаться от аналитики
        </button>{' '}
        — после перезагрузки страницы счётчик больше не загрузится.
      </p>
    </>
  );
}

/** Основные cookie Яндекс Метрики (по справке сервиса) — показываются, когда счётчик подключён */
const METRIKA_COOKIES: { name: string; purpose: string; term: string }[] = [
  { name: '_ym_uid', purpose: 'Отличает браузер одного посетителя от другого', term: '1 год' },
  { name: '_ym_d', purpose: 'Дата первого визита', term: '1 год' },
  { name: '_ym_isad', purpose: 'Есть ли в браузере блокировщик рекламы', term: '20 часов' },
];

/**
 * Инвентаризация того, что сайт хранит в браузере и какие сторонние сервисы загружает —
 * по факту кода (grep localStorage/sessionStorage, внешние домены). Рекламных пикселей нет;
 * Яндекс Метрика — только после согласия (раздел «Аналитика»).
 */
const STORAGE: { name: string; purpose: string; term: string }[] = [
  { name: 'lg_favorites_guest_v2', purpose: 'Избранные квартиры и ЖК', term: 'Пока вы не очистите браузер' },
  { name: 'lg_region_id', purpose: 'Выбранный город', term: 'Пока вы не очистите браузер' },
  { name: 'lg_browse_history_v1', purpose: 'Недавно просмотренные объекты', term: 'Пока вы не очистите браузер' },
  { name: 'yug_qcache:*', purpose: 'Копия справочников каталога, чтобы страницы открывались быстрее', term: 'До суток' },
  { name: COOKIE_NOTICE_STORAGE_KEY, purpose: 'Отметка, что вы закрыли уведомление о cookie', term: 'Пока вы не очистите браузер' },
  { name: ANALYTICS_CONSENT_KEY, purpose: 'Ваш выбор: разрешена ли аналитика (Яндекс Метрика)', term: 'Пока вы не очистите браузер или не измените выбор' },
  { name: 'lg_inquiry_threads', purpose: 'Номер вашей заявки, чтобы показать её статус на этом устройстве', term: 'Пока вы не очистите браузер' },
  { name: 'yug_utm_v1', purpose: 'Метки рекламной кампании, с которой вы пришли (без личных данных)', term: 'До закрытия вкладки' },
  { name: 'chunk_reload_at', purpose: 'Перезагрузка страницы после обновления сайта', term: 'До закрытия вкладки' },
  { name: 'lg_access_token, lg_refresh_token, lg_user', purpose: 'Сеанс входа — только у сотрудников агентства в служебном разделе', term: 'До выхода или окончания сеанса' },
];

const THIRD_PARTY: { name: string; where: string; data: string }[] = [
  {
    name: 'Яндекс Карты (ООО «Яндекс», Россия)',
    where: 'Карта каталога, страницы ЖК и «Контакты»',
    data: 'При показе карты браузер загружает её с серверов Яндекса; Яндекс получает IP-адрес и может установить свои cookie по своим правилам',
  },
  {
    name: 'YouTube (Google LLC)',
    where: 'Видео о компании',
    data: 'Видео не загружается, пока вы не нажмёте «Смотреть». После нажатия проигрыватель открывается в режиме youtube-nocookie.com',
  },
];

const Cookies = () => (
  <LegalLayout title="Cookie и аналитика">
    <LegalSection title="1. Что сайт хранит в браузере">
      <p>
        Сайт не использует рекламные cookie. Без вашего согласия в браузере хранятся только записи, без
        которых не работают избранное, выбор города и служебный раздел; они не передаются третьим лицам и не
        используются для рекламы. Cookie аналитики (Яндекс Метрика) появляются, только если вы нажали «Принять»
        в уведомлении о cookie, — см. раздел 3.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-left text-foreground">
              <th className="py-2 pr-3 font-semibold">Запись</th>
              <th className="py-2 pr-3 font-semibold">Зачем</th>
              <th className="py-2 font-semibold">Срок</th>
            </tr>
          </thead>
          <tbody className="align-top">
            {STORAGE.map((r) => (
              <tr key={r.name} className="border-b border-border">
                <td className="py-2 pr-3 font-mono text-xs text-foreground">{r.name}</td>
                <td className="py-2 pr-3">{r.purpose}</td>
                <td className="py-2">{r.term}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </LegalSection>

    <LegalSection title="2. Сторонние сервисы">
      <ul>
        {THIRD_PARTY.map((t) => (
          <li key={t.name}>
            <span className="font-medium text-foreground">{t.name}.</span> {t.where}. {t.data}.
          </li>
        ))}
      </ul>
    </LegalSection>

    <LegalSection title="3. Аналитика">
      <AnalyticsSection />
    </LegalSection>

    <LegalSection title="4. Как удалить или запретить">
      <p>
        Отказаться от аналитики можно кнопкой в разделе 3 — после перезагрузки страницы Метрика не загрузится.
        Записи и cookie можно удалить в настройках браузера («Очистить данные сайтов»). Сайт продолжит работать,
        но избранное, выбранный город и история просмотров сбросятся, а уведомление о cookie появится снова.
      </p>
    </LegalSection>

    <LegalSection title="5. Персональные данные">
      <p>
        Как обрабатываются имя и телефон из форм заявок, описано в{' '}
        <Link to="/privacy" className="underline underline-offset-2">Политике обработки персональных данных</Link>.
      </p>
    </LegalSection>
  </LegalLayout>
);

export default Cookies;
