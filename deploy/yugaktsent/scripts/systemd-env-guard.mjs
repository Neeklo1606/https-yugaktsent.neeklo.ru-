/**
 * Защита окружения служб от затирания при выкладке.
 * Файлы /etc/yugaktsent/*.env собираются из .env проекта, но на проде в них дописывали руками
 * (прокси Telegram, новый домен). Обычная выкладка вернула бы старый домен и стёрла прокси —
 * заявки перестали бы приходить в Telegram.
 */

/** Смена этих значений ломает сайт (canonical, sitemap, nginx, CORS) — только с явным разрешением. */
export const DOMAIN_KEYS = ['PUBLIC_SITE_URL', 'CORS_ORIGINS'];

export function parseEnvFile(text) {
  const env = {};
  for (const line of String(text ?? '').split('\n')) {
    const eq = line.indexOf('=');
    if (eq <= 0 || line.startsWith('#')) continue;
    let value = line.slice(eq + 1);
    if (value.length > 1 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\(["\\])/g, '$1');
    }
    env[line.slice(0, eq)] = value;
  }
  return env;
}

/**
 * @param {Record<string,string>} current  что сейчас стоит у службы
 * @param {Record<string,unknown>} next    что получится из .env
 * @returns {{ env: Record<string,unknown>, kept: string[], domainChanges: string[] }}
 */
export function mergeServiceEnv(current, next) {
  const env = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined));
  const kept = [];
  for (const [key, value] of Object.entries(current)) {
    if (!(key in env)) {
      env[key] = value;
      kept.push(key);
    }
  }
  const domainChanges = DOMAIN_KEYS.filter((k) => current[k] && k in env && String(env[k]) !== current[k]).map(
    (k) => `${k}: сейчас ${current[k]}, в .env ${env[k]}`,
  );
  return { env, kept, domainChanges };
}
