/** Справочник страницы «CRM и уведомления»: какие поля просить и что объяснить. Чистые функции — под тестами. */
export type CrmChannel = 'topnlab' | 'amocrm' | 'bitrix24' | 'webhook';

export type CrmField = {
  key: string;
  label: string;
  placeholder?: string;
  hint?: string;
  secret?: boolean;
  optional?: boolean;
};

export type CrmOption = {
  id: CrmChannel;
  title: string;
  hint: string;
  howTo: string[];
  docsUrl?: string;
  fields: CrmField[];
};

export const CRM_OPTIONS: readonly CrmOption[] = [
  {
    id: 'topnlab',
    title: 'TopnLab',
    hint: 'CRM для агентств недвижимости. Нужен ключ доступа к API.',
    howTo: [
      'В TopnLab откройте «Настройки системы → Общие настройки»: там показан ключ для доступа к API. Если раздела нет, нужны права администратора.',
      'В «Настройки системы → API» лежит документация. Сверьте в ней метод importClient и адрес ниже, а если ключ не подойдёт, запросите appkey в поддержке TopnLab.',
      'Номер рекламного источника возьмите в «Настройки системы → Рекламные источники», если он заведён для сайта.',
    ],
    fields: [
      { key: 'topnlab_appkey', label: 'Ключ appkey', secret: true },
      { key: 'topnlab_api_url', label: 'Адрес метода importClient', placeholder: 'https://agencies-p.topnlab.ru/call/main/importClient/' },
      { key: 'topnlab_to_number', label: 'Номер рекламного источника', optional: true, placeholder: '78000000000' },
    ],
  },
  {
    id: 'amocrm',
    title: 'amoCRM',
    hint: 'Создаётся сделка с контактом и примечанием. Нужен долгосрочный токен.',
    howTo: [
      'В amoCRM откройте «Настройки → Интеграции → Создать интеграцию → Внешняя интеграция».',
      'Дайте доступ к данным аккаунта и сохраните.',
      'На вкладке «Ключи и доступы» выпустите долгосрочный токен и вставьте его ниже.',
    ],
    docsUrl: 'https://www.amocrm.ru/developers/content/oauth/step-by-step',
    fields: [
      { key: 'amocrm_domain', label: 'Адрес аккаунта', placeholder: 'company.amocrm.ru' },
      { key: 'amocrm_token', label: 'Долгосрочный токен', secret: true },
      { key: 'amocrm_pipeline_id', label: 'Номер воронки', optional: true, placeholder: '1234567', hint: 'Пусто — заявки попадут в основную воронку.' },
    ],
  },
  {
    id: 'bitrix24',
    title: 'Битрикс24',
    hint: 'Создаётся лид. Нужен адрес входящего вебхука с правами CRM.',
    howTo: [
      'В Битрикс24 откройте «Разработчикам → Другое → Входящий вебхук».',
      'В правах отметьте «CRM» и сохраните.',
      'Скопируйте адрес вебхука целиком и вставьте ниже.',
    ],
    docsUrl: 'https://apidocs.bitrix24.ru/local-integrations/local-webhooks.html',
    fields: [
      {
        key: 'bitrix24_webhook_url',
        label: 'Адрес входящего вебхука',
        secret: true,
        placeholder: 'https://портал.bitrix24.ru/rest/1/код/',
      },
    ],
  },
  {
    id: 'webhook',
    title: 'Другая CRM',
    hint: 'Любая система, которая принимает вебхук: напрямую или через Albato, Make.',
    howTo: [
      'Создайте в CRM или сервисе-посреднике адрес, который принимает POST-запрос с JSON.',
      'Вставьте адрес ниже. Подходит только внешний адрес https://.',
    ],
    fields: [{ key: 'lead_webhook_url', label: 'Адрес вебхука', secret: true, placeholder: 'https://…' }],
  },
];

export function crmKeysOf(id: CrmChannel): string[] {
  return CRM_OPTIONS.find((o) => o.id === id)?.fields.map((f) => f.key) ?? [];
}

/** Все обязательные поля выбранной CRM заполнены. */
export function isCrmFilled(id: CrmChannel, values: Record<string, string | undefined>): boolean {
  const option = CRM_OPTIONS.find((o) => o.id === id);
  if (!option) return false;
  return option.fields.filter((f) => !f.optional).every((f) => Boolean(values[f.key]?.trim()));
}

const CHANNEL_LABEL: Record<string, string> = {
  topnlab: 'TopnLab',
  amocrm: 'amoCRM',
  bitrix24: 'Битрикс24',
  webhook: 'Вебхук CRM',
  telegram: 'Telegram',
  max: 'MAX',
};

export function deliveryChannelLabel(channel: string): string {
  return CHANNEL_LABEL[channel] ?? channel;
}

/** «19 дек., 14:05» по Москве; неверная дата — прочерк. */
export function formatDeliveryTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
}
