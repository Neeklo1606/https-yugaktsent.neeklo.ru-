import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { useEffect } from 'react';

/** Настройки сайта догружаются позже страницы — именно это затирало заголовок */
let settingsMap: Map<string, string> | undefined;

vi.mock('@/redesign/hooks/useSiteSettings', async (orig) => {
  const actual = await orig<typeof import('@/redesign/hooks/useSiteSettings')>();
  return { ...actual, useSiteSettings: () => ({ data: settingsMap }) };
});
vi.mock('@/redesign/hooks/useDefaultRegionId', () => ({
  useDefaultRegionId: () => ({ data: 9, rows: [{ id: 9, name: 'Анапа' }] }),
}));
vi.mock('@/redesign/hooks/useSiteBrand', async (orig) => {
  const actual = await orig<typeof import('@/redesign/hooks/useSiteBrand')>();
  return { ...actual, useSiteBrand: () => ({ shortName: 'Южный акцент' }) };
});

import SeoRouteMeta, { isEntitySeoRoute } from './SeoRouteMeta';
import { useEntitySeoMeta, __resetEntitySeoOwnerForTests } from '@/shared/hooks/useEntitySeoMeta';

function EntityPage({ title, path, ready = true }: { title: string; path: string; ready?: boolean }) {
  useEntitySeoMeta(ready ? { title, description: `${title} — описание`, pathname: path } : null);
  return null;
}

let navigateRef: ((to: string) => void) | null = null;
function NavCapture() {
  const navigate = useNavigate();
  useEffect(() => {
    navigateRef = navigate;
  }, [navigate]);
  return null;
}

function renderApp(initial: string, apartmentReady = true) {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <NavCapture />
      <SeoRouteMeta />
      <Routes>
        <Route path="/catalog" element={null} />
        <Route
          path="/apartment/:id"
          element={<EntityPage title="2-комн. квартира 58,7 м² в ЖК «На высоком берегу»" path="/apartment/6000" ready={apartmentReady} />}
        />
        <Route path="/complex/:slug" element={<EntityPage title="ЖК «На высоком берегу»" path="/complex/на-высоком-берегу" />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('SeoRouteMeta и заголовки страниц сущностей', () => {
  beforeEach(() => {
    settingsMap = undefined;
    navigateRef = null;
    __resetEntitySeoOwnerForTests();
    document.title = 'Заголовок от сервера | Южный акцент';
  });

  it('распознаёт страницы сущностей', () => {
    expect(isEntitySeoRoute('/apartment/6000')).toBe(true);
    expect(isEntitySeoRoute('/complex/abc')).toBe(true);
    expect(isEntitySeoRoute('/news/some-article')).toBe(true);
    expect(isEntitySeoRoute('/news')).toBe(false);
    expect(isEntitySeoRoute('/catalog')).toBe(false);
  });

  it('квартира сохраняет свой заголовок после загрузки настроек сайта', () => {
    const view = renderApp('/apartment/6000');
    expect(document.title).toBe('2-комн. квартира 58,7 м² в ЖК «На высоком берегу» | Южный акцент');

    settingsMap = new Map([['site_name', 'Южный акцент']]);
    view.rerender(
      <MemoryRouter initialEntries={['/apartment/6000']}>
        <SeoRouteMeta />
        <Routes>
          <Route
            path="/apartment/:id"
            element={<EntityPage title="2-комн. квартира 58,7 м² в ЖК «На высоком берегу»" path="/apartment/6000" />}
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(document.title).not.toContain('Карточка квартиры');
    expect(document.title).toBe('2-комн. квартира 58,7 м² в ЖК «На высоком берегу» | Южный акцент');
  });

  it('при первой загрузке не подменяет серверный заголовок шаблонным, пока данные грузятся', () => {
    renderApp('/apartment/6000', false);
    expect(document.title).toBe('Заголовок от сервера | Южный акцент');
  });

  it('ЖК (кириллический адрес) сохраняет название при переходе из каталога и догрузке настроек', () => {
    renderApp('/catalog');
    expect(document.title).not.toContain('ЖК «На высоком берегу»');
    act(() => navigateRef?.('/complex/%D0%BD%D0%B0-%D0%B2%D1%8B%D1%81%D0%BE%D0%BA%D0%BE%D0%BC-%D0%B1%D0%B5%D1%80%D0%B5%D0%B3%D1%83'));
    expect(document.title).toBe('ЖК «На высоком берегу» | Южный акцент');
    expect(document.title).not.toContain('Страница жилого комплекса');
    // Догрузились настройки и сменился query — общий мета-компонент перезапускается
    settingsMap = new Map([['site_name', 'Южный акцент']]);
    act(() => navigateRef?.('/complex/%D0%BD%D0%B0-%D0%B2%D1%8B%D1%81%D0%BE%D0%BA%D0%BE%D0%BC-%D0%B1%D0%B5%D1%80%D0%B5%D0%B3%D1%83?tab=plans'));
    expect(document.title).toBe('ЖК «На высоком берегу» | Южный акцент');
  });
});
