/**
 * Второй рубеж для публичного GET /content/settings: даже если секрет случайно положат
 * не в группу integrations, наружу он не уйдёт — отсекаем по типу поля и по имени ключа.
 */
const SECRET_KEY_RE = /(token|secret|password|passwd|appkey|api_?key|session|webhook|private|credential)/i;

/** Ключи, которые выглядят секретными, но публичны по своей природе. */
const PUBLIC_ALLOWLIST = new Set<string>([]);

export function isSecretSetting(row: { key: string; fieldType?: string | null }): boolean {
  if (String(row.fieldType ?? '').toUpperCase() === 'SECRET') return true;
  if (PUBLIC_ALLOWLIST.has(row.key)) return false;
  return SECRET_KEY_RE.test(row.key);
}

export function dropSecretSettings<T extends { key: string; fieldType?: string | null }>(
  grouped: Record<string, T[]>,
): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const [group, rows] of Object.entries(grouped)) {
    const kept = rows.filter((r) => !isSecretSetting(r));
    if (kept.length) out[group] = kept;
  }
  return out;
}
