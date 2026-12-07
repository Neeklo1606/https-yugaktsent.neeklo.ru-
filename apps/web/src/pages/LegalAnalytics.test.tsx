import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Privacy from '@/pages/Privacy';
import Cookies from '@/pages/Cookies';

vi.mock('@/redesign/components/RedesignHeader', () => ({ default: () => null }));
vi.mock('@/components/FooterSection', () => ({ default: () => null }));

// Политика и страница cookie описывают Метрику только когда счётчик подключён в настройках
const settings = { current: new Map<string, string>() };
vi.mock('@/redesign/hooks/useSiteSettings', async (orig) => ({
  ...(await orig<typeof import('@/redesign/hooks/useSiteSettings')>()),
  useSiteSettings: () => ({ data: settings.current }),
}));

function renderPage(Page: () => JSX.Element) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Метрика и Яндекс Карты в юридических страницах', () => {
  beforeEach(() => {
    settings.current = new Map();
  });

  it('политика: без счётчика нет строки Метрики, Карты описаны всегда', () => {
    renderPage(Privacy);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/Яндекс Метрик/);
    expect(text).toMatch(/Карты на страницах каталога/);
  });

  it('политика: со счётчиком — цель, основание «Принять» и Яндекс как обработчик', () => {
    settings.current = new Map([['yandex_metrika_id', '114195169']]);
    renderPage(Privacy);
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/Статистика посещений/);
    expect(text).toMatch(/кнопка «Принять»/);
    expect(text).toMatch(/Яндекс Метрика по поручению оператора/);
  });

  it('cookie: со счётчиком — таблица cookie Метрики и запись выбора', () => {
    settings.current = new Map([['yandex_metrika_id', '114195169']]);
    renderPage(Cookies);
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/_ym_uid/);
    expect(text).toMatch(/yug_cookie_analytics_v1/);
    expect(text).not.toMatch(/не использует рекламные cookie и счётчики аналитики/);
  });
});

describe('Каналы заявок в политике ПД', () => {
  beforeEach(() => {
    settings.current = new Map();
  });

  it('без включённых каналов: нет CRM и мессенджеров, трансграничной передачи нет', () => {
    renderPage(Privacy);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/TopnLab|мессенджере MAX|мессенджере Telegram/);
    expect(text).toMatch(/Трансграничная передача персональных данных не осуществляется/);
  });

  it('включены TopnLab, MAX и Telegram с ПД — все перечислены, трансграничная передача описана', () => {
    settings.current = new Map([
      ['lead_processor_topnlab', '1'],
      ['lead_processor_max', '1'],
      ['lead_processor_telegram', '1'],
    ]);
    renderPage(Privacy);
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/CRM-систему TopnLab/);
    expect(text).toMatch(/мессенджере MAX/);
    expect(text).toMatch(/трансграничная передача персональных данных/);
    expect(text).not.toMatch(/Трансграничная передача персональных данных не осуществляется/);
  });
});
