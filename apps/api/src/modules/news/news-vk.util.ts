/**
 * ВКонтакте: публикация новости на стену сообщества (wall.post) ключом доступа сообщества.
 * Фото: пробуем загрузить на стену; если VK не даёт (у ключа сообщества нет прав на загрузку
 * или картинка не скачалась), прикрепляем ссылку на новость — VK сам покажет карточку с обложкой.
 * Ключ передаётся только в теле запроса (не в адресе) и никогда не попадает в текст ошибки.
 */
import type { FetchLike } from '../requests/lead-channels';

export const VK_API_VERSION = '5.199';
const VK_API = 'https://api.vk.com/method';
const TIMEOUT_MS = 15_000;
export const VK_POST_LIMIT = 15_000;

export class VkApiError extends Error {
  constructor(
    readonly code: number,
    readonly description: string,
  ) {
    super(`VK ${code}: ${description}`);
    this.name = 'VkApiError';
  }
}

/** «club123», «public123», «-123», «123», «vk.com/club123», «vk.com/ug_akcent» → id или короткое имя. */
export function normalizeVkGroupRef(raw?: string | null): string | null {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  s = s.replace(/^https?:\/\//i, '').replace(/^(m\.)?vk\.(com|ru)\//i, '').replace(/[/?#].*$/, '');
  const num = s.match(/^(?:-|club|public|event)?(\d{1,15})$/i);
  if (num) return num[1];
  if (/^[a-z][a-z0-9_.]{2,31}$/i.test(s)) return s;
  return null;
}

export function vkErrorRu(e: unknown): string {
  if (e instanceof VkApiError) {
    switch (e.code) {
      case 5:
        return 'Ключ доступа сообщества неверный или отозван — создайте новый в «Управление → Работа с API»';
      case 6:
      case 9:
      case 29:
        return 'ВКонтакте просит подождать (слишком часто) — попробуйте через минуту';
      case 7:
      case 15:
      case 214:
      case 220:
        return 'Нет прав публиковать на стене — в ключе сообщества включите доступ «Стена» и «Фотографии»';
      case 27:
        return 'Этот метод недоступен с ключом сообщества';
      case 100:
      case 113:
        return 'Сообщество не найдено — проверьте адрес или ID сообщества';
      case 203:
        return 'Нет доступа к сообществу — ключ выдан для другого сообщества';
      case 10:
        return 'ВКонтакте временно недоступен — попробуйте позже';
      default:
        return `ВКонтакте отклонил запрос: ${e.description.slice(0, 160)}`;
    }
  }
  if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) return 'ВКонтакте не ответил вовремя — попробуйте позже';
  return 'Нет связи с ВКонтакте — попробуйте позже';
}

export async function vkCall<T = unknown>(method: string, token: string, params: Record<string, string | number>, fetchImpl: FetchLike): Promise<T> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) body.set(k, String(v));
  body.set('access_token', token);
  body.set('v', VK_API_VERSION);
  const res = await fetchImpl(`${VK_API}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => null)) as { response?: T; error?: { error_code?: number; error_msg?: string } } | null;
  if (data?.error) throw new VkApiError(Number(data.error.error_code ?? 0), String(data.error.error_msg ?? 'error'));
  if (!res.ok || !data || !('response' in data)) throw new VkApiError(10, `HTTP ${res.status}`);
  return data.response as T;
}

type VkGroup = { id: number; name?: string; screen_name?: string };

/** Сообщество по ссылке/ID; без ссылки — сообщество, которому выдан ключ. */
export async function resolveVkGroup(token: string, ref: string | null, fetchImpl: FetchLike): Promise<{ id: number; name: string }> {
  const params: Record<string, string> = ref ? { group_id: ref } : {};
  const r = await vkCall<{ groups?: VkGroup[] } | VkGroup[]>('groups.getById', token, params, fetchImpl);
  const list = Array.isArray(r) ? r : r?.groups ?? [];
  const g = list[0];
  if (!g?.id) throw new VkApiError(100, 'group not found');
  return { id: Math.abs(Number(g.id)), name: g.name || g.screen_name || `club${g.id}` };
}

/** Загрузка обложки на стену сообщества. Возвращает «photo<owner>_<id>» или бросает ошибку. */
export async function uploadVkWallPhoto(token: string, groupId: number, imageUrl: string, fetchImpl: FetchLike): Promise<string> {
  const server = await vkCall<{ upload_url?: string }>('photos.getWallUploadServer', token, { group_id: groupId }, fetchImpl);
  if (!server?.upload_url) throw new VkApiError(27, 'no upload url');
  const img = await fetchImpl(imageUrl, { redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!img.ok) throw new VkApiError(100, `image HTTP ${img.status}`);
  const type = img.headers.get('content-type') || 'image/jpeg';
  if (!type.startsWith('image/')) throw new VkApiError(100, 'not an image');
  const bytes = await img.arrayBuffer();
  if (bytes.byteLength > 20 * 1024 * 1024) throw new VkApiError(100, 'image too large');
  const form = new FormData();
  const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
  form.append('photo', new Blob([bytes], { type }), `cover.${ext}`);
  const up = await fetchImpl(server.upload_url, { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const uploaded = (await up.json().catch(() => null)) as { server?: number; photo?: string; hash?: string } | null;
  if (!uploaded?.photo || uploaded.photo === '[]') throw new VkApiError(100, 'upload failed');
  const saved = await vkCall<Array<{ id: number; owner_id: number }>>(
    'photos.saveWallPhoto',
    token,
    { group_id: groupId, server: String(uploaded.server ?? ''), photo: uploaded.photo, hash: String(uploaded.hash ?? '') },
    fetchImpl,
  );
  const p = saved?.[0];
  if (!p?.id) throw new VkApiError(100, 'save failed');
  return `photo${p.owner_id}_${p.id}`;
}

export async function sendVkNewsPost(
  token: string,
  groupRef: string,
  post: { text: string; url: string | null; photoUrl: string | null },
  fetchImpl: FetchLike,
): Promise<{ postId: number | null; withPhoto: boolean; groupId: number }> {
  const group = /^\d+$/.test(groupRef) ? { id: Number(groupRef) } : await resolveVkGroup(token, groupRef, fetchImpl);
  let attachment: string | null = null;
  let withPhoto = false;
  if (post.photoUrl) {
    try {
      attachment = await uploadVkWallPhoto(token, group.id, post.photoUrl, fetchImpl);
      withPhoto = true;
    } catch (e) {
      // Ключ неверный — дальше пробовать нечего; иначе публикуем со ссылкой-карточкой
      if (e instanceof VkApiError && e.code === 5) throw e;
    }
  }
  const attachments = [attachment, post.url].filter(Boolean).join(',');
  const params: Record<string, string | number> = {
    owner_id: -group.id,
    from_group: 1,
    message: post.text.slice(0, VK_POST_LIMIT),
  };
  if (attachments) params.attachments = attachments;
  const r = await vkCall<{ post_id?: number }>('wall.post', token, params, fetchImpl);
  return { postId: r?.post_id ?? null, withPhoto, groupId: group.id };
}
