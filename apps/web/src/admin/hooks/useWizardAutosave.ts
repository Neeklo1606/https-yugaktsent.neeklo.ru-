import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { WizardDraftResponse } from '@lg/shared';
import { formatApiValidationError } from '@lg/shared';
import { ApiError, apiPost, apiPut } from '@/lib/api';
import { toast } from '@/components/ui/sonner';
import type { ListingWizardDraft } from '@/admin/lib/listingWizardDraft';
import { draftToServerPayload } from '@/admin/lib/listingWizardHydration';

const DEBOUNCE_MS = 1500;

type Options = {
  draft: ListingWizardDraft;
  step: number;
  enabled: boolean;
  onPatched: (patch: Partial<ListingWizardDraft>) => void;
  onConflict: (currentVersion: number) => void;
};

export function useWizardAutosave({ draft, step, enabled, onPatched, onConflict }: Options) {
  const timerRef = useRef<number | null>(null);
  const inflightRef = useRef<Promise<void> | null>(null);
  /** Последняя версия с сервера: состояние React обновляется позже, чем приходит ответ */
  const versionRef = useRef(draft.serverVersion);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => {
    versionRef.current = draft.serverVersion;
  }, [draft.serverVersion]);

  const content = useMemo(() => JSON.stringify(draftToServerPayload(draft)), [draft]);

  const runSave = useCallback(async () => {
    const d = draftRef.current;
    if (!d.serverListingId || !d.regionId) return;

    const payload = draftToServerPayload(d);
    const sent = JSON.stringify(payload);
    onPatched({ autosaveStatus: 'saving' });

    try {
      const res = await apiPut<{
        listingId: number;
        version: number;
        updatedAt: string;
        isPendingRevision: boolean;
      }>(`/admin/listings/wizard/${d.serverListingId}/draft`, {
        payload,
        expectedVersion: versionRef.current,
        wizardStep: step,
      });

      versionRef.current = res.version;
      onPatched({
        serverVersion: res.version,
        lastServerSavedAt: res.updatedAt,
        hasPendingRevision: res.isPendingRevision,
        // Пока шёл запрос, могли допечатать — тогда сохраним ещё раз
        ...(JSON.stringify(draftToServerPayload(draftRef.current)) === sent ? { isDirty: false } : {}),
        autosaveStatus: 'saved',
        currentStep: step,
      });
    } catch (e) {
      if (e instanceof ApiError) {
        try {
          const j = JSON.parse(e.message) as { currentVersion?: number; message?: string };
          if (j.currentVersion != null) {
            onConflict(j.currentVersion);
            onPatched({ autosaveStatus: 'conflict' });
            return;
          }
        } catch {
          // ignore
        }
      }
      if (e instanceof ApiError) {
        toast.error(formatApiValidationError(e.message, e.status));
      } else {
        toast.error('Не удалось сохранить черновик');
      }
      onPatched({ autosaveStatus: 'error' });
    }
  }, [onConflict, onPatched, step]);

  const flushSave = useCallback(async () => {
    if (inflightRef.current) return inflightRef.current;
    const p = runSave().finally(() => {
      inflightRef.current = null;
    });
    inflightRef.current = p;
    return p;
  }, [runSave]);

  /** Перед публикацией: остановить таймер, дождаться идущего сохранения и вернуть актуальную версию черновика. */
  const settle = useCallback(async () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    if (inflightRef.current) await inflightRef.current;
    return versionRef.current;
  }, []);

  useEffect(() => {
    if (!enabled || !draft.isDirty || !draft.serverListingId) return;

    if (draftRef.current.autosaveStatus !== 'pending') onPatched({ autosaveStatus: 'pending' });
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void flushSave();
    }, DEBOUNCE_MS);

    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
    // Следим за содержимым, а не за объектом черновика: смена статуса «Сохранение…» не должна перезапускать таймер
  }, [content, draft.isDirty, draft.serverListingId, enabled, flushSave, onPatched]);

  const ensureServerDraft = useCallback(
    async (regionId: number, kind: ListingWizardDraft['kind']) => {
      if (draftRef.current.serverListingId) return draftRef.current.serverListingId;
      const created = await apiPost<WizardDraftResponse>(
        '/admin/listings/wizard/drafts',
        { regionId, kind: kind ?? undefined },
      );
      versionRef.current = created.version;
      onPatched({
        serverListingId: created.listingId,
        serverVersion: created.version,
        lastServerSavedAt: created.updatedAt,
        isDirty: false,
        autosaveStatus: 'saved',
      });
      return created.listingId;
    },
    [onPatched],
  );

  return { settle, ensureServerDraft };
}
