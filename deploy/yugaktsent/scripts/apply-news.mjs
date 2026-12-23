#!/usr/bin/env node
/**
 * Новости и черновики из файла deploy/yugaktsent/content/news-*.json через Admin API.
 * Новость с таким адресом (slug) уже есть — не трогаем, кроме записей с "update": true:
 * у них меняется заголовок, а "prepend" один раз добавляется в начало текста.
 *   DOTENV_CONFIG_PATH=/etc/yugaktsent/profitbase-sync.env \
 *     node -r dotenv/config deploy/yugaktsent/scripts/apply-news.mjs <файл.json> [--apply]
 * Нужны LG_API_BASE, LG_ADMIN_EMAIL, LG_ADMIN_PASSWORD. Без --apply только показывает план.
 */
import { readFileSync } from "node:fs";

const [file] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const APPLY = process.argv.includes("--apply");
const { LG_API_BASE, LG_ADMIN_EMAIL, LG_ADMIN_PASSWORD } = process.env;
if (!file || !LG_API_BASE || !LG_ADMIN_EMAIL || !LG_ADMIN_PASSWORD) {
  console.error("Нужны файл с новостями и переменные LG_API_BASE, LG_ADMIN_EMAIL, LG_ADMIN_PASSWORD");
  process.exit(1);
}
const BASE = LG_API_BASE.replace(/\/$/, "");
let token = "";
async function api(path, method = "GET", body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}
token = (await api("/auth/login", "POST", { email: LG_ADMIN_EMAIL, password: LG_ADMIN_PASSWORD })).accessToken;

const existing = new Map();
for (let page = 1; page <= 20; page++) {
  const r = await api(`/admin/news?page=${page}&per_page=100`);
  const rows = Array.isArray(r) ? r : (r.data ?? []);
  for (const n of rows) existing.set(n.slug, n);
  if (rows.length < 100) break;
}
if (!existing.size) throw new Error("Список новостей пуст: проверьте ответ /admin/news, иначе появятся дубли");

for (const { update, prepend = "", ...n } of JSON.parse(readFileSync(file, "utf8"))) {
  const old = existing.get(n.slug);
  if (update) {
    if (!old) { console.log(`— ${n.slug}: нет на сайте`); continue; }
    const full = await api(`/admin/news/${old.id}`);
    const patch = {};
    if (n.title && n.title !== full.title) patch.title = n.title;
    if (prepend && !(full.body ?? "").includes(prepend)) patch.body = prepend + (full.body ?? "");
    if (!Object.keys(patch).length) { console.log(`= ${n.slug}: уже обновлена`); continue; }
    if (APPLY) await api(`/admin/news/${old.id}`, "PATCH", patch);
    console.log(`${APPLY ? "✓" : "·"} ${n.slug}: ${Object.keys(patch).join(", ")}`);
  } else if (old) {
    console.log(`= ${n.slug}: уже есть`);
  } else {
    if (APPLY) await api("/admin/news", "POST", n);
    console.log(`${APPLY ? "✓" : "·"} ${n.slug}: ${n.isPublished ? "публикация" : "черновик"}`);
  }
}
if (!APPLY) console.log("Это план. Для записи добавьте --apply");
