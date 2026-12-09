import { describe, expect, it, vi } from 'vitest';
import * as bcrypt from 'bcrypt';
import { AuthService, DUMMY_BCRYPT_HASH, MIN_INTERNAL_SECRET_LENGTH } from './auth.service';
import { publicRegistrationEnabled } from './auth.controller';

vi.mock('bcrypt', async (importOriginal) => {
  const actual = await importOriginal<typeof import('bcrypt')>();
  return { ...actual, compare: vi.fn(actual.compare) };
});

function make(user: Record<string, unknown> | null, settings: Record<string, string> = {}) {
  const prisma = {
    user: {
      findUnique: vi.fn(async () => user),
      findFirst: vi.fn(async () => user),
    },
    siteSetting: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) =>
        where.key in settings ? { value: settings[where.key] } : null,
      ),
    },
    session: { deleteMany: vi.fn(async () => ({ count: 0 })) },
  };
  const svc = new AuthService(prisma as never, {} as never, { get: () => undefined } as never, {} as never);
  const issue = vi
    .spyOn(svc as unknown as { issueTokensForUser: (id: string) => Promise<unknown> }, 'issueTokensForUser')
    .mockResolvedValue({ accessToken: 'a', refreshToken: 'r' });
  return { svc, prisma, issue };
}

describe('вход: без подсказок, существует ли аккаунт', () => {
  it('фиктивный хеш — настоящий bcrypt cost 10', () => {
    expect(bcrypt.getRounds(DUMMY_BCRYPT_HASH)).toBe(10);
  });

  it('неизвестный e-mail: общий текст ошибки и bcrypt всё равно выполняется', async () => {
    const { svc } = make(null);
    const compare = vi.mocked(bcrypt.compare);
    compare.mockClear();
    await expect(svc.login({ email: 'nobody@example.test', password: 'x' } as never)).rejects.toThrow('Неверный email или пароль');
    expect(compare).toHaveBeenCalledWith('x', DUMMY_BCRYPT_HASH);
  });

  it('заблокированный аккаунт с неверным паролем — тот же общий текст, не «деактивирован»', async () => {
    const hash = await bcrypt.hash('right-password', 4);
    const { svc } = make({ id: 'u1', email: 'a@example.test', passwordHash: hash, isActive: false });
    await expect(svc.login({ email: 'a@example.test', password: 'wrong' } as never)).rejects.toThrow('Неверный email или пароль');
  });

  it('заблокированный аккаунт с верным паролем — «деактивирован», токены не выдаются', async () => {
    const hash = await bcrypt.hash('right-password', 4);
    const { svc, issue } = make({ id: 'u1', email: 'a@example.test', passwordHash: hash, isActive: false });
    await expect(svc.login({ email: 'a@example.test', password: 'right-password' } as never)).rejects.toThrow('деактивирован');
    expect(issue).not.toHaveBeenCalled();
  });
});

describe('обмен telegram-секрета на токены', () => {
  const long = 's'.repeat(MIN_INTERNAL_SECRET_LENGTH);

  it('секрет не задан или короче минимума — отказ даже при совпадении', async () => {
    for (const secret of [undefined, 'short-secret']) {
      const { svc, issue } = make({ id: 'u1' }, secret ? { telegram_bot_internal_secret: secret } : {});
      await expect(svc.refreshTelegramToken(1, secret)).rejects.toThrow('Нет доступа');
      expect(issue).not.toHaveBeenCalled();
    }
  });

  it('неверный заголовок — отказ; верный — токены', async () => {
    const { svc, issue } = make({ id: 'u1' }, { telegram_bot_internal_secret: long });
    await expect(svc.refreshTelegramToken(1, `${long}x`)).rejects.toThrow('Нет доступа');
    await expect(svc.refreshTelegramToken(1, undefined)).rejects.toThrow('Нет доступа');
    await expect(svc.refreshTelegramToken(1, long)).resolves.toMatchObject({ accessToken: 'a' });
    expect(issue).toHaveBeenCalledTimes(1);
  });
});

describe('регистрация', () => {
  it('в продакшене закрыта, пока явно не включена', () => {
    expect(publicRegistrationEnabled({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toBe(false);
    expect(publicRegistrationEnabled({ NODE_ENV: 'production', PUBLIC_REGISTRATION_ENABLED: '1' } as NodeJS.ProcessEnv)).toBe(true);
    expect(publicRegistrationEnabled({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBe(true);
  });
});
