import { act, renderHook } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeEmptyWizardDraft, type ListingWizardDraft } from '@/admin/lib/listingWizardDraft';

const apiPut = vi.fn();
vi.mock('@/lib/api', () => ({ apiPut: (...a: unknown[]) => apiPut(...a), apiPost: vi.fn(), ApiError: class extends Error {} }));
vi.mock('@/components/ui/sonner', () => ({ toast: { error: vi.fn() } }));
const { useWizardAutosave } = await import('./useWizardAutosave');

function useHarness() {
  const [draft, setDraft] = useState<ListingWizardDraft>(() => ({
    ...makeEmptyWizardDraft(), kind: 'LAND', regionId: 1, serverListingId: 7, serverVersion: 1,
  }));
  const onPatched = useCallback((p: Partial<ListingWizardDraft>) => setDraft((d) => ({ ...d, ...p })), []);
  const onConflict = useCallback(() => undefined, []);
  return { draft, onPatched, ...useWizardAutosave({ draft, step: 2, enabled: true, onPatched, onConflict }) };
}

describe('автосохранение мастера объектов', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    apiPut.mockReset();
    let version = 1;
    apiPut.mockImplementation(async () => ({ listingId: 7, version: ++version, updatedAt: '2026-12-19T00:00:00Z', isPendingRevision: false }));
  });
  afterEach(() => vi.useRealTimers());

  it('одна правка — одно сохранение, затем черновик чистый', async () => {
    const { result } = renderHook(useHarness);
    act(() => result.current.onPatched({ price: '100', isDirty: true }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(apiPut).toHaveBeenCalledTimes(1);
    expect(result.current.draft).toMatchObject({ isDirty: false, serverVersion: 2, autosaveStatus: 'saved' });
  });

  it('settle перед публикацией дожидается сохранения и отдаёт новую версию', async () => {
    const { result } = renderHook(useHarness);
    act(() => result.current.onPatched({ price: '100', isDirty: true }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    let version = 0;
    await act(async () => { version = await result.current.settle(); });
    expect(version).toBe(2);
  });

  it('settle отменяет отложенное сохранение', async () => {
    const { result } = renderHook(useHarness);
    act(() => result.current.onPatched({ price: '100', isDirty: true }));
    await act(async () => { await result.current.settle(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(apiPut).not.toHaveBeenCalled();
  });
});
