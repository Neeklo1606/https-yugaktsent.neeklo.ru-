/**
 * Браузерный QA-прогон Южный акцент (Playwright): каждая страница в Chromium и WebKit (движок Safari)
 * на 390, 768 и 1440 px.
 *
 * Запуск (из корня репозитория):
 *   node deploy/yugaktsent/qa/browser-qa.mjs                 — публичные страницы прода (только чтение)
 *   QA_BROWSERS=webkit … — только WebKit; QA_WIDTHS=390,1440 … — свои ширины; QA_ONLY=/complex/ … — часть адресов
 *   QA_PLAYWRIGHT_CORE=/путь/к/playwright-core … — своя сборка Playwright (по умолчанию ищется та,
 *     для которой скачаны браузеры: проект, затем ~/.npm/_npx/*)
 *   QA_PROXY=socks5://127.0.0.1:1088 … — открывать страницы через прокси
 *   QA_ADMIN_BASE=http://localhost:5173 node …/browser-qa.mjs — плюс админка через dev-сервер
 *     в staging-режиме (демо-вход, на прод ничего не пишется)
 *   QA_BASE=QA_ADMIN_BASE=http://localhost:5173 + QA_ADMIN_EMAIL/QA_ADMIN_PASSWORD — всё через
 *     локальный API с тестовой базой (вход тестовым админом)
 *
 * Проверяет: HTTP-статус, ошибки консоли, упавшие запросы, горизонтальный скролл,
 * битые картинки, экран ошибки, слишком мелкие кнопки на телефоне.
 * Результат: qa-artifacts/<дата>/report.json и скриншоты (каталог в .gitignore).
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Playwright, для которого браузеры действительно скачаны. В проекте (через pnpm) лежит одна версия,
 * а в ~/Library/Caches/ms-playwright — браузеры от другой: такой WebKit не запускается или виснет.
 * Поэтому перебираем кандидатов и берём первого, у кого на месте все нужные браузеры.
 */
const BROWSERS = (process.env.QA_BROWSERS || "chromium,webkit").split(",").map((b) => b.trim()).filter(Boolean);
const PW_CACHE = process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright");

function playwrightCandidates() {
  const out = [];
  if (process.env.QA_PLAYWRIGHT_CORE) out.push(process.env.QA_PLAYWRIGHT_CORE);
  const require = createRequire(join(process.cwd(), "package.json"));
  try { out.push(dirname(require.resolve("playwright-core/package.json"))); } catch { /* нет в корне */ }
  const store = join(process.cwd(), "node_modules/.pnpm");
  if (existsSync(store)) {
    for (const d of readdirSync(store).filter((x) => /^playwright-core@\d/.test(x)).sort().reverse()) out.push(join(store, d, "node_modules/playwright-core"));
  }
  const npx = join(homedir(), ".npm/_npx");
  if (existsSync(npx)) {
    for (const d of readdirSync(npx)) {
      const c = join(npx, d, "node_modules/playwright-core");
      if (existsSync(join(c, "package.json"))) out.push(c);
    }
  }
  return out;
}

/** Все ли нужные браузеры этой версии Playwright скачаны (по browsers.json) */
function browsersInstalled(core) {
  try {
    const list = JSON.parse(readFileSync(join(core, "browsers.json"), "utf8")).browsers;
    return BROWSERS.every((name) => {
      if (name === "chromium" && process.env.QA_CHROME) return true; // установленный Chrome
      const b = list.find((x) => x.name === name);
      return b && existsSync(join(PW_CACHE, `${name}-${b.revision}`));
    });
  } catch {
    return false;
  }
}

async function loadPlaywright() {
  const found = playwrightCandidates().filter((c) => existsSync(join(c, "package.json")));
  const core = found.find(browsersInstalled);
  if (!core) {
    throw new Error(`не найден Playwright со скачанными браузерами ${BROWSERS.join(", ")} — npx playwright install ${BROWSERS.join(" ")}`);
  }
  const version = JSON.parse(readFileSync(join(core, "package.json"), "utf8")).version;
  console.log(`Playwright ${version}: ${core}`);
  return import(pathToFileURL(join(core, "index.mjs")).href);
}
const playwright = await loadPlaywright();

const BASE = (process.env.QA_BASE || "https://www.ugakcent.ru").replace(/\/$/, "");
const ADMIN_BASE = process.env.QA_ADMIN_BASE?.replace(/\/$/, "");
const OUT_DIR = join(process.cwd(), "qa-artifacts", new Date().toISOString().slice(0, 10));
// QA_WIDTHS=320,375,390,430,768,1024,1280,1440,1920 — полная матрица ширин из плана запуска
const VIEWPORTS = process.env.QA_WIDTHS
  ? process.env.QA_WIDTHS.split(",").map((w) => Number(w.trim())).filter(Boolean).map((width) => ({
      name: String(width),
      width,
      height: width < 768 ? 812 : width < 1024 ? 1024 : 900,
    }))
  : [
      { name: "390", width: 390, height: 844 },
      { name: "768", width: 768, height: 1024 },
      { name: "1440", width: 1440, height: 900 },
    ];
/** Самая длинная страница для скриншота: длинные полноразмерные снимки роняли браузер */
const MAX_SHOT_HEIGHT = 12_000;
const ERROR_MARKERS = ["Что-то пошло не так", "Something went wrong", "Unexpected Application Error"];

async function api(path) {
  const res = await fetch(`${BASE}/api/v1${path}`);
  if (!res.ok) throw new Error(`${path} → ${res.status}`);
  return res.json();
}

async function publicRoutes() {
  const routes = [
    { path: "/", name: "Главная" },
    { path: "/catalog", name: "Каталог" },
    { path: "/catalog?group=flats", name: "Каталог квартир" },
    { path: "/map", name: "Карта" },
    { path: "/favorites", name: "Избранное" },
    { path: "/contacts", name: "Контакты" },
    { path: "/about", name: "О компании" },
    { path: "/news", name: "Новости" },
    { path: "/privacy", name: "Политика" },
    { path: "/terms", name: "Условия" },
    { path: "/cookies", name: "Cookies" },
    { path: "/personal-data-consent", name: "Согласие ПД" },
    { path: "/catalog?region_id=12", name: "Каталог Краснодар" },
    { path: "/catalog?region_id=11", name: "Каталог Новороссийск" },
    { path: "/login", name: "Вход" },
    { path: "/no-such-page-qa", name: "404", expect404: true },
  ];
  const blocks = await api("/blocks?per_page=50");
  for (const b of blocks.data ?? blocks) routes.push({ path: `/complex/${b.slug}`, name: `ЖК ${b.name}` });
  const listings = await api("/listings?per_page=1&kind=APARTMENT").catch(() => null);
  const first = listings?.data?.[0];
  if (first) routes.push({ path: `/apartment/${first.id}`, name: "Квартира" });
  const experts = ["vladislav-goncharov", "nina-fedorets", "anastasia-zhumabaeva"];
  for (const s of experts) routes.push({ path: `/experts/${s}`, name: "Эксперт" });
  return routes.map((r) => ({ ...r, base: BASE }));
}

function adminRoutes() {
  const paths = [
    "", "listings", "blocks", "buildings", "builders", "feed-links", "feed-import", "requests",
    "news", "experts", "media", "homepage", "banners", "settings", "users", "pages", "regions",
  ];
  return paths.map((p) => ({ path: `/admin/${p}`.replace(/\/$/, ""), name: `Админка ${p || "главная"}`, base: ADMIN_BASE, admin: true }));
}

/**
 * Токены для админки: с QA_ADMIN_EMAIL/QA_ADMIN_PASSWORD — настоящий вход (локальный API
 * с тестовой базой), иначе демо-токен staging-режима dev-сервера.
 */
async function adminTokens() {
  const email = process.env.QA_ADMIN_EMAIL;
  const password = process.env.QA_ADMIN_PASSWORD;
  if (!email || !password) return { access: "staging-demo-token", refresh: "staging-demo-token" };
  const res = await fetch(`${ADMIN_BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`вход в админку: HTTP ${res.status}`);
  const body = await res.json();
  return { access: body.accessToken, refresh: body.refreshToken };
}
const ADMIN_TOKENS = ADMIN_BASE ? await adminTokens() : null;

async function checkPage(browser, engine, route, vp) {
  // isMobile в WebKit Playwright не поддерживается — там только размер окна и касания
  const mobile = vp.width < 768;
  const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, ...(engine === "chromium" ? { isMobile: mobile } : {}), hasTouch: mobile });
  if (route.admin) {
    await context.addInitScript((t) => {
      localStorage.setItem("lg_access_token", t.access);
      localStorage.setItem("lg_refresh_token", t.refresh);
    }, ADMIN_TOKENS);
  }
  const page = await context.newPage();
  const consoleErrors = [];
  const failed = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message.slice(0, 200)}`));
  page.on("response", (r) => {
    const u = r.url();
    if (r.status() >= 400 && !u.includes("mc.yandex") && !u.endsWith("/favicon.ico")) failed.push(`${r.status()} ${u.slice(0, 160)}`);
  });

  const started = Date.now();
  let status = 0;
  let loadNotFired = false;
  try {
    // «load», а не «networkidle»: Яндекс Карта держит сеть занятой бесконечно, и страница
    // формально не «успокаивается». Тишину сети ждём отдельно и недолго.
    const res = await page.goto(route.base + route.path, { waitUntil: "load", timeout: 45_000 });
    status = res?.status() ?? 0;
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
  } catch (e) {
    // Событие load не пришло (в WebKit это бывает, когда висит сторонний запрос — карта, метрика).
    // Пробуем ещё раз до DOMContentLoaded: страница открылась — это предупреждение, а не «HTTP 0».
    try {
      const res = await page.goto(route.base + route.path, { waitUntil: "domcontentloaded", timeout: 30_000 });
      status = res?.status() ?? 0;
      await page.waitForTimeout(3_000);
      loadNotFired = true;
    } catch {
      // Страница не открылась вовсе. В WebKit так бывает пачками: долгоживущий браузер «залипает»
      // на соединении и следующие страницы тоже не грузятся (curl в это время отвечает за 1–3 с).
      // Бросаем ошибку — checkWithRecovery перезапустит браузер и повторит страницу.
      await context.close().catch(() => {});
      throw new Error(`страница не открылась: ${e.message.split("\n")[0].slice(0, 100)}`);
    }
  }
  const loadMs = Date.now() - started;
  // Прокрутка — чтобы подгрузились ленивые картинки
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 700) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 100)); }
    window.scrollTo(0, 0);
  }).catch(() => {});
  await page.waitForTimeout(800);

  const dom = await page.evaluate(({ markers, mobile }) => {
    const vw = document.documentElement.clientWidth;
    const overflowers = [...document.querySelectorAll("body *")]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > vw + 1 && getComputedStyle(el).position !== "fixed"; })
      .filter((el) => !el.closest("[data-qa-scroll-x], .overflow-x-auto, .overflow-x-scroll, .overflow-hidden, .overflow-x-hidden"))
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`);
    const broken = [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.getAttribute("src")).map((i) => i.currentSrc || i.src).slice(0, 5);
    const smallTargets = mobile
      ? [...document.querySelectorAll("a[href], button, [role=button], input, select")]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            if (r.width <= 1 || r.height <= 1 || s.visibility === "hidden") return false; // sr-only, «к содержимому»
            if (el.matches("input[type=checkbox], input[type=radio]") && el.closest("label")) return false; // кликается подпись
            if (el.tagName === "A" && s.display === "inline" && el.parentElement?.closest("p, li, label, small")) return false; // ссылка в тексте
            if (el.getAttribute("aria-hidden") === "true" || el.closest("[aria-hidden=true]")) return false; // скрытый input Radix
            if (el.closest('[class*="ymaps"]')) return false; // ссылки самой Яндекс.Карты («Условия»)
            // Зона нажатия расширена псевдоэлементом (after:-inset-3 / растянутая ссылка карточки)
            if (["::after", "::before"].some((p) => getComputedStyle(el, p).position === "absolute" && getComputedStyle(el, p).content !== "none")) return false;
            return r.height < 24 || r.width < 24;
          })
          .map((el) => `${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30) || el.outerHTML.slice(0, 60)} ${Math.round(el.getBoundingClientRect().width)}×${Math.round(el.getBoundingClientRect().height)}`)
          .slice(0, 8)
      : [];
    const text = document.body.innerText;
    return {
      title: document.title,
      hScroll: document.documentElement.scrollWidth > vw + 1,
      overflowers,
      broken,
      smallTargets,
      errorScreen: markers.find((m) => text.includes(m)) ?? null,
      h1: document.querySelectorAll("h1").length,
      metro: /(^|[^а-яё])метро(?![а-яё])/i.test(text), // не «метров»
    };
  }, { markers: ERROR_MARKERS, mobile: vp.width < 768 }).catch((e) => ({ evalError: e.message }));

  const slug = `${route.path.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, "") || "home"}-${engine}-${vp.name}.png`;
  // Не целиком, если страница очень длинная: полноразмерный снимок шахматки/каталога на тысячи
  // пикселей съедал память, и браузер падал («browser has been closed») — прогон обрывался
  const fullHeight = await page.evaluate(() => document.documentElement.scrollHeight).catch(() => 0);
  await page
    .screenshot(fullHeight > MAX_SHOT_HEIGHT
      ? { path: join(OUT_DIR, slug), fullPage: true, clip: { x: 0, y: 0, width: vp.width, height: MAX_SHOT_HEIGHT }, timeout: 30_000 }
      : { path: join(OUT_DIR, slug), fullPage: true, timeout: 30_000 })
    .catch(() => {});
  await context.close().catch(() => {});

  const problems = [];
  const okStatus = route.expect404 ? status === 404 || status === 200 : status > 0 && status < 400;
  if (!okStatus) problems.push(`HTTP ${status}`);
  if (dom.hScroll) problems.push(`горизонтальный скролл: ${dom.overflowers.join(", ")}`);
  if (dom.broken?.length) problems.push(`битые картинки: ${dom.broken.length}`);
  if (dom.errorScreen) problems.push(`экран ошибки: ${dom.errorScreen}`);
  if (dom.metro) problems.push("слово «метро» на странице");
  if (!route.admin && !route.expect404 && dom.h1 !== 1) problems.push(`h1 на странице: ${dom.h1}`);
  const warnings = [];
  if (loadNotFired) warnings.push("событие load не пришло за 45 с (висит какой-то запрос)");
  if (consoleErrors.length) warnings.push(`консоль: ${consoleErrors.length}`);
  if (failed.length) warnings.push(`запросы с ошибкой: ${failed.length}`);
  if (dom.smallTargets?.length) warnings.push(`мелкие кнопки: ${dom.smallTargets.length}`);

  return { route: route.path, name: route.name, engine, viewport: vp.name, status, loadMs, title: dom.title, problems, warnings, consoleErrors, failed, smallTargets: dom.smallTargets, screenshot: slug };
}

// QA_ONLY=complex/na-vysokom — только страницы, в адресе которых есть эта строка
const routes = [...(await publicRoutes()), ...(ADMIN_BASE ? adminRoutes() : [])].filter((r) => !process.env.QA_ONLY || r.path.includes(process.env.QA_ONLY));
mkdirSync(OUT_DIR, { recursive: true });

async function launch(engine) {
  // QA_CHROME=chrome — установленный Google Chrome вместо Chromium из Playwright
  const opts = engine === "chromium" && process.env.QA_CHROME ? { channel: process.env.QA_CHROME } : {};
  // QA_PROXY=socks5://127.0.0.1:1088 — через ssh-туннель, когда прямая сеть до сервера рвётся
  if (process.env.QA_PROXY) opts.proxy = { server: process.env.QA_PROXY };
  return playwright[engine].launch(opts);
}

/**
 * Страница в отдельном контексте. Если браузер упал (раньше прогон обрывался на ЖК «На высоком
 * берегу» с «browser has been closed» и дальше не шёл), перезапускаем его и повторяем страницу
 * один раз; не вышло — страница идёт в отчёт с ошибкой, прогон продолжается.
 */
const PAGE_BUDGET_MS = 120_000;
async function checkWithRecovery(state, engine, route, vp) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (!state.browser?.isConnected()) state.browser = await launch(engine);
    let timer;
    try {
      return await Promise.race([
        checkPage(state.browser, engine, route, vp),
        new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`страница дольше ${PAGE_BUDGET_MS / 1000} с`)), PAGE_BUDGET_MS); }),
      ]);
    } catch (e) {
      const msg = String(e?.message ?? e).split("\n")[0].slice(0, 160);
      // Зависшую страницу или упавший браузер — закрываем целиком и начинаем с чистого
      await state.browser?.close().catch(() => {});
      state.browser = null;
      if (attempt === 2) {
        return { route: route.path, name: route.name, engine, viewport: vp.name, status: 0, loadMs: 0, title: "", problems: [`прогон страницы упал: ${msg}`], warnings: [], consoleErrors: [], failed: [], smallTargets: [], screenshot: null };
      }
      console.log(`  повтор ${engine} ${vp.name} ${route.path}: ${msg}`);
    } finally {
      clearTimeout(timer);
    }
  }
}

const results = [];
for (const engine of BROWSERS) {
  const state = { browser: null };
  for (const route of routes) {
    for (const vp of VIEWPORTS) {
      const r = await checkWithRecovery(state, engine, route, vp);
      results.push(r);
      const mark = r.problems.length ? "FAIL" : r.warnings.length ? "WARN" : "OK  ";
      console.log(`${mark} ${engine.padEnd(8)} ${vp.name.padEnd(5)} ${route.path} ${r.loadMs}ms ${[...r.problems, ...r.warnings].join("; ")}`);
    }
  }
  await state.browser?.close().catch(() => {});
}

const summary = {
  base: BASE,
  adminBase: ADMIN_BASE ?? null,
  browsers: BROWSERS,
  widths: VIEWPORTS.map((v) => v.width),
  at: new Date().toISOString(),
  checks: results.length,
  ok: results.filter((r) => !r.problems.length && !r.warnings.length).length,
  warn: results.filter((r) => !r.problems.length && r.warnings.length).length,
  fail: results.filter((r) => r.problems.length).length,
};
writeFileSync(join(OUT_DIR, "report.json"), JSON.stringify({ summary, results }, null, 2));
console.log(`\n${summary.ok} OK, ${summary.warn} WARN, ${summary.fail} FAIL → ${OUT_DIR}/report.json`);
process.exitCode = summary.fail ? 1 : 0;
