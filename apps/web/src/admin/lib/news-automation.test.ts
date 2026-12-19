import { describe, expect, it } from 'vitest';
import { automationBlockers, lastRunText, textToKeywords, type AutomationOverview } from './news-automation';

const base = (over: Partial<AutomationOverview['ai']['engines'][number]> = {}): Parameters<typeof automationBlockers>[0] => ({
  config: { sources: [{ url: 'https://a.ru/rss', name: 'А', enabled: true }] } as AutomationOverview['config'],
  ai: {
    activeEngine: 'YANDEXGPT',
    engines: [{ engine: 'YANDEXGPT', label: 'YandexGPT', keySet: true, keyMasked: null, model: null, availableModels: [], folderId: 'b1g', ...over }],
  },
  schedulerEnabled: true,
});

describe('автоматизация новостей', () => {
  it('подсказывает, чего не хватает', () => {
    expect(automationBlockers(base())).toEqual([]);
    expect(automationBlockers(base({ keySet: false }))[0]).toContain('ключ YandexGPT');
    expect(automationBlockers(base({ folderId: null }))[0]).toContain('ID каталога');
    expect(automationBlockers({ ...base(), ai: { activeEngine: null, engines: [] } })[0]).toContain('Выберите нейросеть');
  });

  it('ключевые слова: запятые и переносы, без повторов', () => {
    expect(textToKeywords('ипотека, жильё\nипотека;  ')).toEqual(['ипотека', 'жильё']);
  });

  it('время последнего запуска — московское', () => {
    const t = lastRunText({ lastRunAt: '2026-12-19T06:05:00Z', lastResult: { ok: true, checked: 40, matched: 3, created: 2, published: 0, errors: [] } });
    expect(t).toContain('09:05');
    expect(t).toContain('написано: 2');
    expect(lastRunText({ lastRunAt: null, lastResult: null })).toBe('Ещё не запускалась.');
  });
});
