import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { isLocalTarget, stagingGuard } from "./staging-guard";

const repoRoot = path.resolve(__dirname, "../..");

/** Служебные разделы, закрытые в robots.txt. Копия списка в scripts/prerender-seo.mjs — менять вместе. */
const ROBOTS_DISALLOW = ["/admin", "/login", "/favorites", "/compare", "/presentation/", "/selections/"];
const STATIC_SITEMAP_PATHS = ["/", "/catalog", "/map", "/news", "/about", "/contacts", "/privacy", "/terms"];

/**
 * Домен сайта в index.html, robots.txt и sitemap.xml — из VITE_PUBLIC_SITE_URL, а не строкой в исходниках.
 * В index.html вместо адреса стоит __LG_SITE_URL__. robots.txt и sitemap.xml кладутся в dist здесь,
 * пререндер (scripts/prerender-seo.mjs) потом перезаписывает их полными версиями.
 */
function siteUrlFiles(siteUrl: string): Plugin {
  let ssrBuild = false;
  return {
    name: "lg-site-url-files",
    configResolved(config) {
      ssrBuild = Boolean(config.build.ssr);
    },
    transformIndexHtml(html) {
      return html.split("__LG_SITE_URL__").join(siteUrl);
    },
    generateBundle() {
      if (ssrBuild) return;
      this.emitFile({
        type: "asset",
        fileName: "robots.txt",
        source: [
          "User-agent: *",
          "Allow: /",
          "",
          "# Служебные разделы: в поиске им делать нечего",
          ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`),
          "",
          `Sitemap: ${siteUrl}/api/v1/sitemap/sitemap-index.xml`,
          `Sitemap: ${siteUrl}/sitemap.xml`,
          "",
        ].join("\n"),
      });
      this.emitFile({
        type: "asset",
        fileName: "sitemap.xml",
        source: [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
          ...STATIC_SITEMAP_PATHS.map(
            (p) =>
              `  <url>\n    <loc>${siteUrl}${p}</loc>\n    <changefreq>${p === "/" ? "daily" : "weekly"}</changefreq>\n    <priority>${p === "/" ? "1.0" : "0.7"}</priority>\n  </url>`,
          ),
          "</urlset>",
          "",
        ].join("\n"),
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, repoRoot, "");
  const publicSiteUrl = (
    env.VITE_PUBLIC_SITE_URL ||
    env.PUBLIC_SITE_URL ||
    "https://www.ugakcent.ru"
  ).replace(/\/+$/, "");
  const defaultRegionCode = env.VITE_DEFAULT_REGION_CODE || "";
  /** Куда проксировать /api и /uploads в dev (по умолчанию локальный API) */
  const apiProxyTarget = env.VITE_API_PROXY_TARGET || "http://127.0.0.1:3000";
  /** Dev смотрит в чужой (боевой) API — пускаем только чтение, см. staging-guard.ts */
  const stagingReadOnly = !isLocalTarget(apiProxyTarget) && env.STAGING_ALLOW_WRITES !== "1";

  return {
    envDir: repoRoot,
    define: {
      /** Время сборки фронта — в подвале админки, чтобы отличить старый dist на сервере */
      __LG_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
      "import.meta.env.VITE_PUBLIC_SITE_URL": JSON.stringify(publicSiteUrl),
      "import.meta.env.VITE_DEFAULT_REGION_CODE": JSON.stringify(defaultRegionCode),
      "import.meta.env.VITE_STAGING_READONLY": JSON.stringify(mode !== "production" && stagingReadOnly ? "1" : ""),
    },
    server: {
      host: "::",
      port: 5173,
      hmr: {
        overlay: false,
      },
      proxy: {
        "/api": {
          target: apiProxyTarget,
          changeOrigin: true,
        },
        "/uploads": {
          target: apiProxyTarget,
          changeOrigin: true,
        },
      },
    },
    plugins: [siteUrlFiles(publicSiteUrl), stagingGuard(stagingReadOnly), react(), mode === "development" && componentTagger()].filter(Boolean),
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
  };
});
