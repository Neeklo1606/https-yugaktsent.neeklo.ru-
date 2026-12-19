/**
 * Куда уходят данные заявок — для политики ПД (152-ФЗ ст. 18.1): политика перечисляет обработчиков,
 * только когда канал реально включён в «Ключах и подключениях». Сами значения (токены, адреса) наружу
 * не отдаются — только флаги «1».
 */
export const LEAD_PROCESSORS_PUBLIC_GROUP = 'lead_processors';

export const LEAD_CHANNEL_SETTING_KEYS = [
  'lead_webhook_url',
  'telegram_bot_token',
  'telegram_notify_include_pd',
  'max_bot_token',
  'max_notify_chat_id',
  'max_notify_include_pd',
  'topnlab_appkey',
  'topnlab_api_url',
  'topnlab_action',
  'topnlab_to_number',
  'bitrix24_webhook_url',
  'amocrm_domain',
  'amocrm_token',
  'amocrm_pipeline_id',
] as const;

export type LeadChannelSettings = Partial<Record<(typeof LEAD_CHANNEL_SETTING_KEYS)[number], string>>;

export const isOn = (v?: string | null) => ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());
export const filled = (v?: string | null) => Boolean(v && v.trim());

/** Список chat_id MAX через запятую/пробел; только целые числа (в т. ч. отрицательные для групп). */
export function parseMaxChatIds(raw?: string | null): string[] {
  return String(raw ?? '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter((s) => /^-?\d{1,20}$/.test(s));
}

export function maxEnabled(s: LeadChannelSettings): boolean {
  return filled(s.max_bot_token) && parseMaxChatIds(s.max_notify_chat_id).length > 0;
}

export function topnlabEnabled(s: LeadChannelSettings): boolean {
  return filled(s.topnlab_appkey) && filled(s.topnlab_api_url);
}

export function bitrix24Enabled(s: LeadChannelSettings): boolean {
  return filled(s.bitrix24_webhook_url);
}

export function amocrmEnabled(s: LeadChannelSettings): boolean {
  return filled(s.amocrm_domain) && filled(s.amocrm_token);
}

/**
 * Флаги для публичной политики. telegramActive — бот настроен и есть активные получатели.
 * Мессенджеры попадают в политику, только если им уходят имя и телефон (иначе там лишь номер заявки).
 */
export function leadProcessorFlags(s: LeadChannelSettings, telegramActive: boolean): Record<string, '1'> {
  const out: Record<string, '1'> = {};
  if (filled(s.lead_webhook_url)) out.lead_processor_webhook = '1';
  if (topnlabEnabled(s)) out.lead_processor_topnlab = '1';
  if (bitrix24Enabled(s)) out.lead_processor_bitrix24 = '1';
  if (amocrmEnabled(s)) out.lead_processor_amocrm = '1';
  if (maxEnabled(s) && isOn(s.max_notify_include_pd)) out.lead_processor_max = '1';
  if (telegramActive && isOn(s.telegram_notify_include_pd)) out.lead_processor_telegram = '1';
  // Клиентский бот принимает имя и телефон в самом Telegram — это видно по токену, без получателей
  if (filled(s.telegram_bot_token)) out.lead_processor_telegram_bot = '1';
  return out;
}
