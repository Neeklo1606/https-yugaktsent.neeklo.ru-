import { useEffect, useMemo } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import RedesignHeader from '@/redesign/components/RedesignHeader';
import FooterSection from '@/components/FooterSection';
import LeadHighlightSection from '@/redesign/components/LeadHighlightSection';
import { useSiteSettings, settingOptional } from '@/redesign/hooks/useSiteSettings';
import { useSiteBrand } from '@/redesign/hooks/useSiteBrand';
import { apiGet } from '@/lib/api';
import { useEntitySeoMeta } from '@/shared/hooks/useEntitySeoMeta';
import { typo } from '@/shared/lib/typography';
import {
  buildLanding,
  findLandingDef,
  landingJsonLd,
  normalizeLandingBlock,
  rubShort,
  type LandingBlock,
} from '@/shared/seo/landings';
import NotFound from '@/pages/NotFound';

const SITE_URL = (import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined)?.replace(/\/+$/, '') || 'https://www.ugakcent.ru';

type Region = { id: number; code: string };
type Paged<T> = { data?: T[]; meta?: { total?: number } };

/**
 * Посадочные страницы /novostroyki/*, /uchastki/*, /kak-my-rabotaem (SEO/GEO 18.12.2026).
 * Содержимое собирается из каталога тем же кодом, что пререндер HTML (shared/seo/landings.ts).
 */
export default function SeoLanding() {
  const { pathname } = useLocation();
  const def = useMemo(() => findLandingDef(pathname), [pathname]);
  const { data: settings } = useSiteSettings();
  const { shortName } = useSiteBrand();
  const needsBlocks = def != null && def.kind !== 'land' && def.kind !== 'howto';
  const landCity = def?.kind === 'land' ? def.city : null;

  const regions = useQuery({
    queryKey: ['seo-landing', 'regions'],
    queryFn: () => apiGet<Region[] | Paged<Region>>('/regions'),
    staleTime: 10 * 60_000,
    enabled: def != null,
  });
  const regionIds = useMemo(() => {
    const raw = regions.data;
    const list = Array.isArray(raw) ? raw : raw?.data ?? [];
    return Object.fromEntries(list.map((r) => [String(r.code).toLowerCase(), r.id]));
  }, [regions.data]);

  const blocks = useQuery({
    queryKey: ['seo-landing', 'blocks'],
    queryFn: () => apiGet<Paged<unknown>>('/blocks?page=1&per_page=100'),
    staleTime: 5 * 60_000,
    enabled: needsBlocks,
  });

  const landRegionId = landCity ? regionIds[landCity.code] : undefined;
  const land = useQuery({
    queryKey: ['seo-landing', 'land', landCity?.code ?? 'all', landRegionId ?? null],
    queryFn: () => apiGet<Paged<unknown>>(`/listings?kind=LAND&per_page=1${landRegionId ? `&region_id=${landRegionId}` : ''}`),
    staleTime: 5 * 60_000,
    enabled: def?.kind === 'land' && (!landCity || landRegionId != null),
  });

  const page = useMemo(() => {
    if (!def) return null;
    const list = (blocks.data?.data ?? []).map(normalizeLandingBlock).filter((b): b is LandingBlock => b != null);
    const landTotal = land.data?.meta?.total;
    return buildLanding(def, list, {
      siteUrl: SITE_URL,
      brand: shortName,
      regionIds,
      phone: settingOptional(settings, 'phone_main') || null,
      address: settingOptional(settings, 'address') || null,
      workHours: settingOptional(settings, 'work_hours') || null,
      // Для общей страницы /uchastki важна только сумма по всем городам
      landCount: typeof landTotal === 'number' ? { [landCity?.code ?? 'all']: landTotal } : null,
    });
  }, [def, blocks.data, land.data, regionIds, settings, shortName, landCity]);

  const loading = needsBlocks && blocks.isLoading;
  const seo = useMemo(
    () => (page && !loading ? { title: page.title, description: page.description, pathname: page.path, jsonLd: landingJsonLd(page, { siteUrl: SITE_URL, brand: shortName }) } : null),
    [page, loading, shortName],
  );
  useEntitySeoMeta(seo);
  // Пустой или слишком узкий срез — не в индекс (эффект после useEntitySeoMeta, который ставит «index»)
  const indexable = page?.indexable ?? true;
  useEffect(() => {
    if (!seo) return;
    document.querySelector('meta[name="robots"]')?.setAttribute('content', indexable ? 'index, follow' : 'noindex, follow');
  }, [seo, indexable]);

  if (!def || !page) return <NotFound />;

  return (
    <div className="min-h-screen bg-background">
      <RedesignHeader />
      <main id="main">
        <section className="container-page pt-6 sm:pt-10">
          <nav aria-label="Хлебные крошки" className="text-sm text-muted-foreground">
            <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <li><Link to="/" className="hover:text-foreground">Главная</Link></li>
              {page.breadcrumbs.map((c, i) => (
                <li key={c.path} className="flex items-center gap-2">
                  <span aria-hidden>/</span>
                  {i === page.breadcrumbs.length - 1 ? <span aria-current="page">{c.name}</span> : <Link to={c.path} className="hover:text-foreground">{c.name}</Link>}
                </li>
              ))}
            </ol>
          </nav>
          <h1 className="text-display mt-4 max-w-[900px]">{typo(page.h1)}</h1>
          <div className="mt-4 max-w-[760px] space-y-3 text-base leading-relaxed text-muted-foreground">
            {page.intro.map((t) => (
              <p key={t}>{typo(t)}</p>
            ))}
          </div>
          {page.catalog && (
            <Link
              to={page.catalog.href}
              className="mt-6 inline-flex h-12 items-center gap-2 rounded-xl bg-primary px-6 text-[15px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              {page.catalog.text}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          )}
        </section>

        {loading ? (
          <section className="container-page section-y" aria-busy="true">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => <div key={i} className="h-[132px] rounded-card bg-surface-soft" />)}
            </div>
          </section>
        ) : page.items.length > 0 ? (
          <section className="container-page section-y" aria-labelledby="landing-list-title">
            <h2 id="landing-list-title" className="text-section-title">Жилые комплексы</h2>
            <ul className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {page.items.map((it) => (
                <li key={it.slug}>
                  <Link to={`/complex/${encodeURIComponent(it.slug)}`} className="surface-card block h-full p-5 transition-shadow hover:shadow-raised">
                    <h3 className="text-base font-bold leading-snug">ЖК «{it.name}»</h3>
                    <p className="mt-1 text-sm text-muted-foreground">{[it.city, it.address && it.address !== it.city ? it.address : null].filter(Boolean).join(' · ')}</p>
                    <p className="mt-3 text-sm">
                      {it.priceFrom ? <b className="text-base">от {rubShort(it.priceFrom)}</b> : 'Цена по запросу'}
                      {it.deadline ? <span className="text-muted-foreground"> · {it.deadline === 'Сдан' ? 'дом сдан' : `сдача ${it.deadline}`}</span> : null}
                    </p>
                    {it.builder && <p className="mt-1 text-xs text-muted-foreground">Застройщик: {it.builder}</p>}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {page.sections.map((s) => (
          <section key={s.title} className="container-page section-y pt-0" aria-label={s.title}>
            <h2 className="text-section-title">{s.title}</h2>
            <ol className="mt-5 max-w-[860px] list-decimal space-y-2 pl-5 text-base leading-relaxed">
              {s.items.map((t) => <li key={t}>{typo(t)}</li>)}
            </ol>
          </section>
        ))}

        {page.faq.length > 0 && (
          <section className="container-page section-y pt-0" aria-labelledby="landing-faq-title">
            <h2 id="landing-faq-title" className="text-section-title">Частые вопросы</h2>
            <div className="mt-5 max-w-[860px] divide-y divide-border rounded-card border border-border">
              {page.faq.map((f) => (
                <details key={f.q} className="group p-5">
                  <summary className="cursor-pointer list-none font-semibold">{f.q}</summary>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{typo(f.a)}</p>
                </details>
              ))}
            </div>
          </section>
        )}

        <LeadHighlightSection source={page.leadSource} />

        {page.related.length > 0 && (
          <section className="container-page pb-12" aria-labelledby="landing-related-title">
            <h2 id="landing-related-title" className="text-lg font-bold">Смотрите также</h2>
            <ul className="mt-3 flex flex-wrap gap-2">
              {page.related.map((l) => (
                <li key={l.href}>
                  <Link to={l.href} className="inline-flex rounded-full border border-border px-4 py-2 text-sm hover:bg-surface-soft">{l.text}</Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
      <FooterSection reserveMobileNav />
    </div>
  );
}
