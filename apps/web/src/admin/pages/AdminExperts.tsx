import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, ExternalLink, Loader2, Plus, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import ExpertAvatar from '@/shared/experts/ExpertAvatar';
import { useAdminExperts, useSaveExperts } from '@/shared/experts/useExpert';
import { expertPath, newExpertProfile } from '@/shared/experts/expert-profile';
import { adminErrorText } from '@/admin/lib/admin-error';

/** Контент → Команда и эксперты: список карточек с переходом в редактор */
export default function AdminExperts() {
  const { experts, saved, isPending, isError, error, refetch } = useAdminExperts();
  const saveMutation = useSaveExperts();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');

  const addExpert = () => {
    const name = newName.trim();
    if (!experts || name.length < 2) return;
    const profile = newExpertProfile(name, experts.map((e) => e.slug));
    saveMutation.mutate([...experts, profile], {
      onSuccess: () => {
        toast.success('Сотрудник добавлен', { description: 'Заполните должность, фото и телефон, затем включите «Страница опубликована».' });
        navigate(`/admin/experts/${profile.slug}`);
      },
      onError: (e) => toast.error('Не удалось добавить сотрудника', { description: adminErrorText(e) }),
    });
  };

  return (
    <div className="max-w-4xl p-4 sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <UserRound className="h-6 w-6 text-primary" />
            Команда и эксперты
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Сотрудники агентства: фото, должность, телефон, каналы, видео и QR для визиток. Опубликованные сотрудники
            с отметкой «В „Команде“» показываются на странице «О компании».
          </p>
        </div>
        {!adding ? (
          <button
            type="button"
            disabled={!experts}
            onClick={() => setAdding(true)}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            Добавить сотрудника
          </button>
        ) : null}
      </div>

      {adding ? (
        <form
          className="surface-card mb-5 grid gap-3 p-4 sm:grid-cols-[1fr_auto_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            addExpert();
          }}
        >
          <label className="grid gap-1.5 text-[13px] font-medium" htmlFor="new-expert-name">
            Имя и фамилия нового сотрудника
            <input
              id="new-expert-name"
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Например: Анна Петрова"
              className="h-10 rounded-lg border border-input bg-card px-3 text-sm font-normal"
            />
          </label>
          <button
            type="submit"
            disabled={newName.trim().length < 2 || saveMutation.isPending}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {saveMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Создать и заполнить
          </button>
          <button type="button" onClick={() => setAdding(false)} className="h-10 rounded-lg border px-4 text-sm">
            Отмена
          </button>
          <p className="text-[12px] text-muted-foreground sm:col-span-3">
            Сотрудник создаётся черновиком — на сайте его не видно, пока вы не заполните карточку и не включите «Страница опубликована».
          </p>
        </form>
      ) : null}

      {isPending ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Загружаем…
        </p>
      ) : null}
      {isError ? (
        <div className="mb-5 rounded-card border border-destructive/25 bg-destructive/5 p-4 text-sm" role="alert">
          <p className="font-semibold text-destructive">Не удалось загрузить экспертов с сервера</p>
          <p className="mt-1 text-muted-foreground">{error instanceof Error ? error.message : 'Ошибка сети'}</p>
          <button type="button" onClick={() => void refetch()} className="mt-2 text-primary underline">
            Повторить
          </button>
        </div>
      ) : null}

      <ul className="grid gap-3">
        {(experts ?? []).map((e) => (
          <li key={e.slug} className="surface-card flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
            <ExpertAvatar name={e.fullName} photoUrl={e.photoUrl} className="h-14 w-14" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{e.fullName}</p>
              <p className="truncate text-sm text-muted-foreground">{e.role}</p>
              <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                <span className={e.published ? 'rounded-full bg-success/10 px-2 py-0.5 text-success' : 'rounded-full bg-muted px-2 py-0.5 text-muted-foreground'}>
                  {e.published ? 'Опубликована' : 'Черновик'}
                </span>
                {e.showOnTeamPage ? (
                  <span className="rounded-full bg-surface-soft px-2 py-0.5">
                    {e.published ? 'В «Команде» на «О компании»' : 'Попадёт в «Команду» после публикации'}
                  </span>
                ) : null}
                {!saved ? <span className="rounded-full bg-surface-soft px-2 py-0.5 text-muted-foreground">Исходные данные</span> : null}
                <span className="rounded-full bg-surface-soft px-2 py-0.5 font-mono">{expertPath(e.slug)}</span>
              </div>
            </div>
            <div className="flex gap-2">
              <a
                href={expertPath(e.slug)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-soft"
              >
                <ExternalLink className="h-4 w-4" />
                Открыть
              </a>
              <Link
                to={`/admin/experts/${e.slug}`}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover"
              >
                Редактировать
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </li>
        ))}
      </ul>

      <p className="mt-4 text-xs text-muted-foreground">
        Правки сохраняются на сервере и сразу видны всем посетителям. Адрес страницы сотрудника создаётся из имени и потом
        не меняется — на него ведут QR-коды визиток. Первый опубликованный сотрудник из «Команды» показывается и в блоке
        «О компании» на главной.
      </p>
    </div>
  );
}
