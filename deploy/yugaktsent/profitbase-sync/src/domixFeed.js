import { XMLParser } from "fast-xml-parser";

/**
 * Выгрузка Domix (ГК «Точно»): Яндекс.Недвижимость, <realty-feed type="domix_xml">.
 * Отличия от Profitbase/JCAT, ради которых отдельный разбор:
 *  - в одном фиде квартиры, кладовые, машино-места и офисы (<category>) — на сайт берём только квартиры;
 *  - ЖК — в <project> («ЖК Первое место»), корпус — <building><liter>, отделка — <building><decoration>;
 *  - номер квартиры — <apartment-number>; региона нет, только строка адреса и координаты;
 *  - в фиде только лоты в продаже (статуса нет).
 * Наружу — та же форма, что profitbaseFeed.normalizeOffer.
 */
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });

const text = (v) => {
  if (v == null) return null;
  if (typeof v === "object") return v["#text"] != null ? String(v["#text"]).trim() || null : null;
  const s = String(v).trim();
  return s === "" ? null : s;
};
const num = (v) => {
  const s = text(typeof v === "object" && v && "value" in v ? v.value : v);
  if (s == null) return null;
  const n = Number(s.replace(",", ".").replace(/\s+/g, ""));
  return Number.isFinite(n) ? n : null;
};
const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

export function isDomixXml(xml) {
  return /<realty-feed[^>]*type=["']domix_xml["']/i.test(xml.slice(0, 1000));
}

/** Субъект РФ по строке адреса — для проверки «фид не про наш регион» (адреса Domix без поля региона) */
const SUBJECT_BY_ADDRESS = [
  [/краснодарский край|краснодар|анапа|новороссийск|геленджик|сочи|туапсе|агой|северская|супсех|знаменский/i, "Краснодарский край"],
  [/адыгея|майкоп|яблоновский/i, "Республика Адыгея"],
  [/крым|ялта|севастополь|симферополь/i, "Республика Крым"],
  [/ростов/i, "Ростовская область"],
  [/москва/i, "Москва"],
  [/санкт-петербург|ленинградская/i, "Санкт-Петербург"],
];

export function subjectFromAddress(address) {
  if (!address) return null;
  for (const [re, subject] of SUBJECT_BY_ADDRESS) if (re.test(address)) return subject;
  return null;
}

/** «Краснодар, пос. Знаменский, …» → «Краснодар»; «Краснодарский край, г. Краснодар» → «Краснодар» */
function localityFromAddress(address) {
  if (!address) return null;
  const parts = address.split(",").map((p) => p.trim()).filter(Boolean);
  const city = parts.find((p) => /^(г\.|город)\s*/i.test(p));
  if (city) return city.replace(/^(г\.|город)\s*/i, "").trim();
  const first = parts.find((p) => !/край|область|республика|^\d{6}$/i.test(p));
  return first ?? null;
}

const STATE = { unfinished: "unfinished", built: "built", "hand-over": "hand-over" };

export function normalizeDomixOffer(offer) {
  const category = (text(offer.category) ?? "").toLowerCase();
  if (category !== "квартира") return null;
  const externalId = text(offer["@_internal-id"]);
  if (!externalId) return null;

  const building = offer.building ?? {};
  const liter = text(building.liter);
  const address = text(offer.location?.address);
  const images = asArray(offer.image)
    .map((img) => (typeof img === "string" ? { url: img.trim(), type: null } : { url: text(img), type: img["@_tag"] ?? img["@_type"] ?? null }))
    // В фидах «Точно» встречается имя файла без адреса (barsa_4b_….png) — такие ссылки отбрасываем:
    // квартира добавляется без планировки, а не падает всей записью.
    .filter((img) => img.url && /^https?:\/\//i.test(img.url));
  const rooms = num(offer.rooms);
  const studio = /^(true|1|да|yes)$/i.test(String(text(offer.studio) ?? "").trim());

  return {
    externalId: String(externalId),
    number: text(offer["apartment-number"]),
    rooms: studio ? 0 : rooms,
    floor: num(offer.floor),
    area: num(offer.area),
    livingArea: num(offer["living-space"]),
    kitchenArea: num(offer["kitchen-space"]),
    terraceArea: null,
    price: num(offer.price),
    pricePerMeter: null,
    status: "available",
    subject: subjectFromAddress(address),
    locality: localityFromAddress(address),
    propertyTypeLabel: /true|1/i.test(String(offer.apartments ?? "")) ? "Апартаменты" : "Квартира",
    windowView: null,
    description: text(offer.description),
    complexName: (text(offer.project) ?? "").replace(/^ЖК\s+/i, "").trim() || null,
    // «1.1 Л2» → «Литер 1.1 Л2»: корпус в шахматке и в карточке
    buildingName: liter ? (/литер|корпус|дом/i.test(liter) ? liter : `Литер ${liter}`) : null,
    buildingSection: null,
    floorsTotal: num(offer["floors-total"]),
    completionQuarter: null,
    builtYear: null,
    buildingState: STATE[text(building.state) ?? ""] ?? text(building.state),
    finishing: text(building.decoration),
    layoutType: null,
    features: null,
    custom: {},
    images,
    // Фото дома в Domix нет — только планировки (tag="plan")
    buildingImage: null,
    latitude: num(offer.location?.latitude),
    longitude: num(offer.location?.longitude),
    address,
  };
}

export function parseDomixXml(xml) {
  const doc = parser.parse(xml);
  const root = doc["realty-feed"] ?? doc;
  return asArray(root?.offer).map(normalizeDomixOffer).filter(Boolean);
}
