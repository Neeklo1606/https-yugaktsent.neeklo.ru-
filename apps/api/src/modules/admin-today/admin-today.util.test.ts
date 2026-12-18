import { describe, expect, it } from 'vitest';
import { feedHealth, humanFeedError } from './admin-today.util';

describe('humanFeedError', () => {
  it('переводит технические ошибки', () => {
    expect(humanFeedError('HTTP 404 Not Found')).toMatch(/новую ссылку/);
    expect(humanFeedError('TimeoutError: timed out')).toMatch(/долго не отвечает/);
    expect(humanFeedError('getaddrinfo ENOTFOUND feed.x')).toMatch(/не найден/);
    expect(humanFeedError(null)).toBeNull();
  });
});

describe('feedHealth', () => {
  const now = new Date('2026-12-18T12:00:00Z');
  const synced = new Date('2026-12-18T10:00:00Z');
  it('статусы', () => {
    expect(feedHealth({ isEnabled: false, lastSyncedAt: synced, lastSyncStatus: 'ok', updatedAt: synced }, now)).toBe('off');
    expect(feedHealth({ isEnabled: true, lastSyncedAt: null, lastSyncStatus: null, updatedAt: synced }, now)).toBe('pending');
    expect(feedHealth({ isEnabled: true, lastSyncedAt: synced, lastSyncStatus: 'error', updatedAt: synced }, now)).toBe('error');
    expect(feedHealth({ isEnabled: true, lastSyncedAt: synced, lastSyncStatus: 'ok', updatedAt: synced }, now)).toBe('ok');
    const old = new Date('2026-12-15T10:00:00Z');
    expect(feedHealth({ isEnabled: true, lastSyncedAt: old, lastSyncStatus: 'ok', updatedAt: old }, now)).toBe('stale');
  });
});
