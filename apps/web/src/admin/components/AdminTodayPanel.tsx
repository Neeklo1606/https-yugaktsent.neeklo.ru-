import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';
import { feedsSummary, type TodayFeed } from '@/admin/lib/admin-today';

type Today = {
  requests: { newCount: number; todayCount: number };
  feeds: TodayFeed[];
  hints: Array<{ id: string; text: string; to: string; action: string }>;
};

/** Главная админки: список дел на сегодня и состояние фидов. */
export default function AdminTodayPanel({ className }: { className?: string }) {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['admin', 'today'],
    queryFn: () => apiGet<Today>('/admin/today'),
    staleTime: 30_000,
    refetchInterval: 120_000,
  });

  return (
    <section className={cn('rounded-2xl border bg-background p-5', className)} aria-labelledby="admin-today-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="admin-today-title" className="text-lg font-semibold">Что сделать сегодня</h2>
        {data ? <p className="text-sm text-muted-foreground">Заявок сегодня: {data.requests.todayCount}</p> : null}
      </div>

      {isLoading ? (
        <div className="mt-4 h-32 animate-pulse rounded-xl bg-muted/50" />
      ) : isError || !data ? (
        <p className="mt-4 text-sm">
          Не удалось загрузить список дел.{' '}
          <button type="button" className="font-medium text-primary underline" onClick={() => void refetch()}>
            Повторить
          </button>
        </p>
      ) : (
        <>
          {data.hints.length ? (
            <ul className="mt-3 divide-y">
              {data.hints.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
                  <span className="min-w-0 flex-1 basis-60 text-sm">{h.text}</span>
                  <Link to={h.to} className="inline-flex min-h-10 items-center gap-1 text-sm font-medium text-primary hover:underline">
                    {h.action} <ArrowRight className="h-4 w-4" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 flex items-center gap-2 text-sm">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden /> Всё разобрано: новых заявок и ошибок нет.
            </p>
          )}
          <FeedsLine feeds={data.feeds} />
        </>
      )}
    </section>
  );
}

function FeedsLine({ feeds }: { feeds: TodayFeed[] }) {
  const s = feedsSummary(feeds);
  if (!s.enabled) return null;
  return (
    <div className="mt-3 border-t pt-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          Фиды застройщиков: работают {s.ok} из {s.enabled}
          {s.pending ? `, обновляются ${s.pending}` : ''}
        </p>
        <Link to="/admin/data-sources" className="inline-flex min-h-10 items-center font-medium text-primary hover:underline">
          Все фиды
        </Link>
      </div>
      {s.problems.length ? (
        <ul className="mt-1 space-y-1 text-muted-foreground">
          {s.problems.map((p) => (
            <li key={p.id}>
              <span className="font-medium text-foreground">{p.name}</span>: {p.text}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
