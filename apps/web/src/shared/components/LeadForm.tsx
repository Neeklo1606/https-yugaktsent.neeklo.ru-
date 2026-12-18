import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { reachGoal } from '@/shared/lib/metrika-goals';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Loader2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { apiPost, ApiError } from '@/lib/api';
import PrivacyConsent from '@/shared/components/forms/PrivacyConsent';
import { formatPhoneMask, normalizePhoneForApi, validateLeadFields, type LeadFieldErrors } from '@/shared/lib/lead-form';
import { consentPayload, validatePrivacyConsent } from '@/shared/lib/privacy-consent';
import { cleanSourceUrl, readUtm } from '@/shared/lib/utm';
import {
  conversionObsFormError,
  conversionObsFormSubmit,
  conversionObsFormSuccess,
} from '@/redesign/lib/conversion-observability';
import ResponsivenessHint from '@/shared/components/ResponsivenessHint';

type PublicRequestType =
  | 'CONSULTATION'
  | 'MORTGAGE'
  | 'CALLBACK'
  | 'SELECTION'
  | 'CONTACT';

interface Props {
  title?: string;
  /** Короткая метка для комментария (страница / сценарий). */
  source?: string;
  /** Доп. строки в комментарий к заявке (например параметры калькулятора). */
  contextFooter?: string;
  className?: string;
  requestType?: PublicRequestType;
  blockId?: number;
  listingId?: number;
  /** Без карточки и заголовка — для вложения в модалку с собственным `DialogTitle`. */
  embedded?: boolean;
  /** Подпись кнопки отправки; по умолчанию «Отправить заявку». */
  submitLabel?: string;
  /** Called after successful API submission (real backend success only). */
  onSuccess?: () => void;
  /** Кнопка «Закрыть» в состоянии «Заявка отправлена» (форма в модалке/шторке). */
  onDone?: () => void;
  /** Без поля комментария (контекст уже собран, например ответами квиза). */
  hideComment?: boolean;
}

const BUYER_TOKEN_KEY = 'lg_inquiry_threads';

type StoredInquiry = { requestId?: number; buyerToken: string; createdAt: string };

function persistBuyerToken(buyerToken: string, requestId?: number) {
  try {
    const raw = localStorage.getItem(BUYER_TOKEN_KEY);
    const list: StoredInquiry[] = raw ? (JSON.parse(raw) as StoredInquiry[]) : [];
    list.unshift({ buyerToken, requestId, createdAt: new Date().toISOString() });
    localStorage.setItem(BUYER_TOKEN_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    /* ignore storage errors */
  }
}

function inferRequestType(source?: string): PublicRequestType {
  if (source === 'mortgage') return 'MORTGAGE';
  if (source === 'contacts') return 'CONTACT';
  return 'CONSULTATION';
}

const LeadForm = ({
  title = 'Получить консультацию',
  source = 'lead_form',
  contextFooter,
  className = '',
  requestType: requestTypeProp,
  blockId,
  listingId,
  embedded = false,
  submitLabel,
  onSuccess,
  onDone,
  hideComment = false,
}: Props) => {
  const queryClient = useQueryClient();
  const uid = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('+7');
  const [comment, setComment] = useState('');
  const [commentOpen, setCommentOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<LeadFieldErrors>({});
  const [duplicateNote, setDuplicateNote] = useState<string | null>(null);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [consentError, setConsentError] = useState<string | null>(null);

  const ids = {
    name: `${uid}-name`,
    phone: `${uid}-phone`,
    comment: `${uid}-comment`,
    nameError: `${uid}-name-error`,
    phoneError: `${uid}-phone-error`,
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    // Проверяем всё сразу и показываем каждую ошибку у своего поля
    const fields = validateLeadFields(name, phone);
    const consentErr = validatePrivacyConsent(consentAccepted);
    setFieldErrors(fields);
    setConsentError(consentErr);
    if (fields.name) nameRef.current?.focus();
    else if (fields.phone) phoneRef.current?.focus();
    if (fields.name || fields.phone || consentErr) return;

    const normalizedPhone = normalizePhoneForApi(phone);
    setLoading(true);
    setError('');
    conversionObsFormSubmit();
    const type = requestTypeProp ?? inferRequestType(source);
    const commentPayload =
      [
        comment.trim(),
        source && source !== 'lead_form' ? `Источник формы: ${source}` : '',
        contextFooter?.trim(),
      ]
        .filter(Boolean)
        .join('\n\n') || undefined;
    try {
      const res = await apiPost<{
        id?: number;
        buyerToken?: string;
        duplicateWarning?: { messageRu: string };
      }>('/requests', {
        name: name.trim(),
        phone: normalizedPhone,
        type,
        comment: commentPayload,
        sourceUrl: cleanSourceUrl(),
        ...(blockId != null ? { blockId } : {}),
        ...(listingId != null ? { listingId } : {}),
        ...consentPayload(),
        ...readUtm(),
        website: honeypot || undefined,
      });
      if (res?.buyerToken) {
        persistBuyerToken(res.buyerToken, res.id);
      }
      void queryClient.invalidateQueries({ queryKey: ['requests', 'me'] });
      conversionObsFormSuccess();
      reachGoal('lead_submit', { source: source || 'lead_form', type });
      setDuplicateNote(res?.duplicateWarning?.messageRu ?? null);
      setSubmitted(true);
      onSuccess?.();
    } catch (err) {
      let msg = 'Не удалось отправить заявку. Проверьте интернет и попробуйте ещё раз или позвоните нам.';
      if (err instanceof ApiError) {
        try {
          const j = JSON.parse(err.message) as { message?: string | string[] };
          // class-validator отдаёт массив — показываем первую понятную причину
          const m = Array.isArray(j?.message) ? j.message.find((x) => /[а-яё]/i.test(x)) ?? j.message[0] : j?.message;
          if (m) msg = m;
        } catch {
          if (err.message) msg = err.message;
        }
      }
      setError(msg);
      conversionObsFormError();
    } finally {
      setLoading(false);
    }
  };

  const shell = (inner: ReactNode) =>
    embedded ? (
      <div className={className}>{inner}</div>
    ) : (
      <div className={cn('rounded-card border border-border bg-card p-5 sm:p-7', className)}>{inner}</div>
    );

  if (submitted) {
    return shell(
      <div role="status" className="py-1 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-300">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-primary/10 text-primary" aria-hidden>
          <Check className="h-5 w-5" strokeWidth={2.5} />
        </span>
        <p className="mt-3 text-lg font-semibold leading-snug">Заявка отправлена</p>
        <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground">
          Менеджер перезвонит на <span className="whitespace-nowrap text-foreground">{phone}</span> в рабочее время.
        </p>
        {duplicateNote ? <p className="mt-3 text-sm text-warning">{duplicateNote}</p> : null}
        {onDone ? (
          <Button type="button" variant="secondary" className="mt-5 w-full" onClick={onDone}>
            Закрыть
          </Button>
        ) : null}
      </div>,
    );
  }

  const fieldError = (id: string, text?: string) =>
    text ? (
      <p id={id} className="mt-1.5 text-[13px] text-destructive">
        {text}
      </p>
    ) : null;

  return shell(
    <>
      {title ? <h3 className="mb-4 text-lg font-semibold leading-snug">{title}</h3> : null}
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {/* Ловушка для ботов: человеку не видна и не попадает в фокус */}
        <input
          type="text"
          name="website"
          value={honeypot}
          onChange={(e) => setHoneypot(e.target.value)}
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          className="absolute left-[-9999px] h-px w-px overflow-hidden opacity-0"
        />
        <div>
          <Label htmlFor={ids.name} className="mb-1.5 block text-[13px] font-medium text-muted-foreground">
            Имя
          </Label>
          <Input
            ref={nameRef}
            id={ids.name}
            autoComplete="name"
            maxLength={100}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (fieldErrors.name) setFieldErrors((f) => ({ ...f, name: undefined }));
            }}
            required
            aria-invalid={fieldErrors.name ? true : undefined}
            aria-describedby={fieldErrors.name ? ids.nameError : undefined}
            className={cn('h-12 sm:h-11', fieldErrors.name && 'border-destructive')}
          />
          {fieldError(ids.nameError, fieldErrors.name)}
        </div>
        <div>
          <Label htmlFor={ids.phone} className="mb-1.5 block text-[13px] font-medium text-muted-foreground">
            Телефон
          </Label>
          <Input
            ref={phoneRef}
            id={ids.phone}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => {
              setPhone(formatPhoneMask(e.target.value));
              if (fieldErrors.phone) setFieldErrors((f) => ({ ...f, phone: undefined }));
            }}
            required
            aria-invalid={fieldErrors.phone ? true : undefined}
            aria-describedby={fieldErrors.phone ? ids.phoneError : undefined}
            className={cn('h-12 tabular-nums sm:h-11', fieldErrors.phone && 'border-destructive')}
          />
          {fieldError(ids.phoneError, fieldErrors.phone)}
        </div>
        {hideComment ? null : commentOpen ? (
          <div className="motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">
            <Label htmlFor={ids.comment} className="mb-1.5 block text-[13px] font-medium text-muted-foreground">
              Комментарий
            </Label>
            <Textarea
              id={ids.comment}
              autoFocus
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={3}
              maxLength={1000}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setCommentOpen(true)}
            className="-my-1 inline-flex min-h-[32px] items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <Plus className="h-4 w-4" aria-hidden />
            Добавить комментарий
          </button>
        )}
        <PrivacyConsent
          checked={consentAccepted}
          onCheckedChange={(next) => {
            setConsentAccepted(next);
            if (next) setConsentError(null);
          }}
          error={consentError}
        />
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <Button type="submit" className="h-12 w-full" aria-busy={loading || undefined}>
          {loading ? (
            <>
              <Loader2 className="animate-spin" aria-hidden />
              Отправляем…
            </>
          ) : (
            submitLabel ?? 'Отправить заявку'
          )}
        </Button>
        <ResponsivenessHint compact className="justify-center" />
      </form>
    </>,
  );
};

export default LeadForm;
