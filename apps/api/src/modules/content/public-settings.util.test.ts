import { describe, expect, it } from 'vitest';
import { DEFAULT_INTEGRATION_SITE_SETTINGS } from './content-defaults';
import { dropSecretSettings, isSecretSetting } from './public-settings.util';

describe('публичные настройки без секретов', () => {
  it('все SECRET-поля интеграций и известные токены считаются секретами', () => {
    for (const row of DEFAULT_INTEGRATION_SITE_SETTINGS.filter((r) => String(r.fieldType) === 'SECRET')) {
      expect(isSecretSetting(row), row.key).toBe(true);
    }
    for (const key of [
      'telegram_bot_token',
      'max_bot_token',
      'news_crosspost_tg_bot_token',
      'topnlab_appkey',
      'lead_webhook_url',
      'tg_news_mtproto_session',
      'telegram_bot_internal_secret',
    ]) {
      expect(isSecretSetting({ key, fieldType: 'TEXT' }), key).toBe(true);
    }
  });

  it('обычные поля сайта остаются', () => {
    for (const key of ['phone_main', 'email', 'site_title', 'yandex_metrika_id', 'telegram_url', 'max_url', 'inn']) {
      expect(isSecretSetting({ key, fieldType: 'TEXT' }), key).toBe(false);
    }
  });

  it('секрет, положенный не в ту группу, отсекается; пустые группы убираются', () => {
    const out = dropSecretSettings({
      contacts: [{ key: 'phone_main', fieldType: 'PHONE' }],
      seo: [{ key: 'some_bot_token', fieldType: 'TEXT' }],
      misc: [{ key: 'anything', fieldType: 'SECRET' }],
    });
    expect(out).toEqual({ contacts: [{ key: 'phone_main', fieldType: 'PHONE' }] });
  });
});
