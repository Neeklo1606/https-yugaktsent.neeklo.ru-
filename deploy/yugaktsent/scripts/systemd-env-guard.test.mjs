// node --test deploy/yugaktsent/scripts/systemd-env-guard.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeServiceEnv, parseEnvFile } from './systemd-env-guard.mjs';

const current = parseEnvFile(
  '# шапка\nPUBLIC_SITE_URL=https://www.ugakcent.ru\nTELEGRAM_PROXY_URL=http://u:p@host:1\nTELEGRAM_POLLING=1\nDATABASE_URL=a\n',
);

test('дописанные вручную переменные не теряются', () => {
  const r = mergeServiceEnv(current, { PUBLIC_SITE_URL: 'https://www.ugakcent.ru', DATABASE_URL: 'b' });
  assert.deepEqual(r.kept.sort(), ['TELEGRAM_POLLING', 'TELEGRAM_PROXY_URL']);
  assert.equal(r.env.TELEGRAM_PROXY_URL, 'http://u:p@host:1');
  assert.equal(r.env.DATABASE_URL, 'b', '.env главнее для того, что в нём есть');
  assert.deepEqual(r.domainChanges, []);
});

test('старый домен в .env — это смена домена, о ней надо сказать', () => {
  const r = mergeServiceEnv(current, { PUBLIC_SITE_URL: 'https://yugaktsent.neeklo.ru' });
  assert.equal(r.domainChanges.length, 1);
  assert.match(r.domainChanges[0], /PUBLIC_SITE_URL/);
});

test('первая установка: файла ещё нет', () => {
  const r = mergeServiceEnv({}, { PUBLIC_SITE_URL: 'https://x.ru' });
  assert.deepEqual(r, { env: { PUBLIC_SITE_URL: 'https://x.ru' }, kept: [], domainChanges: [] });
});
