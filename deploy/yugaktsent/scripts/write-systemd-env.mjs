#!/usr/bin/env node
/**
 * Готовит файлы окружения для systemd из того же источника, что и PM2:
 * `.env` проекта плюс значения по умолчанию из ecosystem.config.js.
 *
 * Источник правды остаётся один — дублировать настройки в юнитах нельзя,
 * они разъедутся при первой же правке .env.
 *
 * Usage: node deploy/yugaktsent/scripts/write-systemd-env.mjs [--out-dir /etc/yugaktsent] [--check]
 *
 * Переменные, которые есть у службы, но не появляются из .env, сохраняются (см. systemd-env-guard.mjs).
 * Если .env меняет домен — выход с ошибкой; осознанная смена домена: ALLOW_DOMAIN_CHANGE=1.
 * --check только проверяет и ничего не пишет.
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, chmodSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeServiceEnv, parseEnvFile } from './systemd-env-guard.mjs';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const ecosystemPath = resolve(here, '..', 'ecosystem.config.js');

const argv = process.argv.slice(2);
const outDirIndex = argv.indexOf('--out-dir');
const outDir = outDirIndex >= 0 ? argv[outDirIndex + 1] : '/etc/yugaktsent';

const ecosystem = require(ecosystemPath);

/**
 * systemd читает значение до конца строки и снимает обрамляющие кавычки.
 * Поэтому значение пишем как есть, но:
 *  - перевод строки внутри значения systemd не поддерживает — падаем явно;
 *  - значение, которое само начинается и кончается кавычкой, экранируем,
 *    иначе systemd срежет её и смысл изменится.
 */
function serialize(key, rawValue) {
  const value = rawValue == null ? '' : String(rawValue);
  if (value.includes('\n') || value.includes('\r')) {
    throw new Error(
      `Значение ${key} содержит перевод строки — systemd такое не принимает. Поправьте .env.`,
    );
  }
  const quoted =
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"));
  if (quoted) {
    return `${key}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return `${key}=${value}`;
}

const FILES = {
  'yugaktsent-lg-api': 'api.env',
  'yugaktsent-profitbase-sync': 'profitbase-sync.env',
};

const checkOnly = argv.includes('--check');

// Сначала всё считаем и проверяем: при смене домена не должен записаться ни один файл
const planned = [];
for (const app of ecosystem.apps) {
  const fileName = FILES[app.name];
  if (!fileName) continue;
  const target = join(outDir, fileName);
  const current = existsSync(target) ? parseEnvFile(readFileSync(target, 'utf8')) : {};
  planned.push({ target, ...mergeServiceEnv(current, app.env ?? {}) });
}

for (const { target, kept } of planned) {
  if (kept.length) console.warn(`${target}: нет в .env, оставлены как есть: ${kept.join(', ')} — перенесите их в .env`);
}
const domainChanges = planned.flatMap((p) => p.domainChanges.map((c) => `${p.target}: ${c}`));
if (domainChanges.length && process.env.ALLOW_DOMAIN_CHANGE !== '1') {
  console.error(
    `ОСТАНОВЛЕНО: выкладка сменила бы домен сайта.\n${domainChanges.join('\n')}\nПоправьте .env проекта (или, если смена домена нужна, запустите с ALLOW_DOMAIN_CHANGE=1).`,
  );
  process.exit(1);
}
if (checkOnly) process.exit(0);

mkdirSync(outDir, { recursive: true });

let written = 0;
for (const { target, env } of planned) {
  const lines = Object.entries(env).map(([k, v]) => serialize(k, v));

  writeFileSync(
    target,
    `# Сгенерировано write-systemd-env.mjs из .env проекта. Руками не править.\n${lines.join('\n')}\n`,
    'utf8',
  );
  // В файле лежат пароли и секреты — читать может только root
  chmodSync(target, 0o600);
  console.log(`${target}: ${lines.length} переменных`);
  written += 1;
}

if (written !== Object.keys(FILES).length) {
  console.error('Не все приложения найдены в ecosystem.config.js');
  process.exit(1);
}
