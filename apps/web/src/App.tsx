import { QueryClient, QueryClientProvider, hydrate } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import ScrollToTop from "./components/ScrollToTop";
import { NavProgress, PageEnter, useIntentPrefetch } from "@/shared/app-feel/AppFeel";
import { Suspense, lazy, useEffect, useLayoutEffect, useState } from "react";
import { lazyWithReload } from "@/shared/lib/lazy-route";
import RouteErrorBoundary from "@/shared/components/RouteErrorBoundary";
import { AuthProvider, useAuth, useAuthState } from "@/shared/hooks/useAuth";
import AuthSessionSync from "@/shared/components/AuthSessionSync";
import { RequireAuth } from "@/shared/components/RequireAuth";
import SeoRouteMeta from "@/shared/components/SeoRouteMeta";
import SeoJsonLd from "@/shared/components/SeoJsonLd";
import StagingBadge from "@/shared/components/StagingBadge";
import CookieBanner from "@/shared/components/CookieBanner";
import AnalyticsLoader from "@/shared/components/AnalyticsLoader";
import ThemeBootstrap from "@/shared/theme/ThemeBootstrap";
import { SHARE_EVENT } from "@/lib/share-event";

// Main pages
const RedesignIndex = lazyWithReload(() => import("./redesign/pages/RedesignIndex"));
const RedesignCatalog = lazyWithReload(() => import("./redesign/pages/RedesignCatalog"));
const RedesignComplex = lazyWithReload(() => import("./redesign/pages/RedesignComplex"));
const RedesignApartment = lazyWithReload(() => import("./redesign/pages/RedesignApartment"));
const RedesignListingDetail = lazyWithReload(() => import("./redesign/pages/RedesignListingDetail"));
const RedesignMap = lazyWithReload(() => import("./redesign/pages/RedesignMap"));
const RedesignMortgage = lazyWithReload(() => import("./redesign/pages/RedesignMortgage"));

// Catalog sub-pages

// Detail / utility pages
const Presentation = lazyWithReload(() => import("./pages/Presentation"));
const ListingPresentation = lazyWithReload(() => import("./pages/ListingPresentation"));
const Favorites = lazyWithReload(() => import("./pages/Favorites"));
const Contacts = lazyWithReload("./pages/Contacts", () => import("./pages/Contacts"));
const Privacy = lazyWithReload("./pages/Privacy", () => import("./pages/Privacy"));
const Terms = lazyWithReload("./pages/Terms", () => import("./pages/Terms"));
const Cookies = lazyWithReload("./pages/Cookies", () => import("./pages/Cookies"));
const PersonalDataConsent = lazyWithReload("./pages/PersonalDataConsent", () => import("./pages/PersonalDataConsent"));
const AboutCompany = lazyWithReload("./pages/AboutCompany", () => import("./pages/AboutCompany"));
const ExpertPage = lazyWithReload(() => import("./pages/ExpertPage"));

// Вход: сайт — лендинг без личных кабинетов, форма нужна только для админки
const Login = lazyWithReload("./pages/Login", () => import("./pages/Login"));

// News
const News = lazyWithReload("./pages/News", () => import("./pages/News"));
const NewsDetail = lazyWithReload("./pages/NewsDetail", () => import("./pages/NewsDetail"));

// Admin
const AdminLayout = lazyWithReload('AdminLayout', () => import("./admin/layout/AdminLayout"));
const AdminDashboard = lazyWithReload('AdminDashboard', () => import("./admin/pages/AdminDashboard"));
const AdminPages = lazyWithReload('AdminPages', () => import("./admin/pages/AdminPages"));
const AdminPageEditor = lazyWithReload('AdminPageEditor', () => import("./admin/pages/AdminPageEditor"));
const AdminMedia = lazyWithReload('AdminMedia', () => import("./admin/pages/AdminMedia"));
const AdminUsers = lazyWithReload('AdminUsers', () => import("./admin/pages/AdminUsers"));
const AdminAgentsListPage = lazyWithReload('AdminAgentsListPage', () => import("./admin/pages/AdminAgentsListPage"));
const AdminAgentEditPage = lazyWithReload('AdminAgentEditPage', () => import("./admin/pages/AdminAgentEditPage"));
const AdminSettings = lazyWithReload('AdminSettings', () => import("./admin/pages/AdminSettings"));
const AdminIntegrations = lazyWithReload('AdminIntegrations', () => import("./admin/pages/AdminIntegrations"));
const AdminCrmConnect = lazyWithReload('AdminCrmConnect', () => import("./admin/pages/AdminCrmConnect"));
const AdminExportFeeds = lazyWithReload('AdminExportFeeds', () => import("./admin/pages/AdminExportFeeds"));
const AdminAiSettings = lazyWithReload('AdminAiSettings', () => import("./admin/pages/AdminAiSettings"));
const AdminDocs = lazyWithReload('AdminDocs', () => import("./admin/pages/AdminDocs"));
const AdminAudit = lazyWithReload('AdminAudit', () => import("./admin/pages/AdminAudit"));
const AdminRequests = lazyWithReload('AdminRequests', () => import("./admin/pages/AdminRequests"));
const AdminOpsCenter = lazyWithReload('AdminOpsCenter', () => import("./admin/pages/AdminOpsCenter"));
const AdminRequestDetail = lazyWithReload('AdminRequestDetail', () => import("./admin/pages/AdminRequestDetail"));
const AdminConversationsPage = lazyWithReload('AdminConversationsPage', () => import("./admin/pages/AdminConversationsPage"));
const AdminTasksPage = lazyWithReload('AdminTasksPage', () => import("./admin/pages/AdminTasksPage"));
const AdminTrustPage = lazyWithReload('AdminTrustPage', () => import("./admin/pages/AdminTrustPage"));
const AdminSystemPage = lazyWithReload('AdminSystemPage', () => import("./admin/pages/AdminSystemPage"));
const AdminBillingPage = lazyWithReload('AdminBillingPage', () => import("./admin/pages/AdminBillingPage"));
const AdminEcosystemPage = lazyWithReload('AdminEcosystemPage', () => import("./admin/pages/AdminEcosystemPage"));
const AdminTelegramNotify = lazyWithReload('AdminTelegramNotify', () => import("./admin/pages/AdminTelegramNotify"));
const AdminBlocks = lazyWithReload('AdminBlocks', () => import("./admin/pages/AdminBlocks"));
const AdminBlockEditor = lazyWithReload('AdminBlockEditor', () => import("./admin/pages/AdminBlockEditor"));
const AdminBuildings = lazyWithReload('AdminBuildings', () => import("./admin/pages/AdminBuildings"));
const AdminMyListings = lazyWithReload('AdminMyListings', () => import("./admin/pages/AdminMyListings"));
const AdminListings = lazyWithReload('AdminListings', () => import("./admin/pages/AdminListings"));
const AdminSellers = lazyWithReload('AdminSellers', () => import("./admin/pages/AdminSellers"));
const AdminManualListing = lazyWithReload('AdminManualListing', () => import("./admin/pages/AdminManualListing"));
const AdminListingWizard = lazyWithReload('AdminListingWizard', () => import("./admin/pages/AdminListingWizard"));
const AdminModerationListings = lazyWithReload('AdminModerationListings', () => import("./admin/pages/AdminModerationListings"));
const AdminModerationReview = lazyWithReload('AdminModerationReview', () => import("./admin/pages/AdminModerationReview"));
const AdminListingsPromotions = lazyWithReload('AdminListingsPromotions', () => import("./admin/pages/AdminListingsPromotions"));
const AdminManualHouse = lazyWithReload('AdminManualHouse', () => import("./admin/pages/AdminManualHouse"));
const AdminManualLand = lazyWithReload('AdminManualLand', () => import("./admin/pages/AdminManualLand"));
const AdminManualCommercial = lazyWithReload('AdminManualCommercial', () => import("./admin/pages/AdminManualCommercial"));
const AdminManualParking = lazyWithReload('AdminManualParking', () => import("./admin/pages/AdminManualParking"));
const AdminNewsAutomation = lazyWithReload('AdminNewsAutomation', () => import("./admin/pages/AdminNewsAutomation"));
const AdminNews = lazyWithReload('AdminNews', () => import("./admin/pages/AdminNews"));
const AdminRegions = lazyWithReload('AdminRegions', () => import("./admin/pages/AdminRegions"));
const AdminHomepage = lazyWithReload('AdminHomepage', () => import("./admin/pages/AdminHomepage"));
const AdminBanners = lazyWithReload('AdminBanners', () => import("./admin/pages/AdminBanners"));
const AdminReference = lazyWithReload('AdminReference', () => import("./admin/pages/AdminReference"));
const AdminDataSources = lazyWithReload('AdminDataSources', () => import("./admin/pages/AdminDataSources"));
const AdminThemeBuilder = lazyWithReload('AdminThemeBuilder', () => import("./admin/pages/AdminThemeBuilder"));
const AdminExperts = lazyWithReload('AdminExperts', () => import("./admin/pages/AdminExperts"));
const AdminExpertEditor = lazyWithReload('AdminExpertEditor', () => import("./admin/pages/AdminExpertEditor"));
const EditorPage = lazyWithReload('EditorPage', () => import("./admin/components/editor/EditorPage"));

const NotFound = lazyWithReload(() => import("./pages/NotFound"));
// Посадочные под поисковые кластеры: город × комнаты × срок, участки, «Как мы работаем» (SEO/GEO 18.12)
const SeoLanding = lazyWithReload(() => import("./pages/SeoLanding"));

import { CRM_QUERY_DEFAULTS } from "@/admin/lib/crm-query-options";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: CRM_QUERY_DEFAULTS,
  },
});

/*
 * Пререндер (scripts/prerender-seo.mjs + src/ssr/prerender-entry.tsx) кладёт в страницу
 * готовую разметку первого экрана (#ssr-shell) и данные запросов (window.__YUG_RQ__).
 * Данные сразу попадают в кэш: первый рендер приложения совпадает с разметкой, без цепочки
 * запросов. Устаревшие данные перезапрашиваются в фоне как обычно.
 */
{
  const w = window as Window & { __YUG_RQ__?: unknown };
  if (w.__YUG_RQ__) {
    try {
      hydrate(queryClient, w.__YUG_RQ__);
    } catch {
      /* битые данные — просто грузим заново */
    }
    delete w.__YUG_RQ__;
  }
}

/** Убирает пререндеренную оболочку в том же кадре, когда приложение отрисовало страницу */
const RemoveSsrShell = () => {
  useLayoutEffect(() => {
    document.getElementById("ssr-shell")?.remove();
  }, []);
  return null;
};

/** Только для самой первой загрузки: тонкая полоса сверху вместо спиннера на весь экран */
const Loading = () => (
  <div role="progressbar" aria-label="Загрузка" className="fixed inset-x-0 top-0 z-[200] h-0.5 overflow-hidden bg-primary/15">
    <div className="h-full w-1/3 animate-[loading-bar_1.1s_ease-in-out_infinite] bg-primary" />
  </div>
);

const AdminIndexRedirect = () => {
  const { user } = useAuth();
  if (user?.role === 'agent') return <Navigate to="/admin/my-listings" replace />;
  if (user?.role === 'manager') return <Navigate to="/admin/requests" replace />;
  return <AdminDashboard />;
};

const AppRoutes = () => (
  <RouteErrorBoundary scope="app-routes">
    <Routes>
    {/* Main */}
    <Route path="/" element={<RedesignIndex />} />
    <Route path="/catalog" element={<RedesignCatalog />} />
    <Route path="/catalog/apartments" element={<Navigate to="/catalog?type=apartments" replace />} />
    <Route path="/catalog/houses" element={<Navigate to="/catalog?type=houses" replace />} />
    <Route path="/catalog/land" element={<Navigate to="/catalog?type=land" replace />} />
    <Route path="/catalog/commercial" element={<Navigate to="/catalog?type=commercial" replace />} />
    <Route path="/complex/:slug" element={<RedesignComplex />} />
    <Route path="/apartment/:id" element={<RedesignApartment />} />
    <Route path="/listing/:id" element={<RedesignListingDetail />} />
    <Route path="/presentation/listing/:listingId" element={<ListingPresentation />} />
    <Route path="/presentation/:slug" element={<Presentation />} />
    <Route path="/map" element={<RedesignMap />} />
    <Route path="/mortgage" element={<RedesignMortgage />} />
    {/* Сравнение, подборки и профили агентств LiveGrid сняты с публичной части (план сдачи, D9) */}
    <Route path="/compare" element={<Navigate to="/favorites" replace />} />
    {/* Избранное живёт в localStorage — регистрация для него не нужна */}
    <Route path="/favorites" element={<Favorites />} />
    <Route path="/account/*" element={<Navigate to="/favorites" replace />} />
    <Route path="/contacts" element={<Contacts />} />
    <Route path="/about" element={<AboutCompany />} />
    <Route path="/novostroyki/*" element={<SeoLanding />} />
    <Route path="/uchastki/*" element={<SeoLanding />} />
    <Route path="/kak-my-rabotaem" element={<SeoLanding />} />
    {/* Постоянный адрес визитки эксперта: на него ведут QR-коды, slug не менять */}
    <Route path="/experts/:slug" element={<ExpertPage />} />
    <Route path="/selection" element={<Navigate to="/catalog" replace />} />
    <Route path="/selections/:token" element={<Navigate to="/catalog" replace />} />
    <Route path="/privacy" element={<Privacy />} />
    <Route path="/terms" element={<Terms />} />
    <Route path="/cookies" element={<Cookies />} />
    <Route path="/personal-data-consent" element={<PersonalDataConsent />} />

    <Route path="/agency/*" element={<Navigate to="/about" replace />} />

    {/* Вход только в админку: публичной регистрации на лендинге нет */}
    <Route path="/login" element={<Login />} />
    <Route path="/register" element={<Navigate to="/login" replace />} />
    <Route path="/forgot-password" element={<Navigate to="/login" replace />} />
    <Route path="/reset-password" element={<Navigate to="/login" replace />} />
    <Route path="/profile" element={<Navigate to="/login" replace />} />

    {/* News */}
    <Route path="/news" element={<News />} />
    <Route path="/news/:slug" element={<NewsDetail />} />

    {/* Admin — protected, requires editor+ role */}
    <Route path="/admin" element={<RequireAuth roles={['admin', 'editor', 'manager', 'agent']}><AdminLayout /></RequireAuth>}>
      <Route index element={<RequireAuth roles={['admin', 'editor', 'manager', 'agent']}><AdminIndexRedirect /></RequireAuth>} />
      <Route path="pages" element={<RequireAuth roles={['admin', 'editor']}><AdminPages /></RequireAuth>} />
      <Route path="page-editor/:slug" element={<RequireAuth roles={['admin', 'editor']}><AdminPageEditor /></RequireAuth>} />
      <Route path="ops" element={<RequireAuth roles={['admin', 'editor', 'manager']}><AdminOpsCenter /></RequireAuth>} />
      <Route path="requests" element={<RequireAuth roles={['admin', 'editor', 'manager']}><AdminRequests /></RequireAuth>} />
      <Route path="requests/:id" element={<RequireAuth roles={['admin', 'editor', 'manager']}><AdminRequestDetail /></RequireAuth>} />
      <Route path="tasks" element={<RequireAuth roles={['admin', 'editor', 'manager']}><AdminTasksPage /></RequireAuth>} />
      <Route path="trust" element={<RequireAuth roles={['admin', 'editor', 'manager']}><AdminTrustPage /></RequireAuth>} />
      <Route path="system" element={<RequireAuth roles={['admin', 'editor']}><AdminSystemPage /></RequireAuth>} />
      <Route path="billing" element={<RequireAuth roles={['admin', 'editor', 'manager']}><AdminBillingPage /></RequireAuth>} />
      <Route path="ecosystem" element={<RequireAuth roles={['admin', 'editor', 'manager']}><AdminEcosystemPage /></RequireAuth>} />
      <Route path="conversations" element={<RequireAuth roles={['admin', 'editor', 'manager', 'agent']}><AdminConversationsPage /></RequireAuth>} />
      <Route path="telegram-notify" element={<RequireAuth roles={['admin']}><AdminTelegramNotify /></RequireAuth>} />
      <Route path="audit" element={<RequireAuth roles={['admin']}><AdminAudit /></RequireAuth>} />
      <Route path="blocks" element={<RequireAuth roles={['admin', 'editor']}><AdminBlocks /></RequireAuth>} />
      <Route path="blocks/:id" element={<RequireAuth roles={['admin', 'editor']}><AdminBlockEditor /></RequireAuth>} />
      <Route path="builders" element={<Navigate to="/admin/reference?tab=builders" replace />} />
      <Route path="buildings" element={<RequireAuth roles={['admin', 'editor']}><AdminBuildings /></RequireAuth>} />
      <Route path="my-listings" element={<RequireAuth roles={['agent', 'manager', 'admin', 'editor']}><AdminMyListings /></RequireAuth>} />
      <Route path="listings" element={<AdminListings />} />
      <Route path="sellers" element={<RequireAuth roles={['admin', 'editor', 'manager', 'agent']}><AdminSellers /></RequireAuth>} />
      <Route path="listings/wizard/new" element={<RequireAuth roles={['admin', 'editor', 'manager', 'agent']}><AdminListingWizard /></RequireAuth>} />
      <Route path="listings/wizard/:listingId/edit" element={<RequireAuth roles={['admin', 'editor', 'manager', 'agent']}><AdminListingWizard /></RequireAuth>} />
      <Route path="moderation/listings" element={<RequireAuth roles={['admin', 'editor', 'manager']}><AdminModerationListings /></RequireAuth>} />
      <Route path="moderation/listings/:listingId" element={<RequireAuth roles={['admin', 'editor', 'manager']}><AdminModerationReview /></RequireAuth>} />
      <Route path="listings/promotions" element={<RequireAuth roles={['admin', 'editor', 'manager']}><AdminListingsPromotions /></RequireAuth>} />
      <Route path="listings/manual/new" element={<RequireAuth roles={['admin', 'editor', 'agent']}><AdminManualListing /></RequireAuth>} />
      <Route path="listings/manual/:listingId/edit" element={<RequireAuth roles={['admin', 'editor', 'agent']}><AdminManualListing /></RequireAuth>} />
      <Route path="listings/manual-house/new" element={<RequireAuth roles={['admin', 'editor', 'agent']}><AdminManualHouse /></RequireAuth>} />
      <Route path="listings/manual-house/:listingId/edit" element={<RequireAuth roles={['admin', 'editor', 'agent']}><AdminManualHouse /></RequireAuth>} />
      <Route path="listings/manual-land/new" element={<RequireAuth roles={['admin', 'editor', 'agent']}><AdminManualLand /></RequireAuth>} />
      <Route path="listings/manual-land/:listingId/edit" element={<RequireAuth roles={['admin', 'editor', 'agent']}><AdminManualLand /></RequireAuth>} />
      <Route path="listings/manual-commercial/new" element={<RequireAuth roles={['admin', 'editor', 'agent']}><AdminManualCommercial /></RequireAuth>} />
      <Route path="listings/manual-commercial/:listingId/edit" element={<RequireAuth roles={['admin', 'editor', 'agent']}><AdminManualCommercial /></RequireAuth>} />
      <Route path="listings/manual-parking/new" element={<RequireAuth roles={['admin', 'editor', 'agent']}><AdminManualParking /></RequireAuth>} />
      <Route path="listings/manual-parking/:listingId/edit" element={<RequireAuth roles={['admin', 'editor', 'agent']}><AdminManualParking /></RequireAuth>} />
      {/* Импорт TrendAgent не используется: фиды ЖК — в «Фиды и источники» */}
      <Route path="feed-import" element={<Navigate to="/admin/data-sources" replace />} />
      <Route path="feed-links" element={<Navigate to="/admin/data-sources" replace />} />
      <Route path="news/automation" element={<RequireAuth roles={['admin']}><AdminNewsAutomation /></RequireAuth>} />
      <Route path="news" element={<RequireAuth roles={['admin', 'editor']}><AdminNews /></RequireAuth>} />
      <Route path="regions" element={<RequireAuth roles={['admin', 'editor']}><AdminRegions /></RequireAuth>} />
      <Route path="reference" element={<RequireAuth roles={['admin', 'editor']}><AdminReference /></RequireAuth>} />
      <Route path="homepage" element={<RequireAuth roles={['admin', 'editor']}><AdminHomepage /></RequireAuth>} />
      <Route path="banners" element={<RequireAuth roles={['admin', 'editor']}><AdminBanners /></RequireAuth>} />
      <Route path="data-sources" element={<RequireAuth roles={['admin', 'editor']}><AdminDataSources /></RequireAuth>} />
      <Route path="theme" element={<RequireAuth roles={['admin', 'editor']}><AdminThemeBuilder /></RequireAuth>} />
      <Route path="experts" element={<RequireAuth roles={['admin', 'editor']}><AdminExperts /></RequireAuth>} />
      <Route path="experts/:slug" element={<RequireAuth roles={['admin', 'editor']}><AdminExpertEditor /></RequireAuth>} />
      <Route path="media" element={<RequireAuth roles={['admin', 'editor']}><AdminMedia /></RequireAuth>} />
      <Route path="users" element={<RequireAuth roles={['admin']}><AdminUsers /></RequireAuth>} />
      <Route path="agents" element={<RequireAuth roles={['admin', 'editor', 'manager']}><AdminAgentsListPage /></RequireAuth>} />
      <Route path="agents/:userId" element={<RequireAuth roles={['admin', 'editor', 'manager']}><AdminAgentEditPage /></RequireAuth>} />
      <Route path="settings" element={<RequireAuth roles={['admin', 'editor']}><AdminSettings /></RequireAuth>} />
      <Route path="integrations" element={<RequireAuth roles={['admin']}><AdminIntegrations /></RequireAuth>} />
      <Route path="crm-connect" element={<RequireAuth roles={['admin']}><AdminCrmConnect /></RequireAuth>} />
      <Route path="export-feeds" element={<RequireAuth roles={['admin', 'editor']}><AdminExportFeeds /></RequireAuth>} />
      <Route path="settings/ai" element={<RequireAuth roles={['admin']}><AdminAiSettings /></RequireAuth>} />
      {/* «Токены» не сохраняли даже черновик — раздел заменён темой сайта */}
      <Route path="tokens" element={<Navigate to="/admin/theme" replace />} />
      <Route path="docs" element={<AdminDocs />} />
    </Route>
    <Route path="/admin/editor/:pageId" element={<RequireAuth roles={['admin', 'editor']}><EditorPage /></RequireAuth>} />

    <Route path="*" element={<NotFound />} />
  </Routes>
  </RouteErrorBoundary>
);

const AppWithAuth = () => {
  const authState = useAuthState();
  useIntentPrefetch();
  return (
    <AuthProvider value={authState}>
      <PageEnter>
        <AppRoutes />
      </PageEnter>
      <RemoveSsrShell />
    </AuthProvider>
  );
};

/*
 * Всплывающие уведомления (sonner) не нужны для первой отрисовки — грузим их после неё,
 * чтобы не утяжелять основной бандл. Подсказки (Tooltip) сами оборачиваются в свой Provider
 * там, где используются; radix-тостер (use-toast) нигде не вызывался — убран.
 */
const Sonner = lazy(() => import("@/components/ui/sonner").then((m) => ({ default: m.Toaster })));

const DeferredToaster = () => {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(() => setReady(true), { timeout: 2000 });
    else window.setTimeout(() => setReady(true), 1200);
  }, []);
  return ready ? (
    <Suspense fallback={null}>
      <Sonner />
    </Suspense>
  ) : null;
};

const ShareDialog = lazy(() => import("@/shared/components/ShareDialog"));

/** Окно «Поделиться» (компьютер) грузится только при первом вызове shareCurrentPage */
const ShareDialogHost = () => {
  const [state, setState] = useState<{ title: string; url: string } | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onShare = (e: Event) => {
      const d = (e as CustomEvent<{ title: string; url: string }>).detail;
      setState(d);
      setOpen(true);
    };
    window.addEventListener(SHARE_EVENT, onShare);
    return () => window.removeEventListener(SHARE_EVENT, onShare);
  }, []);
  return state ? (
    <Suspense fallback={null}>
      <ShareDialog open={open} onOpenChange={setOpen} title={state.title} url={state.url} />
    </Suspense>
  ) : null;
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthSessionSync />
    <ThemeBootstrap />
    <DeferredToaster />
    <ShareDialogHost />
      {/* startTransition: при переходе остаётся текущий экран, пока грузится следующий — без спиннера на весь экран */}
      <BrowserRouter>
        <ScrollToTop />
        <NavProgress />
        <SeoRouteMeta />
        <SeoJsonLd />
        <StagingBadge />
        <CookieBanner />
        <AnalyticsLoader />
        <Suspense fallback={<Loading />}>
          <RouteErrorBoundary
            scope="auth-boot"
            fallbackTitle="Ошибка инициализации"
            fallbackMessage="Не удалось загрузить модуль авторизации. Обновите страницу или очистите кэш."
          >
            <AppWithAuth />
          </RouteErrorBoundary>
        </Suspense>
      </BrowserRouter>
  </QueryClientProvider>
);

export default App;
