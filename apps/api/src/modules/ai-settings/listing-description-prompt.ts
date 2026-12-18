/**
 * Промпт «Написать описание с ИИ» для мастера объектов. Чистые функции — проверяются юнит-тестами.
 * В модель уходят только параметры объекта (без имени и телефона продавца).
 */
export type ListingDescriptionFacts = {
  kindLabel: string;
  city?: string;
  address?: string;
  complexName?: string;
  price?: string;
  params?: Array<{ label: string; value: string }>;
  notes?: string;
};

export const LISTING_DESCRIPTION_SYSTEM_PROMPT = [
  'Ты — копирайтер агентства недвижимости «Южный акцент» (Краснодарский край).',
  'Пиши описание объекта для карточки на сайте и площадок (Авито, ЦИАН, Яндекс Недвижимость).',
  'Правила: только факты из запроса, ничего не выдумывай (ни инфраструктуры, ни расстояний, ни скидок);',
  'русский язык, 3–5 коротких абзацев, 600–1200 знаков; без эмодзи, без капслока, без восклицательных знаков подряд;',
  'без телефонов, ссылок и слов «лучший», «уникальный»; в конце — одно предложение с призывом записаться на просмотр.',
  'Верни только текст описания.',
].join(' ');

const clean = (v: unknown, max = 200) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

export function buildListingDescriptionPrompt(f: ListingDescriptionFacts): string {
  const lines = [
    `Тип объекта: ${clean(f.kindLabel, 60) || 'объект недвижимости'}`,
    f.city ? `Город / район: ${clean(f.city)}` : null,
    f.address ? `Адрес: ${clean(f.address)}` : null,
    f.complexName ? `Жилой комплекс: ${clean(f.complexName)}` : null,
    f.price ? `Цена: ${clean(f.price, 40)} ₽` : null,
    ...(f.params ?? [])
      .slice(0, 30)
      .filter((p) => clean(p.value, 120))
      .map((p) => `${clean(p.label, 60)}: ${clean(p.value, 120)}`),
    f.notes ? `Дополнительно от агента: ${clean(f.notes, 600)}` : null,
  ].filter((l): l is string => Boolean(l));
  return `Напиши описание объекта по этим данным:\n${lines.join('\n')}`;
}

/** Убирает служебные хвосты модели: кавычки вокруг всего текста, заголовок «Описание:». */
export function tidyGeneratedDescription(raw: string): string {
  let t = String(raw ?? '').trim();
  t = t.replace(/^(описание( объекта)?\s*[:—-]\s*)/i, '');
  if (/^["«].*["»]$/s.test(t)) t = t.slice(1, -1).trim();
  return t.slice(0, 8000);
}
