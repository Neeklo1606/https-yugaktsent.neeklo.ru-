import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';
import { adminErrorText } from '@/admin/lib/admin-error';

type MaxChat = { chatId: string; kind: 'dialog' | 'chat' | 'channel' | 'unknown'; title: string; connected: boolean; code: string | null };

const KIND: Record<MaxChat['kind'], string> = { dialog: 'личный чат', chat: 'группа', channel: 'канал', unknown: 'бот не видит этот чат' };

const BTN =
  'inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background px-3 text-[13px] font-medium transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-60';

/**
 * Чаты, где есть бот MAX: администратор подключает их кнопкой, chat_id искать не нужно.
 * locked — в форме есть несохранённые изменения: подключение перечитывает настройки и стёрло бы их.
 */
export function MaxChats({ tokenSet, locked, onPickChannel }: { tokenSet: boolean; locked: boolean; onPickChannel: (chatId: string) => void }) {
  const qc = useQueryClient();
  const chats = useQuery({
    queryKey: ['admin', 'integrations', 'max-chats'],
    queryFn: () => apiGet<MaxChat[]>('/admin/integrations/max/chats'),
    enabled: tokenSet,
    refetchInterval: 10_000,
  });
  const toggle = useMutation({
    mutationFn: (c: MaxChat) =>
      apiPost(`/admin/integrations/max/chats/${encodeURIComponent(c.chatId)}/${c.connected ? 'disconnect' : 'connect'}`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'integrations'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
    },
  });

  if (!tokenSet) return null;

  return (
    <div className="mt-4 rounded-xl bg-muted/40 p-3 text-[13px]">
      <p className="font-medium">Куда присылать заявки</p>
      <p className="mt-1 text-[12px] leading-snug text-muted-foreground">
        Откройте бота в MAX и нажмите «Начать». Для группы добавьте бота в участники и сделайте его администратором. Чат появится
        здесь в течение минуты. Бот пришлёт в чат код: сверьте его с кодом в списке, прежде чем подключать.
      </p>
      {chats.isLoading ? (
        <div className="mt-3 h-11 animate-pulse rounded-lg bg-muted" />
      ) : chats.isError ? (
        <p className="mt-3 text-destructive">Не удалось загрузить чаты: {adminErrorText(chats.error)}</p>
      ) : chats.data?.length ? (
        <ul className="mt-2 divide-y divide-border/60">
          {chats.data.map((c) => {
            const busy = toggle.isPending && toggle.variables?.chatId === c.chatId;
            return (
              <li key={c.chatId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 flex-1 basis-40">
                  <span className="block truncate font-medium">{c.title}</span>
                  <span className="block text-[12px] text-muted-foreground">
                    {KIND[c.kind]}
                    {c.code && c.kind !== 'channel' ? `, код ${c.code}` : ''}
                    {c.connected ? ', получает заявки' : ''}
                  </span>
                </span>
                {c.kind === 'channel' && !c.connected ? (
                  <button type="button" className={BTN} onClick={() => onPickChannel(c.chatId)}>
                    Выбрать для новостей
                  </button>
                ) : (
                  <button type="button" className={BTN} disabled={toggle.isPending || locked} onClick={() => toggle.mutate(c)}>
                    {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden /> : null}
                    {c.connected ? 'Отключить' : 'Подключить'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-3 text-muted-foreground">Пока никто не написал боту.</p>
      )}
      {locked && chats.data?.length ? <p className="mt-2 text-[12px] text-muted-foreground">Сначала сохраните изменения на странице.</p> : null}
      {toggle.isError ? (
        <p className="mt-2 text-destructive" role="alert">
          {adminErrorText(toggle.error)}
        </p>
      ) : null}
    </div>
  );
}
