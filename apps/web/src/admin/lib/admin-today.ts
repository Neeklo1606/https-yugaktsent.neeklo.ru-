export type TodayFeed = {
  id: number;
  name: string;
  blockName: string | null;
  isEnabled: boolean;
  total: number | null;
  health: 'ok' | 'pending' | 'error' | 'empty' | 'stale' | 'off';
  error: string | null;
};

const PROBLEM_TEXT = {
  error: 'не обновился.',
  empty: 'в файле нет объектов.',
  stale: 'не обновлялся больше двух суток.',
} as const;

/** Сводка по включённым фидам: сколько работает и что именно не так у остальных. */
export function feedsSummary(feeds: TodayFeed[]) {
  const on = feeds.filter((f) => f.health !== 'off');
  return {
    enabled: on.length,
    ok: on.filter((f) => f.health === 'ok').length,
    pending: on.filter((f) => f.health === 'pending').length,
    problems: on.flatMap((f) =>
      f.health === 'error' || f.health === 'empty' || f.health === 'stale'
        ? [{ id: f.id, name: f.blockName || f.name, text: f.error ?? PROBLEM_TEXT[f.health] }]
        : [],
    ),
  };
}
