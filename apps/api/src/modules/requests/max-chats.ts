/**
 * Чаты, в которых живёт бот MAX: чистый разбор событий GET /updates без Nest и БД.
 * Чат попадает в список, когда человек нажал «Начать», написал боту или добавил его в группу/канал.
 * Подключает чат к заявкам только администратор — сам по себе список прав не даёт.
 */
export type MaxChatKind = 'dialog' | 'chat' | 'channel';

export interface MaxChat {
  chatId: string;
  kind: MaxChatKind;
  /** Имя человека (личный чат) или название группы/канала. */
  title: string;
  seenAt: string;
}

export interface MaxChatsState {
  /** Отпечаток токена: у другого бота свои чаты и свой маркер. */
  bot: string;
  marker: number | null;
  chats: MaxChat[];
}

/** Больше чатов не храним: боту может написать любой человек, список не должен расти без предела. */
export const MAX_KNOWN_CHATS = 50;

export const MAX_UPDATE_TYPES = ['bot_started', 'bot_added', 'bot_stopped', 'bot_removed', 'message_created'] as const;

const CHAT_ID = /^-?\d{1,20}$/;

export function emptyMaxState(bot: string): MaxChatsState {
  return { bot, marker: null, chats: [] };
}

export function parseMaxState(raw: string | null | undefined, bot: string): MaxChatsState {
  try {
    const v = JSON.parse(raw || '') as Partial<MaxChatsState>;
    if (v?.bot !== bot || !Array.isArray(v.chats)) return emptyMaxState(bot);
    return {
      bot,
      marker: typeof v.marker === 'number' ? v.marker : null,
      chats: v.chats.filter((c): c is MaxChat => Boolean(c) && CHAT_ID.test(String(c.chatId))),
    };
  } catch {
    return emptyMaxState(bot);
  }
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === 'object' ? (v as Rec) : {});

function personName(v: unknown): string {
  const u = rec(v);
  return [u.first_name, u.last_name]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .join(' ')
    .trim()
    .slice(0, 80);
}

const FALLBACK: Record<MaxChatKind, string> = { dialog: 'Личный чат', chat: 'Группа', channel: 'Канал' };

export type MaxChatEvent = { type: 'seen'; chat: MaxChat } | { type: 'gone'; chatId: string } | null;

export function readMaxUpdate(update: unknown): MaxChatEvent {
  const u = rec(update);
  const message = rec(u.message);
  const recipient = rec(message.recipient);
  const type = String(u.update_type ?? '');
  const chatId = String((type === 'message_created' ? recipient.chat_id : u.chat_id) ?? '');
  if (!CHAT_ID.test(chatId)) return null;
  const ts = Number(u.timestamp);
  const seenAt = new Date(Number.isFinite(ts) && ts > 0 && ts < 8.64e15 ? ts : Date.now()).toISOString();
  const seen = (kind: MaxChatKind, title = ''): MaxChatEvent => ({
    type: 'seen',
    chat: { chatId, kind, title: title || FALLBACK[kind], seenAt },
  });
  switch (type) {
    case 'bot_started':
      return seen('dialog', personName(u.user));
    case 'bot_added':
      return seen(u.is_channel === true ? 'channel' : 'chat');
    case 'bot_stopped':
    case 'bot_removed':
      return { type: 'gone', chatId };
    case 'message_created': {
      const kind: MaxChatKind =
        recipient.chat_type === 'channel' ? 'channel' : recipient.chat_type === 'chat' ? 'chat' : 'dialog';
      return seen(kind, kind === 'dialog' ? personName(message.sender) : '');
    }
    default:
      return null;
  }
}

/** Применяет событие. keep — подключённые чаты: их не вытесняют новые собеседники. added — чат, которого раньше не было (ему бот отвечает один раз). */
export function applyMaxEvent(chats: MaxChat[], event: MaxChatEvent, keep: ReadonlySet<string> = new Set()): { chats: MaxChat[]; added: MaxChat | null } {
  if (!event) return { chats, added: null };
  if (event.type === 'gone') return { chats: chats.filter((c) => c.chatId !== event.chatId), added: null };
  const old = chats.find((c) => c.chatId === event.chat.chatId);
  // Название группы приходит отдельным запросом — следующее сообщение не должно затирать его заглушкой
  const chat = old && event.chat.title === FALLBACK[event.chat.kind] ? { ...event.chat, title: old.title } : event.chat;
  const next = [chat, ...chats.filter((c) => c.chatId !== chat.chatId)];
  return {
    chats: next.filter((c, i) => i < MAX_KNOWN_CHATS || keep.has(c.chatId)),
    added: old ? null : chat,
  };
}
