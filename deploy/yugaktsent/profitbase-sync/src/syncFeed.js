import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { backupProblem, loadWithBackup, matchBackupOffers } from "./feedSource.js";
import { fetchProfitbaseFeed } from "./profitbaseFeed.js";
import { fillMissingAreas, isTrendAgentUrl } from "./trendagentFeed.js";
import { LiveGridClient, OFFER_TO_LISTING } from "./livegridClient.js";

async function loadState(filePath) {
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return { feeds: {}, regionId: null };
  }
}

async function saveState(filePath, state) {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(state, null, 2));
}

/** Адрес картинки: в разных форматах фида это строка или { url, type } */
const imageUrl = (img) => (typeof img === "string" ? img : img?.url) || null;

/** Планировка лота: сначала явная «plan», иначе первая картинка */
export function planImage(offer) {
  const images = offer.images ?? [];
  // «plan floor» — поэтажный план, не планировка квартиры: нужен точный тип
  const plan = images.find((i) => typeof i === "object" && i?.type === "plan");
  return imageUrl(plan) || imageUrl(images[0]);
}

/**
 * Планировку качаем к себе только если её адрес у источника поменялся.
 * Раньше каждая синхронизация (каждые 6 часов) заново скачивала и сохраняла
 * планировку каждого лота: ~3–5 тыс. новых файлов за прогон в uploads,
 * при том что сами картинки не менялись.
 */
/**
 * Уже сохранённые планировки по адресу источника — из всего состояния.
 * Одна планировка повторяется на десятках этажей: файл на неё нужен один.
 */
export function storedPlansBySource(state) {
  const map = new Map();
  for (const bucket of Object.values(state?.feeds ?? {})) {
    for (const entry of Object.values(bucket ?? {})) {
      if (entry?.planSrc && entry?.planUrl) map.set(entry.planSrc, entry.planUrl);
    }
  }
  return map;
}

export function needsPlanUpload(entry, planUrl) {
  if (!planUrl) return false;
  return !(entry?.planSrc === planUrl && entry?.planUrl);
}

/** /uploads/media/x.png → <MEDIA_ROOT>/media/x.png (так их раздаёт API) */
export function localMediaPath(url, mediaRoot = process.env.MEDIA_ROOT) {
  if (!mediaRoot || typeof url !== "string" || !url.startsWith("/uploads/")) return null;
  const rel = url.slice("/uploads/".length);
  if (!rel || rel.includes("..")) return null;
  return join(mediaRoot, rel);
}

/**
 * Ключ квартиры для привязки лота к объявлению: корпус + номер.
 * В разных выгрузках корпус пишется как «Корпус 4» и «4» — служебные слова
 * отбрасываем. Номер квартиры сам по себе не уникален (повторяется в корпусах).
 */
export function lotKey(building, number) {
  const norm = (s) =>
    String(s ?? "")
      .toLowerCase()
      .replace(/корпус|корп\.?|литер|дом|№/g, "")
      .replace(/[\s.]+/g, "");
  const n = norm(number);
  return n ? `${norm(building)}|${n}` : null;
}

const listingKey = (l) => lotKey(l.apartment?.buildingName ?? l.building?.name, l.apartment?.number);

/**
 * Лоты фида, которых нет в состоянии, привязываем к уже существующим
 * объявлениям ЖК по корпусу и номеру. Так состояние восстанавливается после
 * переезда сервера, а «Граф Толстой» (в фиде нет площадей, создать новые
 * объявления нельзя) снова получает цены и статусы.
 * Если ключ в фиде не уникален — не привязываем: лучше пропустить, чем перепутать.
 * Из нескольких копий одной квартиры берём ту, что на сайте, иначе последнюю обновлённую.
 * @returns {Map<string, number>} externalId → listingId
 */
export function bindOffers(offers, bucket, listings) {
  const tracked = new Set(Object.values(bucket ?? {}).map((e) => e?.listingId).filter(Boolean));
  const feedCount = new Map();
  for (const o of offers) {
    const k = lotKey(o.buildingName, o.number);
    if (k) feedCount.set(k, (feedCount.get(k) ?? 0) + 1);
  }
  // Из копий одной квартиры — та, что сейчас на сайте, затем последняя обновлённая
  const onShow = (l) => (l.status === "ACTIVE" || l.status === "RESERVED" ? 1 : 0);
  const better = (a, b) =>
    onShow(a) !== onShow(b) ? onShow(a) > onShow(b) : String(a.updatedAt ?? "") > String(b.updatedAt ?? "");
  const byKey = new Map();
  for (const l of listings) {
    if (tracked.has(l.id)) continue;
    const k = listingKey(l);
    if (!k) continue;
    const prev = byKey.get(k);
    if (!prev || better(l, prev)) byKey.set(k, l);
  }
  const bound = new Map();
  for (const o of offers) {
    if (bucket?.[o.externalId]?.listingId) continue;
    const k = lotKey(o.buildingName, o.number);
    if (!k || feedCount.get(k) !== 1) continue;
    const l = byKey.get(k);
    if (!l) continue;
    bound.set(o.externalId, l.id);
    byKey.delete(k);
  }
  return bound;
}

/**
 * Объявления ЖК, которые висят на витрине, хотя в фиде их уже нет:
 * старые копии с прошлых импортов и проданные лоты, пропавшие из выгрузки.
 * Объявления агентов и продавцов (у них есть владелец) не трогаем.
 */
export function staleListings(listings, liveIds) {
  return listings.filter(
    (l) =>
      (l.status === "ACTIVE" || l.status === "RESERVED") &&
      !liveIds.has(l.id) &&
      !l.ownerUserId &&
      !l.sellerId,
  );
}

/**
 * Отделку из фида ставим только туда, где её ещё нет: поле не входит в ручные
 * правки API (manual_fields), и отделку, выбранную менеджером в админке,
 * фид иначе перезаписал бы при каждом прогоне.
 */
export function keepExistingFinishing(apartmentPatch, current) {
  const has = current?.apartment?.finishingId ?? current?.apartment?.finishing?.id;
  if (has != null && apartmentPatch) delete apartmentPatch.finishingId;
  return apartmentPatch;
}

/** Доля снимаемых, выше которой считаем, что фид отдал неполные данные, и ничего не снимаем */
const MAX_HIDE_SHARE = Number(process.env.SYNC_MAX_HIDE_SHARE || 0.6);

/**
 * Обложка ЖК — копия на нашем сервере, а не ссылка на сайт поставщика.
 * Фото, загруженное в админке, не перезаписываем.
 */
/** Основной домен сайта, если PUBLIC_SITE_URL не передан (ecosystem.config.js передаёт его из .env) */
export const DEFAULT_SITE_URL = "https://www.ugakcent.ru";
/** Наши адреса: прежний (до переезда 2026-12-10) и оба варианта нового — картинки с них считаем своими */
const OWN_MEDIA_HOSTS = ["yugaktsent.neeklo.ru", "www.ugakcent.ru", "ugakcent.ru"];

/** API обложек принимает только полный адрес: /uploads/… → https://сайт/uploads/… */
export function absoluteMediaUrl(url, site = process.env.PUBLIC_SITE_URL || DEFAULT_SITE_URL) {
  return typeof url === "string" && url.startsWith("/") ? `${site.replace(/\/$/, "")}${url}` : url;
}

/**
 * Ключ сравнения своих картинок: путь без домена для /uploads/… и для наших хостов.
 * После переезда в базе могут быть и старые, и новые адреса одного файла — синхронизация
 * не должна принимать их за «фото из админки» и переставать обновлять обложку и галерею.
 */
export function ownMediaKey(url, site = process.env.PUBLIC_SITE_URL || DEFAULT_SITE_URL) {
  if (typeof url !== "string") return url;
  if (url.startsWith("/")) return url;
  try {
    const u = new URL(url);
    const hosts = new Set(OWN_MEDIA_HOSTS);
    try {
      hosts.add(new URL(site).host);
    } catch {
      /* кривой PUBLIC_SITE_URL — только известные хосты */
    }
    return hosts.has(u.host) ? `${u.pathname}${u.search}` : url;
  } catch {
    return url;
  }
}

const sameMediaList = (a, b) =>
  a.length === b.length && a.every((u, i) => ownMediaKey(u) === ownMediaKey(b[i]));

/**
 * Кандидаты в обложку по порядку: кадры дома из лотов, затем остальные фото без типа.
 * Нужны запасные: у ССК первое фото «Корсакова» отдаёт 404 у самого застройщика.
 */
export function coverCandidates(offers, limit = 5) {
  const out = [];
  const add = (url) => {
    if (url && !out.includes(url) && out.length < limit) out.push(url);
  };
  for (const o of offers) add(o.buildingImage);
  for (const o of offers) for (const img of o.images ?? []) if (!img.type) add(img.url);
  return out;
}

const NOT_PHOTO_RE = /plan|planer|layout|floor|этаж/i;

/**
 * Фото комплекса для галереи: кадры без типа из всех лотов (у ССК их 5–10 на ЖК), без планировок.
 * Первый кадр уходит в обложку, в галерею — остальные.
 */
export function galleryCandidates(offers, limit = 8) {
  return coverCandidates(offers, limit + 1)
    .filter((u) => !NOT_PHOTO_RE.test(String(u).split("/").pop() ?? ""))
    .slice(1, limit + 1);
}

/**
 * Галерея ЖК из фида (задача со встречи 23.11: «все фото из фидов в карточку»). Фото качаем к себе
 * один раз (исходники до 5000 px, отдаём через ресайзер). Галерею, которую менеджер поменял в админке,
 * не трогаем: обновляем только пустую или ту, что сами поставили в прошлый раз.
 */
/** Отпечаток файла, скачанного к нам; null — файла нет на диске (тогда кадр не отсекаем) */
function mediaFingerprint(url, mediaRoot) {
  const path = localMediaPath(typeof url === "string" ? url.replace(/^https?:\/\/[^/]+/, "") : url, mediaRoot);
  if (!path || !existsSync(path)) return null;
  try {
    return createHash("sha1").update(readFileSync(path)).digest("hex");
  } catch {
    return null;
  }
}

/**
 * Галерея без повторов: один и тот же кадр под разными адресами фида и копия обложки.
 * Порядок сохраняется, файлы, которых нет на диске, остаются как есть.
 */
export function uniqueByContent(urls, coverUrl = null, mediaRoot = process.env.MEDIA_ROOT) {
  const seen = new Set();
  const coverPrint = coverUrl ? mediaFingerprint(coverUrl, mediaRoot) : null;
  if (coverPrint) seen.add(coverPrint);
  const out = [];
  for (const u of urls) {
    const print = mediaFingerprint(u, mediaRoot);
    if (print && seen.has(print)) continue;
    if (print) seen.add(print);
    out.push(u);
  }
  return out;
}

export async function syncGallery(lg, state, blockId, sources) {
  if (sources.length < 2) return null;
  const galleries = (state.galleries ??= {});
  const prev = galleries[blockId];
  let current = [];
  try {
    const content = await lg.blockContent(blockId);
    current = Array.isArray(content.gallery) ? content.gallery : [];
  } catch {
    return "skipped";
  }
  const prevAbs = prev?.urls?.map((u) => absoluteMediaUrl(u)) ?? [];
  const ours = current.length === 0 || (prevAbs.length > 0 && sameMediaList(current, prevAbs));
  if (!ours) return "admin";
  const coverUrl = state.covers?.[blockId]?.url ?? null;
  if (prev && JSON.stringify(prev.srcs) === JSON.stringify(sources)) {
    // Все кадры фида совпали с обложкой — галереи нет, и качать заново нечего
    if (current.length === 0 && prev.urls.length === 0) return "kept";
  }
  if (prev && JSON.stringify(prev.srcs) === JSON.stringify(sources) && current.length > 0) {
    // Раньше дубли не отсекались: у Eden и Sun Garden фид отдаёт один кадр под разными адресами
    const unique = uniqueByContent(prev.urls, coverUrl);
    if (unique.length === prev.urls.length) return "kept";
    await lg.setBlockGallery(blockId, unique.map((u) => absoluteMediaUrl(u)));
    galleries[blockId] = { srcs: sources, urls: unique };
    return "deduped";
  }
  const urls = [];
  for (const src of sources) {
    const cached = prev?.srcs?.indexOf(src) ?? -1;
    if (cached >= 0 && prev.urls[cached]) {
      urls.push(prev.urls[cached]);
      continue;
    }
    try {
      urls.push(await lg.uploadRemoteImage(src));
    } catch (err) {
      console.warn(`[profitbase-sync] фото галереи ЖК ${blockId} не скачано (${src}): ${err.message}`);
    }
  }
  if (!urls.length) return "failed";
  const unique = uniqueByContent(urls, coverUrl);
  if (!unique.length) {
    // Все кадры совпали с обложкой: галерея из одной обложки не нужна, но запоминаем, чтобы не качать снова
    galleries[blockId] = { srcs: sources, urls: [] };
    return "same-as-cover";
  }
  await lg.setBlockGallery(blockId, unique.map((u) => absoluteMediaUrl(u)));
  galleries[blockId] = { srcs: sources, urls: unique };
  return "uploaded";
}

/**
 * Адрес ЖК по адресам лотов: общая часть без номеров домов и литеров.
 * «…, ул. Западная, 1» и «…, ул. Западная, 3» → «…, ул. Западная». Не сошлось дальше города — null.
 */
export function commonAddress(offers) {
  const lists = offers
    .map((o) => String(o.address ?? "").split(",").map((p) => p.trim().replace(/\s+/g, " ")).filter(Boolean))
    .filter((p) => p.length > 0);
  if (!lists.length || lists.length !== offers.length) return null;
  let common = lists[0];
  for (const parts of lists) {
    let i = 0;
    while (i < common.length && i < parts.length && common[i] === parts[i]) i += 1;
    common = common.slice(0, i);
  }
  if (common.length < 2) return null;
  // «ул. Сормовская.» — лишняя точка в фиде; сокращения («г.», «пос.») стоят в начале и не страдают
  return common.map((p) => p.replace(/(\p{L}{4,})\.$/u, "$1")).join(", ");
}

/** Координаты ЖК: только если фид указывает одну и ту же точку у всех лотов */
export function commonPoint(offers) {
  const first = offers[0];
  const lat = first?.latitude;
  const lng = first?.longitude;
  if (!(Math.abs(lat) > 0 && Math.abs(lat) <= 90 && Math.abs(lng) > 0 && Math.abs(lng) <= 180)) return null;
  return offers.every((o) => o.latitude === lat && o.longitude === lng) ? { latitude: lat, longitude: lng } : null;
}

/** Адрес и точка на карте из фида — только в пустые поля: заполненное в админке не трогаем */
export async function syncLocation(lg, blockId, offers) {
  const address = commonAddress(offers);
  const point = commonPoint(offers);
  if (!address && !point) return null;
  const current = await lg.blockLocation(blockId);
  const patch = {
    ...(address && !current.address ? { address } : {}),
    ...(point && current.latitude == null && current.longitude == null ? point : {}),
  };
  if (!Object.keys(patch).length) return "kept";
  await lg.setBlockLocation(blockId, patch);
  return "filled";
}

async function syncCover(lg, state, blockId, sources, skipMedia) {
  const src = sources[0];
  const covers = (state.covers ??= {});
  const saved = covers[blockId];
  const savedAbs = saved?.url ? absoluteMediaUrl(saved.url) : null;
  let current = null;
  try {
    current = await lg.blockCoverUrl(blockId);
  } catch {
    current = null;
  }
  // Наша обложка — пустая, ссылка поставщика или ранее скачанная нами копия
  const isOurs =
    !current ||
    /profitbase\.ru\//i.test(current) ||
    current === src ||
    (savedAbs != null && ownMediaKey(current) === ownMediaKey(savedAbs));
  if (!isOurs) return "admin";
  if (saved?.src && sources.includes(saved.src) && savedAbs) {
    // Тот же файл на прежнем домене — переписываем адрес на текущий
    if (current !== savedAbs) await lg.setBlockCover(blockId, savedAbs);
    return "kept";
  }
  if (skipMedia) {
    await lg.setBlockCover(blockId, src);
    return "remote";
  }
  for (const candidate of sources) {
    try {
      const url = await lg.uploadRemoteImage(candidate);
      covers[blockId] = { src: candidate, url };
      await lg.setBlockCover(blockId, absoluteMediaUrl(url));
      return "uploaded";
    } catch (err) {
      console.warn(`[profitbase-sync] обложка ЖК ${blockId} не скачана (${candidate}): ${err.message}`);
    }
  }
  return "failed";
}

/**
 * Первый прогон после обновления: в состоянии ещё нет planSrc, но у объявления
 * в базе уже может быть планировка. Если её файл на диске есть — берём его,
 * а не качаем заново (на сервере мало места). Если файла нет (не доехал при
 * переезде сервера) — вернём null, и планировка загрузится заново.
 */
async function adoptStoredPlan(lg, entry) {
  if (!entry?.listingId || entry.planSrc) return null;
  try {
    const listing = await lg.api(`/listings/${entry.listingId}`);
    const stored = listing?.apartment?.planUrl;
    const path = localMediaPath(stored);
    return path && existsSync(path) ? stored : null;
  } catch {
    return null;
  }
}

/** Субъекты, где работает агентство: всё остальное в фиде — чужой проект (как «Борский» ССК в Ленобласти) */
const ALLOWED_SUBJECTS = (process.env.SYNC_ALLOWED_SUBJECTS || "краснодарский край,республика адыгея,адыгея")
  .split(",")
  .map((x) => x.trim().toLowerCase())
  .filter(Boolean);

/**
 * Если больше половины лотов с указанным регионом — вне ALLOWED_SUBJECTS, возвращает «Регион (город)».
 * Лоты без региона (ДомКлик, ЦИАН, Profitbase) не учитываются — проверка срабатывает только по явным данным.
 */
export function foreignRegionOf(offers, allowed = ALLOWED_SUBJECTS) {
  const withSubject = offers.filter((o) => o.subject);
  if (!withSubject.length) return null;
  const foreign = withSubject.filter((o) => !allowed.includes(String(o.subject).trim().toLowerCase()));
  if (foreign.length * 2 <= withSubject.length) return null;
  const top = (key) => {
    const c = new Map();
    for (const o of foreign) if (o[key]) c.set(o[key], (c.get(o[key]) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const subject = top("subject");
  const locality = top("locality");
  return locality && locality !== subject ? `${subject} (${locality})` : subject;
}

/**
 * Прогон по резервному фиду: обновляем цену и статус квартир, которые уже на витрине.
 * Новые не добавляем (у другой выгрузки свои номера лотов — вышли бы дубли) и недостающие не снимаем.
 */
async function applyBackup(offers, lg, bucket, listings) {
  const matched = matchBackupOffers(offers, bucket, listings);
  const externalIdOf = new Map(Object.entries(bucket).map(([id, e]) => [e?.listingId, id]));
  const result = { updated: 0, errors: [] };
  for (const [listingId, offer] of matched) {
    if (!(offer.price > 0)) continue;
    const { status, isPublished } = OFFER_TO_LISTING[offer.status] ?? OFFER_TO_LISTING.available;
    try {
      await lg.updateListing(listingId, { price: offer.price, status, isPublished });
      const entry = bucket[externalIdOf.get(listingId)];
      if (entry) Object.assign(entry, { price: offer.price, status: offer.status });
      result.updated += 1;
    } catch (err) {
      result.errors.push({ externalId: offer.externalId, error: err.message });
    }
  }
  return result;
}

/** Снять с витрины квартиры, которые завёл именно этот фид */
async function hideTracked(lg, bucket, blockId) {
  const ids = new Set(Object.values(bucket).map((e) => e?.listingId));
  for (const l of await lg.loadBlockListings(blockId)) {
    if (ids.has(l.id) && (l.status === "ACTIVE" || l.status === "RESERVED")) await lg.hideListing(l.id);
  }
}

export async function syncFeed(feedConfig, lg, state, feedKey, sourceOptions = {}) {
  const feedUrl = feedConfig.feed_url;
  if (!feedUrl) return { skipped: true, reason: "no feed_url" };

  if (feedConfig.regionId) {
    lg.regionId = feedConfig.regionId;
    lg.blocksByName.clear();
  } else {
    await lg.ensureRegion();
  }

  const blockName =
    feedConfig.block_name ||
    feedConfig.name ||
    feedConfig.development_name ||
    "ЖК";
  const bucket = state.feeds[feedKey] || (state.feeds[feedKey] = {});
  const lastGood = (state.lastGood ??= {});
  let backupListings = null;
  // TrendAgent в резервной ссылке — только источник площади: брони в нём не видно, а цены бывают недельной давности
  const areaDonor = isTrendAgentUrl(feedConfig.backup_feed_url) ? feedConfig.backup_feed_url : null;
  // Основной фид, при сбое — резервный. Если негодны оба, здесь исключение: на сайте остаются прошлые данные
  const { offers, source, partial, note } = await loadWithBackup(
    { url: feedUrl, backupUrl: areaDonor ? null : feedConfig.backup_feed_url, lastGoodTotal: lastGood[feedKey]?.total ?? feedConfig.last_good_total ?? 0 },
    {
      ...sourceOptions,
      acceptBackup: async (backupOffers) => {
        const foreign = foreignRegionOf(backupOffers);
        if (foreign) return `он про другой регион: ${foreign}`;
        backupListings = await lg.loadBlockListings((await lg.ensureBlock(blockName)).id);
        return backupProblem(backupOffers, bucket, backupListings, MAX_HIDE_SHARE);
      },
    },
  ).catch(async (err) => {
    // Выпуск TrendAgent целый, а квартир этого ЖК в нём нет: распродан или снят с рекламы — убираем с витрины
    if (err.feedStatus === "empty" && isTrendAgentUrl(feedUrl)) await hideTracked(lg, bucket, (await lg.ensureBlock(blockName)).id);
    throw err;
  });
  // TrendAgent выходит раз в неделю: пока выпуск тот же, тысячи квартир заново не пишем
  const exportedAt = source === "primary" ? offers[0]?.exportedAt : undefined;
  if (exportedAt && !feedConfig.force && lastGood[feedKey]?.exportedAt === exportedAt) {
    if (feedConfig.id) await lg.markFeedSynced(feedConfig.id, { status: "ok", source, total: offers.length, created: 0, updated: 0, errors: 0 });
    return { feed: feedKey, block: blockName, source, total: offers.length, created: 0, updated: 0, hidden: 0, unchanged: true };
  }
  if (source === "primary" && areaDonor && offers.some((o) => !o.area)) {
    try {
      const donors = await (sourceOptions.load ?? fetchProfitbaseFeed)(areaDonor);
      console.log(`[profitbase-sync] ${feedKey}: площадь из TrendAgent у ${fillMissingAreas(offers, donors)} из ${offers.length} квартир`);
      // Фото дома застройщик тоже может не отдавать — тогда обложка и галерея из TrendAgent
      const donor = donors.find((o) => o.buildingImage);
      const holder = offers.find((o) => o.images?.some((i) => i.type === "plan"));
      if (donor && holder && !coverCandidates(offers).length) {
        holder.buildingImage = donor.buildingImage;
        holder.images = [...holder.images, ...donor.images.filter((i) => !i.type)];
      }
    } catch (err) {
      console.warn(`[profitbase-sync] ${feedKey}: площадь из TrendAgent не получена: ${err.message}`);
    }
  }
  if (note) console.warn(`[profitbase-sync] ${feedKey}: ${note}${source === "backup" ? " — берём резервный фид" : ""}`);
  const block = await lg.ensureBlock(blockName);

  if (source === "backup") {
    const { updated, errors } = await applyBackup(offers, lg, bucket, backupListings);
    if (feedConfig.id) {
      await lg
        .markFeedSynced(feedConfig.id, {
          status: errors.length ? "error" : "ok",
          source,
          total: offers.length,
          created: 0,
          updated,
          errors: errors.length,
          errorMessage: `Цены и статусы взяты из резервного фида. Причина: ${note}`.slice(0, 1000),
        })
        .catch((err) => console.warn(`[profitbase-sync] mark-synced ${feedConfig.id}: ${err.message}`));
    }
    return { feed: feedKey, block: blockName, source, total: offers.length, created: 0, updated, hidden: 0, errors };
  }

  // Фид про другой регион: квартиры не публикуем, уже опубликованные снимаем с витрины
  const foreign = foreignRegionOf(offers);
  if (foreign) {
    const shown = (await lg.loadBlockListings(block.id)).filter((l) => l.status === "ACTIVE" || l.status === "RESERVED");
    let hidden = 0;
    if (process.env.SYNC_HIDE_DRY_RUN !== "1") {
      for (const l of shown) {
        try {
          await lg.hideListing(l.id);
          hidden += 1;
        } catch (err) {
          console.warn(`[profitbase-sync] не снято ${l.id}: ${err.message}`);
        }
      }
    }
    const message = `Фид про другой регион: ${foreign} — квартиры не показываются на сайте (снято ${hidden}). Проверьте ссылку на фид или регион ЖК`;
    console.warn(`[profitbase-sync] ${feedKey}: ${message}`);
    if (feedConfig.id) {
      await lg
        .markFeedSynced(feedConfig.id, { status: "error", total: offers.length, created: 0, updated: 0, errors: 1, errorMessage: message })
        .catch(() => {});
    }
    return { feed: feedKey, block: blockName, total: offers.length, created: 0, updated: 0, skipped: offers.length, hidden, foreignRegion: foreign };
  }

  const skipMedia =
    process.env.FEED_SKIP_MEDIA === "1" || process.env.FEED_SKIP_MEDIA === "true";
  // «Фото по ссылке»: планировки и обложку не качаем на диск, в базу пишем адрес
  // поставщика (на сервере мало места; nginx-ресайзер кэширует Profitbase-картинки).
  const remoteMedia =
    feedConfig.media === "remote" ||
    process.env.FEED_REMOTE_MEDIA === "1" ||
    process.env.FEED_REMOTE_MEDIA === "true";
  const plansBySource = storedPlansBySource(state);

  // Корпуса и обложку заводим один раз на фид, до разбора лотов:
  // из корпусов карточка ЖК берёт срок сдачи, из обложки — фото.
  const seenBuildings = new Map();
  for (const offer of offers) {
    if (!offer.buildingName) continue;
    if (!seenBuildings.has(offer.buildingName)) {
      seenBuildings.set(offer.buildingName, offer.completionQuarter ?? null);
    }
  }
  for (const [name, deadline] of seenBuildings) {
    await lg.ensureBuilding(block.id, name, deadline);
  }

  const covers = coverCandidates(offers);
    // Обложку (одна на ЖК) храним у себя даже в режиме «фото по ссылке»: исходники у застройщиков
  // бывают по 5000 px, а локальный ресайзер nginx отдаёт их сжатыми.
  const coverState = covers.length ? await syncCover(lg, state, block.id, covers, skipMedia) : null;
  let galleryState = null;
  try {
    galleryState = await syncGallery(lg, state, block.id, galleryCandidates(offers));
  } catch (err) {
    galleryState = "failed";
    console.warn(`[profitbase-sync] галерея ЖК ${block.id}: ${err.message}`);
  }

  try {
    await syncLocation(lg, block.id, offers);
  } catch (err) {
    console.warn(`[profitbase-sync] адрес ЖК ${block.id}: ${err.message}`);
  }

  const blockListings = offers.length > 0 ? await lg.loadBlockListings(block.id) : [];
  const bound = bindOffers(offers, bucket, blockListings);
  for (const [externalId, listingId] of bound) bucket[externalId] = { listingId };

  const result = {
    feed: feedKey,
    block: blockName,
    source,
    total: offers.length,
    created: 0,
    updated: 0,
    skipped: 0,
    plansUploaded: 0,
    plansReused: 0,
    plansFailed: 0,
    withoutPlan: 0,
    hasCover: covers.length > 0,
    cover: coverState,
    gallery: galleryState,
    bound: bound.size,
    hidden: 0,
    skippedNoArea: 0,
    errors: [],
  };
  const listingById = new Map(blockListings.map((l) => [l.id, l]));
  const noAreaSample = [];
  const liveIds = new Set();

  for (let i = 0; i < offers.length; i++) {
    const offer = offers[i];
    try {
      // Существующее объявление обновляем даже без площади в фиде:
      // цена и статус важнее, а площадь в базе уже есть.
      const isUpdate = Boolean(bucket[offer.externalId]?.listingId);
      const payload = lg.buildApartmentPayload(offer, block.id, isUpdate);
      if (!payload) {
        result.skipped += 1;
        if (offer.price > 0 && !(offer.area >= 10)) {
          result.skippedNoArea += 1;
          if (noAreaSample.length < 5) noAreaSample.push(offer.externalId);
        }
        continue;
      }

      const existing = bucket[offer.externalId];
      const planSrc = planImage(offer);
      let planStored = null;
      if (remoteMedia && planSrc) {
        planStored = planSrc;
        payload.apartment.planUrl = planSrc;
      } else if (!skipMedia && planSrc) {
        const adopted = await adoptStoredPlan(lg, existing);
        if (adopted) {
          planStored = adopted;
          plansBySource.set(planSrc, adopted);
          result.plansReused += 1;
        } else if (needsPlanUpload(existing, planSrc) && plansBySource.has(planSrc)) {
          planStored = plansBySource.get(planSrc);
          result.plansReused += 1;
        } else if (needsPlanUpload(existing, planSrc)) {
          try {
            planStored = await lg.uploadRemoteImage(planSrc);
            plansBySource.set(planSrc, planStored);
            result.plansUploaded += 1;
          } catch (err) {
            result.plansFailed += 1;
            console.warn(
              `[profitbase-sync] media skip ${offer.externalId}: ${err.message}`,
            );
          }
        } else {
          planStored = existing.planUrl;
        }
        if (planStored) payload.apartment.planUrl = planStored;
      }
      if (!planSrc) result.withoutPlan += 1;

      if (!existing?.listingId) {
        const created = await lg.createListing(payload);
        bucket[offer.externalId] = {
          listingId: created.id,
          price: offer.price,
          status: offer.status,
          ...(planStored ? { planSrc, planUrl: planStored } : {}),
        };
        result.created += 1;
      } else {
        keepExistingFinishing(payload.apartment, listingById.get(existing.listingId));
        await lg.updateListing(existing.listingId, {
          price: payload.price,
          status: payload.status,
          isPublished: payload.isPublished,
          apartment: payload.apartment,
        });
        bucket[offer.externalId].price = offer.price;
        bucket[offer.externalId].status = offer.status;
        if (planStored) {
          bucket[offer.externalId].planSrc = planSrc;
          bucket[offer.externalId].planUrl = planStored;
        }
        result.updated += 1;
      }
      liveIds.add(bucket[offer.externalId].listingId);

      if ((i + 1) % 25 === 0) {
        console.log(
          `[profitbase-sync] ${feedKey}: ${i + 1}/${offers.length} created=${result.created} updated=${result.updated}`,
        );
      }
    } catch (err) {
      result.errors.push({ externalId: offer.externalId, error: err.message });
      // Лот есть в фиде, просто не обновился — снимать его с витрины нельзя
      const id = bucket[offer.externalId]?.listingId;
      if (id) liveIds.add(id);
    }
  }

  if (result.skippedNoArea > 0) {
    console.warn(
      `[profitbase-sync] ${feedKey}: ${result.skippedNoArea} новых лотов без общей площади не созданы (например ${noAreaSample.join(", ")})`,
    );
  }

  // Пропущенные лоты (без цены, без площади) тоже есть в фиде — их не снимаем
  for (const offer of offers) {
    const id = bucket[offer.externalId]?.listingId;
    if (id) liveIds.add(id);
  }

  // Снимаем с витрины то, чего в фиде больше нет. Только при полном и
  // успешном прогоне: если фид пришёл урезанным, лучше ничего не трогать.
  const stale = staleListings(blockListings, liveIds);
  // База для проверки — сколько квартир на витрине или в фиде: после привязки
  // на сайт выходят лоты, которые до прогона были скрыты
  const onShow = Math.max(
    blockListings.filter((l) => l.status === "ACTIVE" || l.status === "RESERVED").length,
    liveIds.size,
  );
  if (stale.length > 0) {
    if (partial) {
      console.warn(`[profitbase-sync] ${feedKey}: фид неполный, ничего не снимаем (${stale.length} квартир остаются)`);
    } else if (result.errors.length > result.total * 0.05) {
      console.warn(`[profitbase-sync] ${feedKey}: много ошибок, устаревшие не снимаем`);
    } else if (stale.length > onShow * MAX_HIDE_SHARE) {
      console.warn(
        `[profitbase-sync] ${feedKey}: к снятию ${stale.length} из ${onShow} — похоже на неполный фид, пропускаем`,
      );
    } else if (process.env.SYNC_HIDE_DRY_RUN === "1") {
      result.wouldHide = stale.length;
    } else {
      for (const l of stale) {
        try {
          await lg.hideListing(l.id);
          result.hidden += 1;
        } catch (err) {
          console.warn(`[profitbase-sync] не снято ${l.id}: ${err.message}`);
        }
      }
    }
  }

  // С этим объёмом сравним следующий прогон
  if (!partial && result.total > 0) {
    // Выпуск с ошибками пройдём ещё раз в следующий прогон
    lastGood[feedKey] = { total: result.total, at: new Date().toISOString(), ...(exportedAt && !result.errors.length && result.hidden === stale.length && result.created + result.updated > 0 ? { exportedAt } : {}) };
  }

  if (feedConfig.id) {
    try {
      const allSkipped = result.total > 0 && result.created + result.updated === 0 && result.skipped > 0;
      const status =
        result.total === 0
          ? "empty"
          : result.errors?.length || allSkipped
            ? "error"
            : "ok";
      await lg.markFeedSynced(feedConfig.id, {
        status,
        source,
        total: result.total,
        created: result.created,
        updated: result.updated,
        errors: result.errors?.length ?? 0,
        ...(result.errors?.length
          ? { errorMessage: lotErrorText(result.errors[0], result.errors.length).slice(0, 1000) }
          : allSkipped
            ? { errorMessage: `Все ${result.skipped} лотов пропущены: в выгрузке нет площади или цены, без них квартиру на сайт не добавить` }
            : partial
              ? { errorMessage: `Квартиры с сайта не снимаем: ${note}`.slice(0, 1000) }
              : {}),
      });
    } catch (err) {
      console.warn(`[profitbase-sync] mark-synced ${feedConfig.id}: ${err.message}`);
    }
  }

  return result;
}

/**
 * Фиды, которые ждут внеочередной синхронизации: новые (ещё ни разу не
 * синхронизированы) и изменённые в админке после последнего прогона.
 * Кнопка «Синхронизировать» в админке просто обновляет запись фида.
 * Отметка о синхронизации сама обновляет запись, поэтому нужен запас в пару секунд.
 */
export function pendingFeedIds(rows) {
  return rows
    .filter((r) => r.isEnabled !== false)
    .filter((r) => {
      if (!r.lastSyncedAt) return true;
      return new Date(r.updatedAt).getTime() - new Date(r.lastSyncedAt).getTime() > 5000;
    })
    .map((r) => r.id);
}

/** Есть ли что синхронизировать вне расписания — для опроса из службы */
export async function findPendingFeeds() {
  const base = process.env.LG_API_BASE || "http://127.0.0.1:3025/api/v1";
  const lg = new LiveGridClient(base, requireEnv("LG_ADMIN_EMAIL"), requireEnv("LG_ADMIN_PASSWORD"));
  return pendingFeedIds(await lg.loadFeedLinks());
}

/** Фид из админки → настройки синхронизации */
export function feedFromLink(row) {
  return {
    id: row.id,
    name: row.name,
    feed_url: row.feedUrl,
    backup_feed_url: row.backupFeedUrl || null,
    last_good_total: row.lastSyncStatus === "ok" && row.lastSyncSource !== "backup" ? row.lastSyncTotal : null,
    block_name: row.blockName || row.name,
    regionId: row.regionId,
    region: row.region,
    media: row.mediaMode === "local" ? "local" : "remote",
  };
}

/**
 * Ключ состояния синхронизации — название фида, как было, пока фиды жили в FEEDS_JSON.
 * Так перенос фидов в админку не теряет связку «лот → объявление» и не плодит дубли.
 * Если когда-то состояние писалось по id — продолжаем по id.
 */
export function stateKeyFor(feed, state, idx = 0) {
  if (feed.id != null && (state?.feeds?.[String(feed.id)] || isTrendAgentUrl(feed.feed_url))) return String(feed.id);
  return feed.name || (feed.id != null ? String(feed.id) : `feed-${idx}`);
}

async function resolveFeeds(lg) {
  try {
    const rows = await lg.loadFeedLinks();
    // Список ведётся в админке, как только там есть хоть один фид (даже выключенный)
    if (Array.isArray(rows) && rows.length > 0) {
      const enabled = rows.filter((r) => r.isEnabled !== false);
      console.log(`[profitbase-sync] loaded ${enabled.length}/${rows.length} enabled feed(s) from admin`);
      return enabled.map(feedFromLink);
    }
  } catch (err) {
    console.warn(`[profitbase-sync] feed-links API unavailable: ${err.message}`);
  }

  if (process.env.FEEDS_JSON) {
    console.log("[profitbase-sync] using FEEDS_JSON env fallback");
    return JSON.parse(process.env.FEEDS_JSON);
  }

  return [];
}

/** Понятная причина сбоя для админки: «fetch failed» без причины ничего не говорит */
/** Ошибка по лоту для админки: элемент errors — объект { externalId, error } или строка. */
export function lotErrorText(e, count = 1) {
  const text = e && typeof e === "object" ? String(e.error ?? JSON.stringify(e)) : String(e);
  const id = e && typeof e === "object" && e.externalId ? ` (лот ${e.externalId})` : "";
  return `${count > 1 ? `Ошибок: ${count}. ` : ""}${text}${id}`;
}

export function syncErrorText(err) {
  const cause = err?.cause?.code || err?.cause?.message;
  const base = err?.message || String(err);
  return (cause && !base.includes(cause) ? `${base}: ${cause}` : base).slice(0, 1000);
}

function requireEnv(name) {
  const v = process.env[name];
  if (!v) {
    throw new Error(
      `Не задана переменная окружения ${name} — укажите её в .env на сервере`,
    );
  }
  return v;
}

/**
 * Простая блокировка от параллельных прогонов.
 *
 * Без неё два запуска (служба по cron и ручной) читают одно состояние,
 * оба не находят объявления и создают их заново — так в каталоге появились
 * дубли на 889 лотов. Состояние в файле не спасает: его перезаписывает
 * тот, кто финишировал последним.
 */
let running = false;
async function withLock(stateFile, fn) {
  if (running) {
    console.log("[profitbase-sync] прогон уже идёт — пропускаем");
    return;
  }
  running = true;
  try {
    return await withFileLock(stateFile, fn);
  } finally {
    running = false;
  }
}

async function withFileLock(stateFile, fn) {
  const { open, unlink, readFile } = await import("node:fs/promises");
  const lockPath = `${stateFile}.lock`;
  // Живой процесс не прерываем: первая загрузка многих ЖК идёт дольше получаса. Предел — на случай чужого PID
  const STALE_MS = 6 * 60 * 60 * 1000;

  let handle;
  try {
    handle = await open(lockPath, "wx");
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
    // Замок мог остаться от упавшего прогона: считаем его протухшим,
    // если процесса уже нет или он держится дольше шести часов.
    let stale = true;
    try {
      const raw = await readFile(lockPath, "utf8");
      const { pid, startedAt } = JSON.parse(raw);
      const tooOld = Date.now() - Number(startedAt || 0) > STALE_MS;
      let alive = false;
      if (pid && Number(pid) !== process.pid) {
        try {
          process.kill(Number(pid), 0);
          alive = true;
        } catch {
          alive = false;
        }
      }
      stale = tooOld || !alive;
    } catch {
      stale = true;
    }
    if (!stale) {
      console.log("[profitbase-sync] другой прогон уже идёт — пропускаем");
      return;
    }
    console.warn("[profitbase-sync] снимаю протухший замок");
    await unlink(lockPath).catch(() => {});
    handle = await open(lockPath, "wx");
  }

  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid, startedAt: Date.now() }));
    await handle.close();
    return await fn();
  } finally {
    await unlink(lockPath).catch(() => {});
  }
}

export async function runSync(opts = {}) {
  const stateFile = process.env.STATE_FILE || "./state.json";
  return withLock(stateFile, () => runSyncUnlocked(opts));
}

/** @param {{ persist?: Function, only?: number[] }} opts only — синхронизировать только эти фиды */
async function runSyncUnlocked({ persist, only } = {}) {
  const base = process.env.LG_API_BASE || "http://127.0.0.1:3025/api/v1";
  // Учётка только из окружения: значений по умолчанию быть не должно.
  const email = requireEnv("LG_ADMIN_EMAIL");
  const password = requireEnv("LG_ADMIN_PASSWORD");
  const stateFile = process.env.STATE_FILE || "./state.json";

  const lg = new LiveGridClient(base, email, password);
  await lg.login();
  // Справочник типов комнат нужен до разбора лотов: без него комнатность
  // некуда записать, и прайс по типам квартир в карточке остаётся пустым.
  await lg.ensureRoomTypes();
  // Отделка передаётся id справочника: читаем его один раз на прогон
  await lg.loadFinishings();

  const allFeeds = await resolveFeeds(lg);
  // only — новый, изменённый или запущенный кнопкой фид: пишем заново, даже если выпуск тот же
  const feeds = only?.length ? allFeeds.filter((f) => only.includes(f.id)).map((f) => ({ ...f, force: true })) : allFeeds;
  if (!Array.isArray(feeds) || feeds.length === 0) {
    console.log("[profitbase-sync] no feeds configured — nothing to sync");
    return;
  }

  const region = await lg.ensureRegion();

  const state = await loadState(stateFile);
  state.regionId = region.id;
  if (!state.feeds) state.feeds = {};

  console.log(
    `[profitbase-sync] region=${region.code} (${region.id}), feeds=${feeds.length}`,
  );

  for (let idx = 0; idx < feeds.length; idx++) {
    const feed = feeds[idx];
    const key = stateKeyFor(feed, state, idx);
    console.log(`[profitbase-sync] syncing "${key}"…`);
    // Один недоступный фид (битый сертификат, 404 у источника) не должен
    // останавливать синхронизацию остальных ЖК.
    let result;
    try {
      result = await syncFeed(feed, lg, state, key);
    } catch (err) {
      console.error(`[profitbase-sync] feed "${key}" failed: ${err.message}`);
      if (feed.id) {
        await lg.markFeedSynced(feed.id, { status: err.feedStatus ?? "error", total: 0, created: 0, updated: 0, errors: 1, errorMessage: `${syncErrorText(err)}. На сайте остались прошлые данные`.slice(0, 1000) }).catch(() => {});
      }
      continue;
    }
    console.log(`[profitbase-sync]   → ${JSON.stringify({ ...result, errors: result.errors?.slice(0, 3) })}`);
    if (persist) await persist(state);
    else await saveState(stateFile, state);
  }

  await saveState(stateFile, state);

  try {
    await lg.refreshCatalogCache();
    console.log("[profitbase-sync] catalog cache refreshed");
  } catch (err) {
    console.warn(`[profitbase-sync] refresh-cache failed: ${err.message}`);
  }

  try {
    await lg.regenerateSitemap();
    console.log("[profitbase-sync] sitemap regenerated");
  } catch (err) {
    console.warn(`[profitbase-sync] sitemap failed: ${err.message}`);
  }

  // Цены и наличие в пререндеренном HTML (главная, каталог, ЖК) — по свежим данным
  await rerenderWebPages();

  console.log(`[profitbase-sync] done @ ${new Date().toISOString()}`);
}

async function rerenderWebPages() {
  const script = process.env.PRERENDER_WEB_SCRIPT || fileURLToPath(new URL("../../scripts/prerender-web.sh", import.meta.url));
  try {
    await access(script);
  } catch {
    return;
  }
  await new Promise((resolve) => {
    execFile("/bin/bash", [script], { timeout: 330_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const lines = String(stdout).split("\n").filter((l) => /SSR \/|Готово|пропуск|warn|ошиб/i.test(l));
      if (err) console.warn(`[profitbase-sync] prerender failed: ${err.message} ${String(stderr).slice(-300)}`);
      else console.log(`[profitbase-sync] web pages re-rendered (${lines.length} строк лога)`);
      resolve();
    });
  });
}
