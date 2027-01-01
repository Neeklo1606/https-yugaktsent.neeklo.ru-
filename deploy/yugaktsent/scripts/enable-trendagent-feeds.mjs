#!/usr/bin/env node
/**
 * Включить (или выключить обратно) ЖК TrendAgent пачкой, а не 117 переключателями в админке.
 * Без --apply только показывает, что будет сделано. Служба синхронизации сама подхватит
 * включённые фиды в течение пары минут.
 *
 *   node --env-file=/etc/yugaktsent/profitbase-sync.env deploy/yugaktsent/scripts/enable-trendagent-feeds.mjs \
 *     [--city=Анапа] [--limit=10] [--skip="Название ЖК,Другой ЖК"] [--disable] [--apply]
 *
 * --disable — выключить обратно. Внимание: это только останавливает обновление, уже заведённые квартиры
 *             остаются на сайте. Полный откат — из копии базы, сделанной перед включением
 *             (deploy/yugaktsent/scripts/backup-db.sh).
 */
import { pathToFileURL } from "node:url";

export function parseArgs(argv) {
  const get = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const limit = Number(get("limit") ?? 0);
  if (get("limit") !== undefined && !(Number.isInteger(limit) && limit > 0)) throw new Error("--limit: целое число больше нуля");
  const known = ["--apply", "--disable"];
  const bad = argv.filter((a) => !known.includes(a) && !/^--(city|limit|skip)=/.test(a));
  if (bad.length) throw new Error(`Неизвестные параметры: ${bad.join(" ")}`);
  return {
    apply: argv.includes("--apply"),
    disable: argv.includes("--disable"),
    city: get("city") ?? null,
    limit: limit || null,
    skip: (get("skip") ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
  };
}

/** Только строки TrendAgent: название фида — «TrendAgent · Город · ЖК». */
export function selectFeeds(links, { disable, city, limit, skip }) {
  const picked = links
    .filter((l) => l.provider === "trendagent")
    .filter((l) => Boolean(l.isEnabled) === disable)
    .filter((l) => !city || l.name.split("·")[1]?.trim().toLowerCase() === city.toLowerCase())
    .filter((l) => !skip.includes(String(l.blockName ?? "").trim().toLowerCase()))
    .sort((a, b) => a.id - b.id);
  return limit ? picked.slice(0, limit) : picked;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const base = (process.env.LG_API_BASE || "http://127.0.0.1:3025/api/v1").replace(/\/$/, "");
  const { LG_ADMIN_EMAIL: email, LG_ADMIN_PASSWORD: password } = process.env;
  if (!email || !password) throw new Error("Нужны LG_ADMIN_EMAIL и LG_ADMIN_PASSWORD");
  let token;
  const call = async (path, method = "GET", body) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.json();
  };
  token = (await call("/auth/login", "POST", { email, password })).accessToken;
  const picked = selectFeeds(await call("/admin/feed-links"), opts);
  const verb = opts.disable ? "выключить" : "включить";
  for (const l of picked) {
    if (opts.apply) await call(`/admin/feed-links/${l.id}`, "PATCH", { isEnabled: !opts.disable });
    console.log(`${opts.apply ? "ок" : "будет"}: ${verb} #${l.id} ${l.name}`);
  }
  console.log(`${opts.apply ? "Сделано" : "Ничего не менял. Запустите с --apply, чтобы выполнить"}: ${picked.length} фидов`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
