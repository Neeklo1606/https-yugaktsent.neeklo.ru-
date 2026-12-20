/**
 * Откуда брать данные ЖК: основной фид, резервный фид или ничего (на сайте остаётся то, что было).
 *
 * Основной фид считается негодным, если источник не отвечает, отвечает ошибкой, отдаёт файл без лотов
 * или оборванный XML. Если лотов вдвое меньше, чем в прошлый удачный раз, фид подозрителен: пробуем
 * резерв, а без него обновляем цены, но ничего не снимаем с витрины.
 */
import { lotKey } from "./syncFeed.js";
import { fetchProfitbaseFeed } from "./profitbaseFeed.js";

/** Меньше этой доли от прошлого удачного объёма — похоже на урезанный файл */
export const MIN_VOLUME_SHARE = 0.5;
/** На маленьких ЖК пара продаж легко даёт −50 %, поэтому объём сравниваем только от 20 лотов */
export const MIN_VOLUME_BASE = 20;

const RETRY_PAUSE_MS = 3000;

export class FeedUnavailableError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "FeedUnavailableError";
    this.feedStatus = status; // error | empty
  }
}

const reasonOf = (err) => {
  if (err?.name === "TimeoutError" || err?.name === "AbortError") return "не ответил вовремя";
  const cause = err?.cause?.code || err?.cause?.message;
  const base = err?.message || String(err);
  return cause && !base.includes(cause) ? `${base}: ${cause}` : base;
};

const isPartial = (total, lastGood) => lastGood >= MIN_VOLUME_BASE && total < lastGood * MIN_VOLUME_SHARE;

async function tryLoad(url, load) {
  try {
    const offers = await load(url);
    return offers.length ? { offers } : { offers: [], empty: true, reason: "в файле нет квартир" };
  } catch (err) {
    return { offers: [], reason: reasonOf(err) };
  }
}

/**
 * @returns {Promise<{ offers: object[], source: "primary"|"backup", partial: boolean, note: string|null }>}
 * @throws {FeedUnavailableError} если брать нечего
 */
export async function loadWithBackup(
  { url, backupUrl, lastGoodTotal = 0 },
  { load = fetchProfitbaseFeed, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), acceptBackup = () => null } = {},
) {
  let primary = await tryLoad(url, load);
  if (primary.reason && !primary.empty) {
    // Короткий сбой сети — не повод уходить на резерв
    await sleep(RETRY_PAUSE_MS);
    primary = await tryLoad(url, load);
  }
  const partial = !primary.reason && isPartial(primary.offers.length, lastGoodTotal);
  if (!primary.reason && !partial) return { offers: primary.offers, source: "primary", partial: false, note: null };

  const primaryNote = partial
    ? `в основном фиде ${primary.offers.length} квартир вместо ${lastGoodTotal} — похоже на неполный файл`
    : `основной фид: ${primary.reason}`;

  let backupNote = "резервная ссылка не задана";
  if (backupUrl) {
    const backup = await tryLoad(backupUrl, load);
    const problem =
      backup.reason ??
      (partial && backup.offers.length <= primary.offers.length ? "в нём не больше квартир, чем в основном" : await acceptBackup(backup.offers));
    if (!problem) return { offers: backup.offers, source: "backup", partial: false, note: primaryNote };
    backupNote = `резервный фид: ${problem}`;
  }
  if (partial) return { offers: primary.offers, source: "primary", partial: true, note: `${primaryNote}; ${backupNote}` };
  throw new FeedUnavailableError(`${primaryNote}; ${backupNote}`, primary.empty ? "empty" : "error");
}

const onShow = (l) => l.status === "ACTIVE" || l.status === "RESERVED";

/**
 * Лоты резерва → квартиры, которые уже на витрине. У другой выгрузки того же ЖК свои внутренние номера
 * лотов, поэтому кроме номера сверяем корпус, номер квартиры и площадь (до 1 м²): так квартира из чужого
 * ЖК с тем же номером не подменит цену.
 * @returns {Map<number, object>} listingId → лот
 */
export function matchBackupOffers(offers, bucket, listings) {
  const shown = listings.filter((l) => onShow(l) && !l.ownerUserId && !l.sellerId);
  const byId = new Map(shown.map((l) => [l.id, l]));
  const count = (map, k) => k && map.set(k, (map.get(k) ?? 0) + 1);
  const keyOf = (l) => lotKey(l.apartment?.buildingName ?? l.building?.name, l.apartment?.number);
  const listingKeys = new Map();
  const offerKeys = new Map();
  for (const l of shown) count(listingKeys, keyOf(l));
  for (const o of offers) count(offerKeys, lotKey(o.buildingName, o.number));
  const byKey = new Map(shown.map((l) => [keyOf(l), l]));

  const sameArea = (o, l) => {
    const a = Number(o.area);
    const b = Number(l.apartment?.areaTotal);
    return a > 0 && b > 0 && Math.abs(a - b) <= 1;
  };
  const out = new Map();
  for (const o of offers) {
    const tracked = byId.get(bucket?.[o.externalId]?.listingId);
    if (tracked && (!o.area || sameArea(o, tracked))) {
      out.set(tracked.id, o);
      continue;
    }
    const k = lotKey(o.buildingName, o.number);
    if (!k || offerKeys.get(k) !== 1 || listingKeys.get(k) !== 1) continue;
    const l = byKey.get(k);
    if (!out.has(l.id) && sameArea(o, l)) out.set(l.id, o);
  }
  return out;
}

/** Почему резерву нельзя верить; null — можно */
export function backupProblem(offers, bucket, listings, maxHideShare) {
  const shown = listings.filter(onShow).length;
  if (!shown) return "на сайте нет квартир этого ЖК, сверить резерв не с чем";
  const matched = matchBackupOffers(offers, bucket, listings);
  if (matched.size < Math.min(offers.length, shown) * 0.5) {
    return `совпало ${matched.size} из ${shown} квартир на сайте — похоже, это выгрузка другого ЖК`;
  }
  const gone = [...matched.values()].filter((o) => o.status === "sold" || o.status === "closed").length;
  if (gone > shown * maxHideShare) return `по нему продано ${gone} из ${shown} квартир — не похоже на правду`;
  return null;
}
