import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { __resetEntitySeoOwnerForTests, isEntitySeoActiveFor, useNoIndex } from './useEntitySeoMeta';

describe('useNoIndex (мягкий 404)', () => {
  afterEach(() => {
    __resetEntitySeoOwnerForTests();
    document.head.querySelector('meta[name="robots"]')?.remove();
    window.history.replaceState(null, '', '/');
  });

  it('ставит noindex и занимает адрес, чтобы SeoRouteMeta не вернул index', () => {
    window.history.replaceState(null, '', '/complex/net-takogo');
    const { unmount } = renderHook(() => useNoIndex(true));
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow');
    expect(isEntitySeoActiveFor('/complex/net-takogo')).toBe(true);
    unmount();
    expect(isEntitySeoActiveFor('/complex/net-takogo')).toBe(false);
  });

  it('пока не активен — ничего не трогает', () => {
    renderHook(() => useNoIndex(false));
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });
});
