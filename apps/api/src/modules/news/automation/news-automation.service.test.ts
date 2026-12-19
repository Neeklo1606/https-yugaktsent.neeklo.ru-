import { describe, expect, it, vi } from 'vitest';
import { NewsAutomationService } from './news-automation.service';
import { DEFAULT_NEWS_AUTOMATION_CONFIG, NEWS_AUTOMATION_CONFIG_KEY } from './news-automation.config';

const now = new Date();
const rss = `<rss><channel>
<item><title>В Анапе сдали жилой комплекс на 600 квартир</title><link>https://src.ru/anapa</link><enclosure url="https://src.ru/a.jpg" type="image/jpeg"/><pubDate>${now.toUTCString()}</pubDate><description>${'Застройщик ввёл дом в эксплуатацию в Анапе. '.repeat(20)}</description></item>
<item><title>В Москве открыли каток</title><link>https://src.ru/katok</link><pubDate>${now.toUTCString()}</pubDate><description>Зима</description></item>
<item><title>Уже есть на сайте: ипотека в Краснодаре</title><link>https://src.ru/old</link><pubDate>${now.toUTCString()}</pubDate><description>ипотека Краснодар</description></item>
</channel></rss>`;

const article = JSON.stringify({
  relevant: true,
  title: 'В Анапе ввели в эксплуатацию дом на 600 квартир',
  lead: 'В Анапе завершили строительство жилого комплекса на 600 квартир.',
  paragraphs: ['Застройщик получил разрешение на ввод дома в эксплуатацию. '.repeat(6)],
  advice: 'Покупателям стоит сравнить цены готового жилья и новостроек.',
  tags: ['новостройки', 'анапа'],
});

function make(mode: 'moderation' | 'auto', aiText = article) {
  const settings = new Map<string, string>([
    [NEWS_AUTOMATION_CONFIG_KEY, JSON.stringify({ ...DEFAULT_NEWS_AUTOMATION_CONFIG, enabled: true, mode, sources: [{ url: 'https://src.ru/rss', name: 'Источник', enabled: true }] })],
  ]);
  const created: Array<Record<string, unknown>> = [];
  const prisma = {
    siteSetting: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => (settings.has(where.key) ? { value: settings.get(where.key) } : null)),
      upsert: vi.fn(async ({ where, create, update }: { where: { key: string }; create: { value: string }; update: { value?: string } }) => {
        if (!settings.has(where.key)) settings.set(where.key, create.value);
        else if (update.value !== undefined) settings.set(where.key, update.value);
        return {};
      }),
      updateMany: vi.fn(async ({ where, data }: { where: { key: string; value: string }; data: { value: string } }) => {
        if ((settings.get(where.key) ?? '') !== where.value) return { count: 0 };
        settings.set(where.key, data.value);
        return { count: 1 };
      }),
    },
    news: {
      findMany: vi.fn(async () => [{ sourceUrl: 'https://src.ru/old' }]),
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { id: created.length, slug: data.slug, title: data.title, isPublished: data.isPublished };
      }),
    },
    newsRewriteLog: { create: vi.fn(async () => ({})) },
    newsPublishLog: { create: vi.fn(async () => ({})) },
  };
  const aiSettings = {
    getActiveProviderRuntime: vi.fn(async () => ({ provider: 'OPENROUTER', apiKey: 'k', model: 'm', temperature: 0.4, maxTokens: 2000, timeoutMs: 1000, retryCount: 0, systemPrompt: '' })),
    recordUsage: vi.fn(async () => undefined),
  };
  const ai = { complete: vi.fn(async () => ({ text: aiText, provider: 'OPENROUTER', model: 'm', totalTokens: 100, costUsd: 0.001, durationMs: 5 })) };
  const crosspost = { dispatchAuto: vi.fn(), registerTextAdapter: vi.fn() };
  const config = { get: vi.fn(() => 'true') };
  const svc = new NewsAutomationService(prisma as never, config as never, aiSettings as never, ai as never, crosspost as never);
  svc.fetchImpl = vi.fn(async () => new Response(rss, { status: 200, headers: { 'content-type': 'application/rss+xml' } }));
  return { svc, prisma, ai, crosspost, created, settings };
}

describe('NewsAutomationService.run', () => {
  it('режим «на проверку»: берёт только подходящую новую новость и сохраняет черновиком', async () => {
    const { svc, created, crosspost, ai } = make('moderation');
    const r = await svc.run('manual');
    expect(r).toMatchObject({ created: 1, published: 0, matched: 1 });
    expect(ai.complete).toHaveBeenCalledTimes(1);
    expect(created[0]).toMatchObject({ isPublished: false, workflowStatus: 'REWRITTEN', sourceUrl: 'https://src.ru/anapa', source: 'Источник', imageUrl: 'https://src.ru/a.jpg' });
    expect(String(created[0].body)).toContain('Источник: <a href="https://src.ru/anapa"');
    expect(created[0].tags).toEqual(['новостройки', 'анапа']);
    expect(crosspost.dispatchAuto).not.toHaveBeenCalled();
  });

  it('режим «сразу публиковать»: публикует и отправляет в каналы', async () => {
    const { svc, created, crosspost } = make('auto');
    const r = await svc.run('manual');
    expect(r.published).toBe(1);
    expect(created[0]).toMatchObject({ isPublished: true, workflowStatus: 'PUBLISHED', imageUrl: null });
    expect(crosspost.dispatchAuto).toHaveBeenCalledWith(1);
  });

  it('нейросеть сочла новость не по теме — не сохраняем и запоминаем, чтобы не платить повторно', async () => {
    const { svc, created, settings } = make('auto', JSON.stringify({ relevant: false, title: 'x' }));
    const r = await svc.run('manual');
    expect(r.created).toBe(0);
    expect(created).toHaveLength(0);
    expect(JSON.parse(settings.get('news_automation_state')!).rejected).toContain('https://src.ru/anapa');
    const again = await svc.collectCandidates(await svc.getConfig());
    expect(again.candidates).toHaveLength(0);
  });

  it('второй одновременный запуск не начинается', async () => {
    const { svc } = make('moderation');
    const first = svc.run('manual');
    await expect(svc.run('manual')).rejects.toThrow(/уже работает/);
    await first;
  });

  it('ошибка нейросети не роняет запуск и попадает в отчёт', async () => {
    const m = make('auto');
    m.ai.complete.mockRejectedValueOnce(new Error('OpenRouter: ключ не подходит'));
    const r = await m.svc.run('manual');
    expect(r.created).toBe(0);
    expect(r.errors.join(' ')).toMatch(/ключ не подходит/);
  });
});
