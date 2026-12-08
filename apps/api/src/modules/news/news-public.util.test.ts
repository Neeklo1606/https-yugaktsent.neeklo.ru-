import { describe, expect, it } from 'vitest';
import { PUBLIC_NEWS_FIELDS, toPublicNews } from './news-public.util';

const row = {
  id: 7,
  slug: 'start-prodazh',
  regionId: 3,
  title: 'Старт продаж',
  body: '<p>Текст</p>',
  imageUrl: '/uploads/media/a.jpg',
  source: 'Застройщик',
  sourceUrl: 'https://example.ru/post',
  isPublished: true,
  publishedAt: new Date('2026-12-01'),
  createdAt: new Date('2026-11-30'),
  updatedAt: new Date('2026-12-01'),
  tags: ['анапа'],
  seoTitle: 'SEO',
  seoDescription: 'Описание',
  mediaFiles: [{ id: 1, url: '/uploads/media/a.jpg', entityId: 7 }],
  originalText: 'исходник',
  rewrittenText: 'рерайт',
  aiProvider: 'openai',
  aiModel: 'gpt',
  rewriteTokens: 1200,
  rewriteCostUsd: '0.01',
  rewriteDurationMs: 900,
  errorMessage: 'ошибка',
  telegramPostId: 55,
  telegramChannelId: 2,
  workflowStatus: 'PUBLISHED',
  deletedAt: null,
};

describe('toPublicNews', () => {
  it('оставляет только поля для посетителя', () => {
    const out = toPublicNews(row);
    expect(Object.keys(out).sort()).toEqual([...PUBLIC_NEWS_FIELDS].sort());
    expect(out.title).toBe('Старт продаж');
    expect(out.mediaFiles).toEqual([{ id: 1, url: '/uploads/media/a.jpg' }]);
  });

  it('служебные поля конвейера не уходят наружу', () => {
    const out = toPublicNews(row) as Record<string, unknown>;
    for (const k of [
      'originalText',
      'rewrittenText',
      'aiProvider',
      'aiModel',
      'rewriteTokens',
      'rewriteCostUsd',
      'rewriteDurationMs',
      'errorMessage',
      'telegramPostId',
      'telegramChannelId',
      'workflowStatus',
      'deletedAt',
      'isPublished',
    ]) {
      expect(out).not.toHaveProperty(k);
    }
  });

  it('не добавляет отсутствующие поля', () => {
    expect(toPublicNews({ id: 1, title: 'x', secret: 1 })).toEqual({ id: 1, title: 'x' });
  });
});
