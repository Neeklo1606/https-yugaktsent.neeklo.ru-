/**
 * Реквизиты организации для JSON-LD — одно имя на всех страницах (аудит 10.12, п. 14).
 * Копия значений в scripts/prerender-seo.mjs (объект org статических страниц) — менять вместе.
 */
export const ORG_NAME = 'Южный акцент';
/** Короткое и слитное написание — только alternateName в разметке, чтобы поиск связывал запрос «югакцент». На страницах не показывается. */
export const ORG_ALT_NAME = ['Юг Акцент', 'ЮгАкцент'];
/** ИНН ИП */
export const ORG_TAX_ID = '860322641351';
export const ORG_EMAIL = 'ug.akcent@gmail.com';
