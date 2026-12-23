import { SiteSettingFieldType } from '@prisma/client';

/** Значения по умолчанию для главной (совпадают с packages/database/prisma/seed.ts). */
export const DEFAULT_HOMEPAGE_SITE_SETTINGS: Array<{
  key: string;
  value: string;
  groupName: string;
  label: string;
  fieldType: SiteSettingFieldType;
  sortOrder: number;
}> = [
  {
    key: 'home_hot_title',
    value: 'Горячие предложения',
    groupName: 'homepage',
    label: 'Заголовок блока «Горячие предложения»',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 0,
  },
  {
    key: 'home_hot_per_page',
    value: '8',
    groupName: 'homepage',
    label: 'Сколько карточек в «Горячих предложениях»',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 1,
  },
  {
    key: 'home_hot_mode',
    value: 'latest',
    groupName: 'homepage',
    label:
      'Режим горячих: latest — последние ЖК с офферами; promoted — только «Реклама»; fixed_slugs — список slug ниже',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 2,
  },
  {
    key: 'home_hot_fixed_slugs',
    value: '',
    groupName: 'homepage',
    label: 'Фиксированные slug ЖК (через запятую), если режим fixed_slugs',
    fieldType: SiteSettingFieldType.TEXTAREA,
    sortOrder: 3,
  },
  {
    key: 'home_hot_badge',
    value: 'Горячее предложение',
    groupName: 'homepage',
    label: 'Текст бейджа на карточке «Горячие»',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 4,
  },
  {
    key: 'home_start_title',
    value: 'Старт продаж',
    groupName: 'homepage',
    label: 'Заголовок блока «Старт продаж»',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 10,
  },
  {
    key: 'home_start_per_page',
    value: '3',
    groupName: 'homepage',
    label: 'Сколько карточек в «Старте продаж»',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 11,
  },
  {
    key: 'home_start_window_days',
    value: '365',
    groupName: 'homepage',
    label: 'Окно дней: дата старта продаж от сегодня до +N дней',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 12,
  },
  {
    key: 'home_start_badge',
    value: 'Старт продаж',
    groupName: 'homepage',
    label: 'Текст бейджа «Старт продаж»',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 13,
  },
  {
    key: 'home_banners',
    value: '[]',
    groupName: 'homepage',
    label:
      'Слайды баннера на главной (JSON). Редактируется в админке → «Главная: баннеры», вручную менять не нужно',
    fieldType: SiteSettingFieldType.TEXTAREA,
    sortOrder: 5,
  },
  {
    key: 'home_news_per_page',
    value: '4',
    groupName: 'homepage',
    label: 'Сколько новостей в блоке на главной',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 20,
  },
  {
    key: 'home_news_rss_url',
    value: '',
    groupName: 'homepage',
    label: 'RSS/Atom URL для импорта новостей (кнопка «Импорт RSS» в админке → Новости; пусто — только ручной URL в запросе)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 21,
  },
  {
    key: 'trust_sync_title',
    value: 'Еженедельно',
    groupName: 'homepage',
    label: 'Trust strip: заголовок «синхронизация»',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 30,
  },
  {
    key: 'trust_sync_subtitle',
    value: 'синхронизация фида',
    groupName: 'homepage',
    label: 'Trust strip: подпись синхронизации',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 31,
  },
  {
    key: 'trust_verified_title',
    value: 'Проверенные данные',
    groupName: 'homepage',
    label: 'Trust strip: заголовок «проверенные данные»',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 32,
  },
  {
    key: 'trust_verified_subtitle',
    value: 'из официального фида',
    groupName: 'homepage',
    label: 'Trust strip: подпись проверенных данных',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 33,
  },
  {
    key: 'about_platform_image',
    value: '',
    groupName: 'homepage',
    label: 'Фото блока «О платформе»',
    fieldType: SiteSettingFieldType.IMAGE,
    sortOrder: 40,
  },
  {
    key: 'contact_block_image',
    value: '',
    groupName: 'homepage',
    label: 'Фото блока «Свяжитесь с нами»',
    fieldType: SiteSettingFieldType.IMAGE,
    sortOrder: 41,
  },
  {
    key: 'home_faq',
    // Копия списка из apps/web/src/redesign/lib/home-faq.ts (DEFAULT_HOME_FAQ) — пустое поле тоже покажет его
    value: "В каких городах вы подбираете новостройки?\nВ Анапе, Новороссийске, Краснодаре и Майкопе. Все жилые комплексы собраны в каталоге и на карте — можно выбрать город вверху страницы.\n\nЦены и наличие квартир на сайте актуальные?\nЦены и свободные квартиры подгружаются из данных застройщиков автоматически несколько раз в сутки. Перед бронированием менеджер ещё раз сверит цену и условия с отделом продаж.\n\nМожно ли купить квартиру в ипотеку?\nУсловия ипотеки зависят от выбранного лота и банка. В команде есть кредитный брокер: поможет подобрать банк и подать заявку.\n\nКакой нужен первоначальный взнос?\nОн зависит от программы и банка. Укажите в калькуляторе цену и взнос, который вам удобен, и оставьте заявку — менеджер подберёт варианты с подходящими условиями.\n\nЧто вы проверяете перед покупкой?\nДокументы застройщика до задатка: разрешение на строительство, проектную декларацию, договор и расчёты через эскроу-счёт. Затем сопровождаем сделку до получения ключей.\n\nКак выбрать конкретную квартиру?\nНа странице жилого комплекса есть шахматка: по этажам видно свободные и проданные квартиры, планировки и цены. Понравившиеся варианты можно добавить в избранное или сравнение.\n\nМожно ли подобрать квартиру дистанционно?\nПодбор, консультацию и проверку документов можно провести на расстоянии — по телефону, в Telegram или MAX. Можно ли оформить сделку без приезда, зависит от застройщика и банка; менеджер скажет об этом заранее.\n\nКак с вами связаться?\nОставьте заявку на сайте или напишите в Telegram или MAX — менеджер свяжется с вами в рабочее время.",
    groupName: 'homepage',
    label: 'Частые вопросы на главной: вопрос — первой строкой, ответ — со следующей; вопросы разделяйте пустой строкой. Пусто — стандартный список',
    fieldType: SiteSettingFieldType.TEXTAREA,
    sortOrder: 50,
  },
];

/** SEO keys — synced with packages/database/prisma/seed.ts group `seo`. */
export const DEFAULT_SEO_SITE_SETTINGS: Array<{
  key: string;
  value: string;
  groupName: string;
  label: string;
  fieldType: SiteSettingFieldType;
  sortOrder: number;
}> = [
  {
    key: 'site_title',
    value: 'Южный акцент — новостройки Анапы',
    groupName: 'seo',
    label: 'Title сайта',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 0,
  },
  {
    key: 'meta_description',
    value: '',
    groupName: 'seo',
    label: 'Meta Description',
    fieldType: SiteSettingFieldType.TEXTAREA,
    sortOrder: 1,
  },
  {
    key: 'og_image',
    value: '',
    groupName: 'seo',
    label: 'OG Image URL',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 2,
  },
];

/** CMS-managed SEO landing copy — group `seo_landings`, no AI generation. */
export const DEFAULT_SEO_LANDING_SETTINGS: Array<{
  key: string;
  value: string;
  groupName: string;
  label: string;
  fieldType: SiteSettingFieldType;
  sortOrder: number;
}> = [
  {
    key: 'seo_landing_district_intro',
    value:
      'Квартиры и новостройки в районе {district}{regionSuffix}. Актуальные объекты из официального фида застройщиков на сайте «Южный акцент».',
    groupName: 'seo_landings',
    label: 'Шаблон intro: район (плейсхолдеры {district}, {region}, {regionSuffix})',
    fieldType: SiteSettingFieldType.TEXTAREA,
    sortOrder: 0,
  },
  {
    key: 'seo_landing_subway_intro',
    value:
      'Недвижимость у метро {subway}{regionSuffix}: новостройки и квартиры с фильтрами и картой.',
    groupName: 'seo_landings',
    label: 'Шаблон intro: метро (плейсхолдеры {subway}, {region}, {regionSuffix})',
    fieldType: SiteSettingFieldType.TEXTAREA,
    sortOrder: 1,
  },
  {
    key: 'seo_landing_region_intro',
    value:
      'Каталог недвижимости{regionSuffix}: жилые комплексы, квартиры, фильтры по району и сроку сдачи.',
    groupName: 'seo_landings',
    label: 'Шаблон intro: регион ({region}, {regionSuffix})',
    fieldType: SiteSettingFieldType.TEXTAREA,
    sortOrder: 2,
  },
  {
    key: 'seo_landing_faq_json',
    value: JSON.stringify(
      [
        {
          q: 'Откуда данные о квартирах?',
          a: 'Объекты синхронизируются из официального фида застройщиков и обновляются регулярно.',
        },
        {
          q: 'Как оставить заявку?',
          a: 'Выберите объект и нажмите «Запросить консультацию» — менеджер свяжется в течение 2 часов.',
        },
      ],
      null,
      0,
    ),
    groupName: 'seo_landings',
    label: 'FAQ для SEO-лендингов каталога (JSON-массив {q,a})',
    fieldType: SiteSettingFieldType.TEXTAREA,
    sortOrder: 3,
  },
];

/** Группа настроек интеграций: не отдаётся в публичном API, редактирование секретов — только admin. */
export const INTEGRATIONS_SITE_SETTINGS_GROUP = 'integrations';
/** Служебные строки: их ведёт сервер, в «Настройках» не показываются и оттуда не меняются. */
export const MAX_KNOWN_CHATS_SETTING = 'max_known_chats';
export const FEED_BLOCK_IDS_SETTING = 'feed_block_ids';

/** Telegram и др.: только БД + админ-панель (без переменных окружения). */
export const DEFAULT_INTEGRATION_SITE_SETTINGS: Array<{
  key: string;
  value: string;
  groupName: string;
  label: string;
  fieldType: SiteSettingFieldType;
  sortOrder: number;
}> = [
  {
    key: 'telegram_bot_token',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Telegram: токен бота (выдаёт BotFather)',
    fieldType: SiteSettingFieldType.SECRET,
    sortOrder: 0,
  },
  {
    key: 'telegram_login_bot_username',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Telegram Login: username бота без @ (для виджета на сайте)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 1,
  },
  {
    key: 'yandex_maps_api_key',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label:
      'Yandex Maps: JavaScript API Key (публичный ключ для сайта; в кабинете разработчика ограничьте по HTTP Referrer)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 2,
  },
  {
    key: 'telegram_bot_internal_secret',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Telegram bot: внутренний секрет для обновления токена (x-telegram-bot-secret)',
    fieldType: SiteSettingFieldType.SECRET,
    sortOrder: 3,
  },
  {
    key: 'contacts_email',
    value: 'ug.akcent@gmail.com',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Контакты бота: Email',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 4,
  },
  {
    key: 'contacts_address',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Контакты бота: Адрес',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 5,
  },
  {
    key: 'contacts_work_hours',
    value: 'пн–пт 9:00–18:00',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Контакты бота: Режим работы',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 6,
  },
  {
    key: 'lead_webhook_url',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'CRM: адрес вебхука для новых заявок (amoCRM, Битрикс24, Make и т. п.) — получает имя, телефон, объект',
    fieldType: SiteSettingFieldType.SECRET,
    sortOrder: 10,
  },
  {
    key: 'telegram_notify_include_pd',
    value: '0',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label:
      'Telegram: присылать имя и телефон (1 — да). Серверы Telegram вне РФ — только после уведомления РКН о трансграничной передаче',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 11,
  },
  {
    key: 'max_bot_token',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'MAX: токен бота (business.max.ru → Чат-боты → Настройки)',
    fieldType: SiteSettingFieldType.SECRET,
    sortOrder: 20,
  },
  {
    key: 'max_notify_chat_id',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'MAX: chat_id чатов для уведомлений о заявках (через запятую)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 21,
  },
  {
    key: 'max_notify_include_pd',
    value: '0',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'MAX: присылать имя и телефон (1 — да); по умолчанию только номер заявки и ссылка',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 22,
  },
  {
    key: 'topnlab_appkey',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'TopnLab: ключ appkey для API колл-центра (выдаёт поддержка TopnLab)',
    fieldType: SiteSettingFieldType.SECRET,
    sortOrder: 30,
  },
  {
    key: 'topnlab_api_url',
    value: 'https://agencies-p.topnlab.ru/call/main/importClient/',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'TopnLab: адрес метода importClient (подтвердить у TopnLab вместе с выдачей ключа)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 31,
  },
  {
    key: 'topnlab_action',
    value: '1',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'TopnLab: тип сделки заявки (1 — продажа, 0 — аренда)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 32,
  },
  {
    key: 'topnlab_to_number',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'TopnLab: номер рекламного источника (to_number из «Настройки системы → Рекламные источники»), необязательно',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 33,
  },
  {
    key: 'bitrix24_webhook_url',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Битрикс24: адрес входящего вебхука с правами «CRM» (https://портал.bitrix24.ru/rest/1/код/)',
    fieldType: SiteSettingFieldType.SECRET,
    sortOrder: 34,
  },
  {
    key: 'amocrm_domain',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'amoCRM: адрес аккаунта (company.amocrm.ru)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 35,
  },
  {
    key: 'amocrm_token',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'amoCRM: долгосрочный токен (Настройки → Интеграции → своя интеграция → Ключи и доступы)',
    fieldType: SiteSettingFieldType.SECRET,
    sortOrder: 36,
  },
  {
    key: 'amocrm_pipeline_id',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'amoCRM: номер воронки для заявок с сайта (пусто — основная воронка)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 37,
  },
  {
    key: 'export_feeds_scope',
    value: 'manual',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Выгрузка на площадки: manual — только объекты агентства, all — плюс квартиры из фидов застройщиков',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 38,
  },
  {
    key: 'news_crosspost_tg_enabled',
    value: '0',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Новости → Telegram: отправлять опубликованные новости в канал (1 — да)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 40,
  },
  {
    key: 'news_crosspost_tg_chat_id',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Новости → Telegram: канал (@имя_канала или -100…); бот должен быть админом канала',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 41,
  },
  {
    key: 'news_crosspost_tg_bot_token',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Новости → Telegram: отдельный токен бота для канала (пусто — используется бот заявок)',
    fieldType: SiteSettingFieldType.SECRET,
    sortOrder: 42,
  },
  {
    key: 'news_crosspost_max_enabled',
    value: '0',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Новости → MAX: отправлять опубликованные новости в канал (1 — да); токен — бот заявок MAX',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 43,
  },
  {
    key: 'news_crosspost_max_chat_id',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Новости → MAX: chat_id канала (число, у каналов отрицательное); бот должен быть админом канала',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 44,
  },
  {
    key: 'tg_news_mtproto_session',
    value: '',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'MTProto: string session (импорт новостей из Telegram; задаётся через QR в разделе Новости)',
    fieldType: SiteSettingFieldType.SECRET,
    sortOrder: 15,
  },
  {
    key: 'listing_moderation_enabled',
    value: 'false',
    groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
    label: 'Объявления: модерация перед публикацией (агенты отправляют на review)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 16,
  },
];

/** Аналитика и подтверждение сайта: значения публичные (они всё равно видны в HTML), поэтому отдельная группа. */
export const ANALYTICS_SITE_SETTINGS_GROUP = 'analytics';

export const DEFAULT_ANALYTICS_SITE_SETTINGS: Array<{
  key: string;
  value: string;
  groupName: string;
  label: string;
  fieldType: SiteSettingFieldType;
  sortOrder: number;
}> = [
  {
    key: 'yandex_metrika_id',
    value: '',
    groupName: ANALYTICS_SITE_SETTINGS_GROUP,
    label: 'Яндекс Метрика: номер счётчика (только цифры). Грузится после согласия на cookie',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 0,
  },
  {
    key: 'yandex_verification',
    value: '',
    groupName: ANALYTICS_SITE_SETTINGS_GROUP,
    label: 'Яндекс Вебмастер: код подтверждения (content из meta yandex-verification)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 1,
  },
  {
    key: 'google_site_verification',
    value: '',
    groupName: ANALYTICS_SITE_SETTINGS_GROUP,
    label: 'Google Search Console: код подтверждения (content из meta google-site-verification)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 2,
  },
  {
    key: 'indexnow_enabled',
    value: 'false',
    groupName: ANALYTICS_SITE_SETTINGS_GROUP,
    label: 'IndexNow: сообщать Яндексу и Bing об изменённых страницах после синхронизации и публикации новостей',
    fieldType: SiteSettingFieldType.BOOLEAN,
    sortOrder: 3,
  },
  {
    key: 'indexnow_key',
    value: '',
    groupName: ANALYTICS_SITE_SETTINGS_GROUP,
    label: 'IndexNow: ключ (8–128 символов: латиница, цифры, дефис). Файл ключа сайт создаёт сам при пересборке страниц',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 4,
  },
];

/** Реквизиты оператора ПД для политики, подвала и «Контактов» (152-ФЗ ст. 18.1, 149-ФЗ ст. 10). */
export const DEFAULT_COMPANY_LEGAL_SITE_SETTINGS: Array<{
  key: string;
  value: string;
  groupName: string;
  label: string;
  fieldType: SiteSettingFieldType;
  sortOrder: number;
}> = [
  {
    key: 'legal_entity',
    value: '',
    groupName: 'company',
    label: 'Юрлицо полностью, как в ЕГРЮЛ (например, ООО «Южный акцент» или ИП Иванов Иван Иванович) — выводится в политике и подвале',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 1,
  },
  {
    key: 'legal_address',
    value: '',
    groupName: 'company',
    label: 'Юридический адрес (как в ЕГРЮЛ)',
    fieldType: SiteSettingFieldType.TEXT,
    sortOrder: 4,
  },
];

/**
 * Обложки — статика с сайта (`apps/web/public/news/covers/`, как в strict-template).
 * Относительные пути: без внешних CDN (часто блокируются).
 */
export const DEFAULT_DEMO_NEWS: Array<{
  slug: string;
  title: string;
  body: string;
  source: string;
  imageUrl: string | null;
}> = [
  {
    slug: 'obzor-novostroek-moskvy-2026',
    title: 'Обзор новостроек Москвы: что выбрать',
    body: '<p>Краткий обзор рынка новостроек Москвы и Московской области.</p>',
    source: 'Обзор',
    imageUrl: '/news/covers/construction.jpg',
  },
  {
    slug: 'ipoteka-stavki-snizheny-2026',
    title: 'Ипотечные ставки снижены до 6%',
    body: '<p>Обзор актуальных ипотечных программ и условий банков.</p>',
    source: 'Ипотека',
    imageUrl: '/news/covers/office.jpg',
  },
  {
    slug: 'novyj-zhk-na-yuge-moskvy',
    title: 'Новый жилой комплекс на юге Москвы',
    body: '<p>Анонс нового проекта на юге столицы.</p>',
    source: 'Новостройки',
    imageUrl: '/news/covers/complex.jpg',
  },
  {
    slug: 'kak-vybrat-kvartiru-sovety',
    title: 'Как выбрать квартиру: советы экспертов',
    body: '<p>Практические рекомендации при выборе квартиры в новостройке.</p>',
    source: 'Советы',
    imageUrl: '/news/covers/interior.jpg',
  },
  {
    slug: 'rynok-novostroek-prognoz-2026',
    title: 'Прогноз по рынку новостроек на 2026 год',
    body: '<p>Что ждёт покупателей: спрос, цены и география запусков.</p>',
    source: 'Аналитика',
    imageUrl: '/news/covers/office.jpg',
  },
  {
    slug: 'samoletnye-programmy-rassrochki',
    title: 'Рассрочка и trade-in: какие программы актуальны',
    body: '<p>Краткий обзор условий застройщиков и банковских партнёров.</p>',
    source: 'Финансы',
    imageUrl: '/news/covers/construction.jpg',
  },
];

/**
 * Ипотека: программы и банки для калькулятора и страницы ипотеки (формат — JSON-массив
 * [{ "name": "Семейная", "rate": 6, "note": "для семей с детьми" }]). Пусто — сайт берёт
 * программы по умолчанию (apps/web …/mortgage-math.ts), банки не показывает.
 * Правится в админке: «Настройки сайта» → «Ипотека» (таблица, не JSON руками).
 */
export const DEFAULT_MORTGAGE_SITE_SETTINGS: Array<{
  key: string;
  value: string;
  groupName: string;
  label: string;
  fieldType: SiteSettingFieldType;
  sortOrder: number;
}> = [
  {
    key: 'mortgage_programs_json',
    value: '',
    groupName: 'mortgage',
    label: 'Ипотечные программы для калькулятора (пусто — программы по умолчанию)',
    fieldType: SiteSettingFieldType.TEXTAREA,
    sortOrder: 1,
  },
  {
    key: 'mortgage_banks_json',
    value: '',
    groupName: 'mortgage',
    label: 'Банки-партнёры и их ставки (пусто — блок банков не показывается)',
    fieldType: SiteSettingFieldType.TEXTAREA,
    sortOrder: 2,
  },
];

/**
 * Каналы компании (группа «Соцсети»), добавлены 09.12 по правкам заказчика.
 * Шапка показывает Telegram, MAX и YouTube; подвал — все заполненные каналы.
 * Значения — ссылки заказчика (09.12): ставятся только при создании строки, правки из админки не трогаются.
 */
export const DEFAULT_SOCIAL_SITE_SETTINGS: Array<{
  key: string;
  value: string;
  groupName: string;
  label: string;
  fieldType: SiteSettingFieldType;
  sortOrder: number;
}> = [
  { key: 'max_url', value: 'https://max.ru/u/f9LHodD0cOL5A61v_GflEAoYdBq8VlYV5jqA0Rb4e4URuI0MSGkB5xcryEo', groupName: 'social', label: 'MAX (ссылка на канал или чат)', fieldType: SiteSettingFieldType.URL, sortOrder: 4 },
  { key: 'dzen_url', value: 'https://dzen.ru/ug_akcent', groupName: 'social', label: 'Дзен', fieldType: SiteSettingFieldType.URL, sortOrder: 5 },
  { key: 'rutube_url', value: '', groupName: 'social', label: 'Rutube', fieldType: SiteSettingFieldType.URL, sortOrder: 6 },
];
