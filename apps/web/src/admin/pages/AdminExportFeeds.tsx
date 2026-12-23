import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Copy, ExternalLink } from 'lucide-react';
import { apiGet, apiPut } from '@/lib/api';
import { toast } from '@/components/ui/sonner';
import { useAuth } from '@/shared/hooks/useAuth';
import { adminErrorText } from '@/admin/lib/admin-error';
import { copyToClipboard } from '@/admin/lib/news-crosspost';

type FeedName = 'yandex' | 'avito' | 'cian';
type Summary = {
  scope: 'manual' | 'all';
  siteUrl: string;
  feeds: Array<{
    name: FeedName;
    included: number;
    skipped: number;
    reasons: Array<{ reason: string; count: number }>;
    examples: Array<{ id: number; reason: string }>;
  }>;
};

const PLATFORMS: Record<FeedName, { title: string; file: string; where: string }> = {
  yandex: {
    title: 'Яндекс Недвижимость',
    file: 'yandex-realty.xml',
    where: 'Кабинет Яндекс Недвижимости → «Фиды» → «Добавить фид».',
  },
  avito: {
    title: 'Авито',
    file: 'avito.xml',
    where: 'Авито для профессионалов → «Автозагрузка» → ссылка на файл. Автозагрузка входит в платный тариф.',
  },
  cian: {
    title: 'ЦИАН',
    file: 'cian.xml',
    where: 'Кабинет ЦИАН → «Автозагрузка» → «Импорт объявлений» → ссылка на файл.',
  },
};

/** «Выгрузка на площадки»: ссылки на XML-фиды, сколько объектов уйдёт и чего не хватает остальным. */
export default function AdminExportFeeds() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [copied, setCopied] = useState<FeedName | null>(null);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['admin', 'export-feeds', 'summary'],
    queryFn: () => apiGet<Summary>('/admin/export-feeds/summary'),
    staleTime: 60_000,
  });
  const scope = useMutation({
    mutationFn: (value: Summary['scope']) => apiPut('/admin/content/settings', [{ key: 'export_feeds_scope', value }]),
    onSuccess: async () => {
      toast.success('Сохранено. Площадки увидят изменения при следующей загрузке файла.');
      await qc.invalidateQueries({ queryKey: ['admin', 'export-feeds'] });
    },
    onError: (e) => toast.error('Не удалось сохранить', { description: adminErrorText(e) }),
  });

  const copy = async (name: FeedName, url: string) => {
    if (await copyToClipboard(url)) setCopied(name);
    else toast.error('Не удалось скопировать. Выделите ссылку вручную.');
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 pb-24 sm:p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">Выгрузка на площадки</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Добавьте ссылку в кабинет площадки один раз. Дальше она сама забирает новые объекты, цены и фото с сайта.
        </p>
      </header>

      {isLoading ? (
        <div className="h-72 animate-pulse rounded-2xl bg-muted/50" />
      ) : isError || !data ? (
        <p className="rounded-2xl border p-5 text-sm">
          Не удалось загрузить выгрузки.{' '}
          <button type="button" className="font-medium text-primary underline" onClick={() => void refetch()}>
            Повторить
          </button>
        </p>
      ) : (
        <>
          <fieldset className="rounded-2xl border bg-card p-5" disabled={!isAdmin || scope.isPending}>
            <legend className="px-1 text-[16px] font-semibold">Какие объекты выгружать</legend>
            <div className="space-y-2 text-sm">
              {(
                [
                  ['manual', 'Только объекты агентства', 'Квартиры, дома, участки и коммерция, которые вы добавили сами. Квартиры в ЖК, подключённых по фиду, сюда не входят.'],
                  ['all', 'Объекты агентства и квартиры застройщиков', 'Сначала получите согласие застройщиков: они часто размещают эти квартиры сами.'],
                ] as const
              ).map(([value, title, hint]) => (
                <label key={value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg p-2 hover:bg-muted/40">
                  <input
                    type="radio"
                    name="export-scope"
                    className="mt-1"
                    checked={data.scope === value}
                    onChange={() => scope.mutate(value)}
                  />
                  <span>
                    <span className="font-medium">{title}</span>
                    <span className="block text-muted-foreground">{hint}</span>
                  </span>
                </label>
              ))}
            </div>
            {!isAdmin ? <p className="mt-2 text-xs text-muted-foreground">Менять может только администратор.</p> : null}
          </fieldset>

          {data.feeds.map((f) => {
            const p = PLATFORMS[f.name];
            const url = `${data.siteUrl}/api/v1/export/${p.file}`;
            return (
              <section key={f.name} className="space-y-3 rounded-2xl border bg-card p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-[16px] font-semibold">{p.title}</h2>
                  <p className="text-sm tabular-nums">
                    Выгружается: <b>{f.included}</b>
                    {f.skipped ? <span className="text-muted-foreground">, пропущено: {f.skipped}</span> : null}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="min-w-0 flex-1 basis-60 truncate rounded-lg bg-muted px-3 py-2.5 text-[13px]">{url}</code>
                  <button
                    type="button"
                    onClick={() => void copy(f.name, url)}
                    className="inline-flex h-11 min-w-[136px] items-center justify-center gap-1.5 rounded-lg border px-3 text-sm font-medium hover:bg-muted"
                  >
                    <Copy className="h-4 w-4" aria-hidden /> {copied === f.name ? 'Скопировано' : 'Скопировать'}
                  </button>
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Открыть файл для ${p.title}`}
                    className="grid h-11 w-11 place-items-center rounded-lg border hover:bg-muted"
                  >
                    <ExternalLink className="h-4 w-4" aria-hidden />
                  </a>
                </div>
                <p className="text-[13px] text-muted-foreground">Куда вставить: {p.where}</p>
                {f.reasons.length ? (
                  <div className="text-[13px]">
                    <p className="font-medium">Почему пропущены</p>
                    <ul className="mt-1 space-y-0.5 text-muted-foreground">
                      {f.reasons.map((r) => (
                        <li key={r.reason}>
                          {r.reason}: {r.count}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-muted-foreground">
                      Например, объекты № {f.examples.map((e) => e.id).join(', ')}.{' '}
                      <Link to="/admin/listings" className="font-medium text-primary hover:underline">
                        Открыть объекты
                      </Link>
                    </p>
                  </div>
                ) : null}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
