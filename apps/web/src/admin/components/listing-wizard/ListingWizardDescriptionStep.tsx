import { useMutation, useQuery } from '@tanstack/react-query';
import { Loader2, Sparkles } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { adminErrorText } from '@/admin/lib/admin-error';
import type { ListingWizardDraft } from '@/admin/lib/listingWizardDraft';
import { buildAiDescriptionFacts } from '@/admin/lib/listingAiFacts';

type RefOpt = { id: number; name: string };

type Props = {
  draft: ListingWizardDraft;
  regions: RefOpt[];
  blocks: RefOpt[];
  roomTypes: RefOpt[];
  finishings: RefOpt[];
  onChange: (patch: Partial<ListingWizardDraft>) => void;
};

const MAX = 8000;

/** Шаг «Описание»: заголовок, текст и помощь ИИ (если модель подключена). */
export default function ListingWizardDescriptionStep({ draft, regions, blocks, roomTypes, finishings, onChange }: Props) {
  const ai = useQuery({
    queryKey: ['wizard', 'ai-description-status'],
    queryFn: () => apiGet<{ available: boolean; reason?: string }>('/admin/listings/ai-description/status'),
    staleTime: 60_000,
    retry: false,
  });
  const generate = useMutation({
    mutationFn: () =>
      apiPost<{ text: string }>('/admin/listings/ai-description', buildAiDescriptionFacts(draft, { regions, blocks, roomTypes, finishings })),
    onSuccess: (r) => onChange({ description: r.text }),
  });

  const onGenerate = () => {
    if (draft.description.trim() && !confirm('Заменить текущее описание новым текстом?')) return;
    generate.mutate();
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <Label htmlFor="wizard-title">Заголовок</Label>
        <Input
          id="wizard-title"
          value={draft.title}
          maxLength={300}
          onChange={(e) => onChange({ title: e.target.value })}
          placeholder="Например: участок 6 соток под ИЖС, Прикубанский округ"
          className="min-h-11"
        />
        <p className="text-xs text-muted-foreground">Можно не заполнять — соберём из типа, площади и адреса.</p>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="wizard-description">Описание</Label>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={!ai.data?.available || generate.isPending}
            onClick={onGenerate}
          >
            {generate.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
            Написать с ИИ
          </Button>
        </div>
        <textarea
          id="wizard-description"
          value={draft.description}
          maxLength={MAX}
          rows={12}
          onChange={(e) => onChange({ description: e.target.value })}
          placeholder="Что важно покупателю: состояние, документы, подъезд, что рядом, условия показа"
          className="w-full rounded-lg border bg-background px-3 py-2 text-base leading-relaxed sm:text-sm"
        />
        <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {ai.data?.available
              ? 'ИИ получает только параметры объекта, без данных продавца. Проверьте текст перед публикацией.'
              : (ai.data?.reason ?? 'Помощь ИИ сейчас недоступна.')}
          </span>
          <span className="tabular-nums">
            {draft.description.length} / {MAX}
          </span>
        </div>
        {generate.isError ? <p className="text-sm text-destructive">{adminErrorText(generate.error, 'Не получилось написать текст')}</p> : null}
      </div>
    </div>
  );
}
