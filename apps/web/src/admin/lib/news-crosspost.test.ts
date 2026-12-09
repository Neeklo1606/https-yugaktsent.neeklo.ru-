import { describe, expect, it } from 'vitest';
import { channelChip, crosspostResultText, dzenText } from './news-crosspost';

describe('кросспостинг в админке', () => {
  it('текст для Дзена: заголовок, текст без тегов, ссылка', () => {
    const t = dzenText({ title: 'Старт продаж', slug: 'start', body: '<p>Первый &amp; второй</p>\n<p>Ещё</p>' }, 'https://ugakcent.ru/');
    expect(t).toBe('Старт продаж\n\nПервый & второй\n\nЕщё\n\nПодробнее на сайте: https://ugakcent.ru/news/start');
  });

  it('метки статуса', () => {
    expect(channelChip('telegram', undefined).tone).toBe('none');
    expect(channelChip('telegram', { ok: true, at: '2026-12-09T10:00:00Z', error: null, sentAt: '2026-12-09T10:00:00Z' }).tone).toBe('ok');
    const err = channelChip('max', { ok: false, at: '2026-12-09T10:00:00Z', error: 'Канал не найден', sentAt: null });
    expect(err).toMatchObject({ text: 'MAX: ошибка', tone: 'error' });
    expect(err.title).toContain('Канал не найден');
  });

  it('итог отправки', () => {
    expect(crosspostResultText({ telegram: { status: 'ok' }, max: { status: 'skipped' } })).toEqual({ ok: true, text: 'Telegram: отправлено' });
    expect(crosspostResultText({ telegram: { status: 'failed', error: 'Неверный токен бота' } }).ok).toBe(false);
    expect(crosspostResultText({ telegram: { status: 'skipped' }, max: { status: 'skipped' } }).ok).toBe(false);
  });
});
