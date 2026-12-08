/**
 * Проверки формы ЖК в админке: координаты для карты и адрес обложки.
 */

export type CoordsResult =
  | { kind: 'empty' }
  | { kind: 'ok'; lat: number; lng: number }
  | { kind: 'error'; message: string };

const num = (s: string) => Number(s.trim().replace(',', '.'));

/**
 * «44.8956, 37.3163» из Яндекс.Карт вставляют целиком в одно поле — делим на два.
 * Возвращает null, если в строке не пара чисел.
 */
export function splitCoordinatePair(raw: string): { lat: string; lng: string } | null {
  const m = raw.trim().match(/^(-?\d{1,3}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)$/);
  if (!m) return null;
  // «44,89 37,31» — запятая как десятичный знак; «44.89, 37.31» — запятая-разделитель
  return { lat: m[1].replace(',', '.'), lng: m[2].replace(',', '.') };
}

/** Широта и долгота точки ЖК. Пустые оба поля — точку не меняем. */
export function parseCoordinates(latRaw: string, lngRaw: string): CoordsResult {
  const latS = latRaw.trim();
  const lngS = lngRaw.trim();
  if (!latS && !lngS) return { kind: 'empty' };
  if (!latS || !lngS) return { kind: 'error', message: 'Заполните и широту, и долготу — иначе ЖК не появится на карте.' };
  const lat = num(latS);
  const lng = num(lngS);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { kind: 'error', message: 'Координаты — это числа, например 44.8956 и 37.3163.' };
  }
  // Россия: широта примерно 41–82, долгота 19–180
  const latOk = lat >= 41 && lat <= 82;
  const lngOk = lng >= 19 && lng <= 180;
  if (!latOk && lng >= 41 && lng <= 82 && lat >= 19 && lat <= 180) {
    return { kind: 'error', message: 'Похоже, широта и долгота перепутаны местами: для Анапы широта ≈ 44.9, долгота ≈ 37.3.' };
  }
  if (!latOk || !lngOk) {
    return { kind: 'error', message: 'Точка получается вне России. Проверьте координаты: для Анапы широта ≈ 44.9, долгота ≈ 37.3.' };
  }
  return { kind: 'ok', lat, lng };
}

/**
 * Обложку API принимает только полной ссылкой (https://…): фото из галереи,
 * загруженное в админке, хранится как /uploads/… — дописываем адрес сайта.
 */
export function absoluteMediaUrl(url: string, origin: string): string {
  const u = url.trim();
  if (!u.startsWith('/') || u.startsWith('//')) return u;
  return `${origin.replace(/\/+$/, '')}${u}`;
}

/** Ссылка «посмотреть точку» на Яндекс.Картах */
export function yandexMapsPointUrl(lat: number, lng: number): string {
  return `https://yandex.ru/maps/?pt=${lng},${lat}&z=16&l=map`;
}

/** Ссылка «найти адрес» на Яндекс.Картах */
export function yandexMapsSearchUrl(address: string): string {
  return `https://yandex.ru/maps/?text=${encodeURIComponent(address.trim())}`;
}
