type FeedLike = { id: number; isEnabled: boolean; lastSyncStatus?: string | null };
type OverviewLike = { feedLinkId: number; block: unknown | null; listings: { active: number; reserved: number } };

/** Квартиры, которые видит посетитель: свободные и забронированные (как счётчики сайта) */
export function onSiteFlats(l: { active: number; reserved: number } | undefined): number {
  return (l?.active ?? 0) + (l?.reserved ?? 0);
}

/** Сводка над таблицей фидов. Выключенный фид без ЖК — не «ждёт синхронизации», а отключён намеренно */
export function feedTotals(feeds: FeedLike[], overview: OverviewLike[]) {
  const enabled = new Set(feeds.filter((f) => f.isEnabled).map((f) => f.id));
  const noBlock = overview.filter((o) => !o.block);
  return {
    feeds: feeds.length,
    enabled: enabled.size,
    off: feeds.length - enabled.size,
    errors: feeds.filter((f) => f.lastSyncStatus === 'error').length,
    flats: overview.reduce((s, o) => s + onSiteFlats(o.listings), 0),
    reserved: overview.reduce((s, o) => s + o.listings.reserved, 0),
    noBlock: noBlock.length,
    noBlockOff: noBlock.filter((o) => !enabled.has(o.feedLinkId)).length,
  };
}

export function noBlockHint(t: { noBlock: number; noBlockOff: number }): string {
  if (!t.noBlock) return 'все связаны';
  if (t.noBlockOff === t.noBlock) return 'фиды выключены';
  return t.noBlockOff ? `из них выключены: ${t.noBlockOff}` : 'ещё не синхронизированы';
}
