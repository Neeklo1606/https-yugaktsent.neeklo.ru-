/**
 * Контракт эксперта: один и тот же для карточки на «О компании», персональной
 * страницы /experts/:slug и редактора в админке. Источник — API (правки из админки);
 * пока там пусто — подтверждённые данные заказчика ниже (ТЗ redesign v3, раздел 5).
 * Тот же контракт валидирует apps/api/src/modules/content/dto/update-experts.dto.ts.
 */

export type ExpertLinkType = 'max' | 'telegram' | 'telegram_channel' | 'youtube' | 'vk' | 'dzen' | 'rutube' | 'website';

export interface ExpertLink {
  id: string;
  type: ExpertLinkType;
  /** Подпись в интерфейсе: «YouTube», «Telegram-канал» */
  title: string;
  /** Короткая подпись под названием: @ug.akcent */
  handle?: string;
  url: string;
  visible: boolean;
}

export interface ExpertVideo {
  id: string;
  title: string;
  url: string;
  /** Превью; без него показываем нейтральную плашку, а не чужую картинку */
  previewUrl?: string;
  priority: number;
  visible: boolean;
}

export interface ExpertGuide {
  id: string;
  title: string;
  description?: string;
  /** PDF; без файла гайд в публичной версии не показывается */
  fileUrl?: string;
  published: boolean;
}

export interface ExpertPhone {
  id: string;
  label: string;
  value: string;
  note?: string;
}

export type ExpertCtaTarget = 'max' | 'telegram_channel' | 'lead_form';

export interface ExpertProfile {
  slug: string;
  fullName: string;
  /** «Эксперт по новостройкам Юга России · кредитный брокер» */
  role: string;
  /** «Опыт более 8 лет» — только формулировка заказчика */
  experience?: string;
  city?: string;
  /** Портрет от заказчика; пока нет — нейтральная плашка с инициалами.
   *  Для файлов вида /experts/<slug>-960.jpg рядом лежат -480.jpg и .webp — см. expertPhotoSources */
  photoUrl?: string;
  coverUrl?: string;
  /** Экспертная позиция одной фразой — блок «О компании» на главной */
  summary?: string;
  /** Короткое приветствие для первого экрана */
  intro: string;
  /** Абзацы «О себе» — текст заказчика, разбитый на смысловые куски */
  about: string[];
  /** Рубрики и проекты */
  projects: { id: string; title: string; description: string }[];
  links: ExpertLink[];
  videos: ExpertVideo[];
  guides: ExpertGuide[];
  phones: ExpertPhone[];
  address?: string;
  primaryCta: ExpertCtaTarget;
  showOnTeamPage: boolean;
  seo: { title: string; description: string };
  published: boolean;
}

export const VLADISLAV_SLUG = 'vladislav-goncharov';

export const NINA_SLUG = 'nina-fedorets';

export const ANASTASIA_SLUG = 'anastasia-zhumabaeva';

/** Данные и тексты — от заказчика (ТЗ v3, разделы 5.3–5.4; правки 09.12). Ничего не додумывать. */
export const EXPERT_SEED: ExpertProfile[] = [
  {
    slug: VLADISLAV_SLUG,
    fullName: 'Владислав Гончаров',
    // Правка заказчика 09.12: под фото — «Основатель компании»
    role: 'Основатель компании',
    experience: 'Опыт более 8 лет',
    city: 'Анапа',
    // Портрет от заказчика (файл VLAD.jpeg), уменьшенные копии лежат в public/experts
    photoUrl: '/experts/vladislav-goncharov-960.jpg',
    summary:
      'Основатель агентства, эксперт по новостройкам Анапы и Юга России. Более 8 лет — в недвижимости, кредитном брокеридже и финансовом консультировании по инвестициям в недвижимость.',
    intro: 'Друзья, приветствую! Я Владислав Гончаров — эксперт по новостройкам Анапы и всего Юга России.',
    about: [
      'Более 8 лет я работаю в сфере недвижимости, кредитного брокериджа и финансового консультирования по инвестициям в недвижимость.',
      'Специализируюсь на новостройках Анапы и всего Юга России. Помогаю своим клиентам не просто выбрать квартиру, а найти действительно подходящий объект с учётом их целей, финансовых возможностей и инвестиционных перспектив.',
      'Сейчас развиваю рубрику «Проверено с Домклик», снимаю полезные видеообзоры Анапы, знакомлю с городом, жилыми комплексами и особенностями рынка недвижимости.',
      'В своих каналах делюсь актуальными новостями рынка, интересными кейсами, полезной аналитикой и горячими предложениями.',
      'Я открыт к общению и всегда рад делиться своим опытом. Записывайтесь на личную консультацию — вместе найдём лучшее решение для ваших задач!',
      'Немного обо мне вне работы: я люблю активный образ жизни и постоянное движение. Много лет занимался плаванием и боксом, увлекаюсь сноубордом, люблю пробовать новое и открывать для себя неизведанное.',
      'Верю, что развитие не должно останавливаться, поэтому всегда стремлюсь к новым горизонтам, впечатлениям и достижениям — как в профессии, так и в жизни!',
    ],
    projects: [
      {
        id: 'domclick-rubric',
        title: 'Рубрика «Проверено с Домклик»',
        description: 'Видеообзоры новостроек Анапы — рубрика Владислава.',
      },
    ],
    links: [
      { id: 'max', type: 'max', title: 'MAX', handle: 'Личные сообщения', url: 'https://max.ru/u/f9LHodD0cOL5A61v_GflEAoYdBq8VlYV5jqA0Rb4e4URuI0MSGkB5xcryEo', visible: true },
      { id: 'tg-channel', type: 'telegram_channel', title: 'Telegram-канал', handle: '@ug_akcent', url: 'https://t.me/ug_akcent', visible: true },
      { id: 'youtube', type: 'youtube', title: 'YouTube', handle: '@ug.akcent', url: 'https://youtube.com/@ug.akcent?si=ORTJwOLs0oHjM5U1', visible: true },
      { id: 'dzen', type: 'dzen', title: 'Дзен', handle: 'ug_akcent', url: 'https://dzen.ru/ug_akcent', visible: true },
      { id: 'vk', type: 'vk', title: 'ВКонтакте', handle: 'ug_novostroyki', url: 'https://vk.ru/ug_novostroyki', visible: true },
    ],
    videos: [],
    guides: [],
    phones: [
      { id: 'federal', label: 'По России', value: '8-800-234-57-15', note: 'Звонок бесплатный' },
      { id: 'anapa', label: 'Анапа', value: '+7 (918) 477-99-85' },
    ],
    address: 'Анапа, ул. Терская, 88',
    primaryCta: 'max',
    showOnTeamPage: true,
    seo: {
      title: 'Владислав Гончаров — основатель агентства «Южный Акцент»',
      description:
        'Владислав Гончаров: основатель агентства, эксперт по новостройкам Анапы и всего Юга, кредитный брокер. Опыт более 8 лет. Видеообзоры, каналы и личная консультация.',
    },
    published: true,
  },
  {
    slug: NINA_SLUG,
    fullName: 'Нина Федорец',
    role: 'Эксперт по недвижимости Юга России',
    experience: 'Более 20 лет опыта в продажах',
    city: 'Анапа',
    // Портрет от заказчика (09.12), обрезан под 2:3, копии -480/-960 в public/experts
    photoUrl: '/experts/nina-fedorets-960.jpg',
    summary:
      'Эксперт по недвижимости Юга России: вторичный рынок и новостройки Анапы, Краснодарского края и Республики Адыгея. Более 20 лет опыта в продажах.',
    intro: 'Более 20 лет опыта в продажах и настоящая любовь к своему делу!',
    about: [
      'Сильный эксперт в сфере недвижимости Юга России, который прекрасно разбирается как во вторичном рынке, так и в новостройках. Отлично знает рынок Анапы, Краснодарского края и Республики Адыгея, ориентируется в инвестиционных возможностях регионов и видит перспективы там, где другие их ещё не заметили.',
      'Партнёр надёжных застройщиков, знает рынок изнутри и всегда поможет найти именно тот объект, который отвечает вашим целям и ожиданиям: для жизни, отдыха или выгодных инвестиций.',
      'Любимица клиентов, которая умеет слышать, понимать и находить решения даже в самых непростых ситуациях. Для неё важно не просто провести сделку, а выстроить доверительные отношения и стать человеком, к которому всегда можно обратиться за советом и помощью.',
      'А за пределами работы — человек, который искренне любит жизнь во всех её проявлениях! Обожает людей, путешествия, горные лыжи, море и новые впечатления. И, конечно, своего пушистого любимца — кота Сёму.',
      '«Люблю своё дело, ценю людей и точно знаю: недвижимость — это не просто квадратные метры, это истории, мечты и новые возможности!»',
    ],
    projects: [],
    links: [],
    videos: [],
    guides: [],
    phones: [{ id: 'mobile', label: 'Телефон', value: '8 (988) 322-39-37' }],
    primaryCta: 'lead_form',
    showOnTeamPage: true,
    seo: {
      title: 'Нина Федорец — эксперт по недвижимости Юга России',
      description:
        'Нина Федорец: эксперт по недвижимости Юга России, более 20 лет опыта в продажах. Новостройки и вторичный рынок Анапы, Краснодарского края и Адыгеи.',
    },
    published: true,
  },
  {
    slug: ANASTASIA_SLUG,
    fullName: 'Анастасия Жумабаева',
    role: 'Эксперт по недвижимости',
    experience: 'Более 10 лет',
    city: 'Анапа',
    // Портрет от заказчика (09.12, день 2), обрезан под 2:3, копии -480/-960 в public/experts
    photoUrl: '/experts/anastasia-zhumabaeva-960.jpg',
    summary:
      'Эксперт по недвижимости: рынок Анапы и Республики Адыгея. Более 10 лет помогает людям находить решения в сфере недвижимости и сопровождает сделку на всех этапах.',
    intro: 'Ваш надёжный эксперт по недвижимости!',
    about: [
      'Более 10 лет я помогаю людям находить идеальные решения в сфере недвижимости. Отлично знаю рынок Анапы и Республики Адыгея, слежу за его изменениями и всегда готова предложить клиентам лучшие варианты с учётом их пожеланий и возможностей.',
      'Для меня каждый клиент — это прежде всего человек со своими мечтами, целями и ожиданиями. Я умею слушать, слышать и понимать, что действительно нужно человеку. Внимательно отношусь к каждому запросу, ценю доверие и сопровождаю сделку на всех этапах.',
      'Я целеустремлённая, энергичная, позитивная и коммуникабельная. Люблю свою работу и искренне радуюсь, когда мои клиенты находят именно то, что искали!',
      'Моя главная задача — не просто продать или купить недвижимость, а помочь вам сделать правильный выбор и обрести место, которое станет вашим домом или выгодным вложением.',
      'Со мной легко общаться, приятно работать и спокойно идти к результату!',
      'Ваши цели — моя работа, ваше доверие — моя главная ценность!',
    ],
    projects: [],
    links: [],
    videos: [],
    guides: [],
    phones: [{ id: 'mobile', label: 'Телефон', value: '+7 (988) 667-23-77' }],
    primaryCta: 'lead_form',
    showOnTeamPage: true,
    seo: {
      title: 'Анастасия Жумабаева — эксперт по недвижимости',
      description:
        'Анастасия Жумабаева: эксперт по недвижимости, более 10 лет опыта. Рынок Анапы и Республики Адыгея, сопровождение сделки на всех этапах.',
    },
    published: true,
  },
];

/* ─── Источник данных ─── */

/**
 * Правки из админки хранятся на сервере (site_settings.experts_json):
 * GET /content/experts — публичный, PUT /admin/content/experts — редактор.
 * Пока ничего не сохраняли, API отвечает experts=null и сайт показывает EXPERT_SEED.
 */
export interface ExpertsResponse {
  experts: ExpertProfile[] | null;
  updatedAt: string | null;
}

export const EXPERTS_PUBLIC_PATH = '/content/experts';
export const EXPERTS_ADMIN_PATH = '/admin/content/experts';

/** Ответ API → список для показа: null (ещё не сохраняли) или битый ответ → встроенные данные */
export function resolveExperts(res: ExpertsResponse | null | undefined): ExpertProfile[] {
  return Array.isArray(res?.experts) ? res.experts : EXPERT_SEED;
}

/** Синхронный поиск по встроенным данным (мета-теги до загрузки API) или по переданному списку */
export function getExpert(slug: string, experts: ExpertProfile[] = EXPERT_SEED): ExpertProfile | null {
  return experts.find((e) => e.slug === slug) ?? null;
}

/** Осталось для плашек других демо-экранов админки (тема, источники данных) */
export function isExpertDemoEditingEnabled(): boolean {
  return (
    import.meta.env.DEV ||
    import.meta.env.VITE_STAGING_READONLY === '1' ||
    import.meta.env.VITE_ADMIN_DEMO_EDITING === '1'
  );
}

/* ─── Публичное представление ─── */

const SITE_URL =
  (import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined)?.replace(/\/+$/, '') || 'https://yugaktsent.neeklo.ru';

/** Абсолютный канонический адрес — для QR и «Скопировать ссылку». Никогда не localhost. */
export function expertCanonicalUrl(slug: string): string {
  return `${SITE_URL}/experts/${slug}`;
}

export function expertPath(slug: string): string {
  return `/experts/${slug}`;
}

/** Только то, что можно показывать: видимое, с адресом, с файлом */
export function publicExpertView(p: ExpertProfile) {
  const isHttp = (u?: string) => !!u && /^https?:\/\//i.test(u.trim());
  return {
    links: p.links.filter((l) => l.visible && isHttp(l.url)),
    videos: p.videos.filter((v) => v.visible && isHttp(v.url)).sort((a, b) => a.priority - b.priority),
    guides: p.guides.filter((g) => g.published && isHttp(g.fileUrl)),
    phones: p.phones.filter((ph) => ph.value.replace(/\D/g, '').length >= 10),
  };
}

export function expertInitials(fullName: string): string {
  return fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

/** tel:-ссылка: 8-800 оставляем как есть, мобильные приводим к +7 */
export function phoneHref(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.startsWith('8800')) return `tel:${digits}`;
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) return `tel:+7${digits.slice(1)}`;
  return `tel:${digits}`;
}

/**
 * Уменьшенные копии портрета для srcset. Работает для файлов из public/experts
 * (<имя>-960.jpg + -480.jpg и .webp рядом); для загруженных из админки — только исходный адрес.
 */
export function expertPhotoSources(url?: string): { webp?: string; jpg?: string } {
  const m = url?.match(/^(\/experts\/[\w-]+)-960\.jpg$/);
  if (!m) return {};
  return {
    webp: `${m[1]}-480.webp 480w, ${m[1]}-960.webp 960w`,
    jpg: `${m[1]}-480.jpg 480w, ${m[1]}-960.jpg 960w`,
  };
}

/** Абсолютный адрес картинки — для og:image и JSON-LD */
export function absoluteSiteUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `${SITE_URL}${url.startsWith('/') ? '' : '/'}${url}`;
}

/* ─── Новый сотрудник (админка → «Эксперты» → «Добавить сотрудника») ─── */

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/** «Анна Петрова» → «anna-petrova» (адрес /experts/anna-petrova) */
export function slugifyExpertName(fullName: string): string {
  const s = fullName
    .toLowerCase()
    .replace(/[а-яё]/g, (c) => TRANSLIT[c] ?? c)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || 'sotrudnik';
}

/**
 * Карточка нового сотрудника: адрес из имени (без повторов), в «Команду» на «О компании»
 * попадёт, как только редактор включит «Страница опубликована».
 */
export function newExpertProfile(fullName: string, takenSlugs: Iterable<string>): ExpertProfile {
  const taken = new Set(takenSlugs);
  const base = slugifyExpertName(fullName);
  let slug = base;
  for (let i = 2; taken.has(slug); i += 1) slug = `${base}-${i}`;
  const name = fullName.trim().replace(/\s+/g, ' ');
  return {
    slug,
    fullName: name,
    role: '',
    city: 'Анапа',
    intro: '',
    about: [],
    projects: [],
    links: [],
    videos: [],
    guides: [],
    phones: [],
    primaryCta: 'lead_form',
    showOnTeamPage: true,
    seo: { title: '', description: '' },
    published: false,
  };
}
