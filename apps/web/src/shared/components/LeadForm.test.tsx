import type { ComponentProps } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import LeadForm from '@/shared/components/LeadForm';
import { apiPost } from '@/lib/api';
import { PD_CONSENT_VERSION } from '@/shared/lib/privacy-consent';

vi.mock('@/lib/api', () => ({
  apiPost: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

vi.mock('@/shared/components/ResponsivenessHint', () => ({
  default: () => null,
}));

function renderLeadForm(props: Partial<ComponentProps<typeof LeadForm>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <LeadForm embedded title="" {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function fillContacts() {
  fireEvent.change(screen.getByLabelText('Имя'), { target: { value: 'Иван' } });
  fireEvent.change(screen.getByLabelText('Телефон'), { target: { value: '+7 (900) 123-45-67' } });
}

const submitButton = () => screen.getByRole('button', { name: /отправить заявку/i });

describe('LeadForm privacy consent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('consent checkbox is unchecked by default and submit without it sends nothing', async () => {
    renderLeadForm();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    fillContacts();
    fireEvent.click(submitButton());
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('shows consent error when submit attempted without checkbox', async () => {
    renderLeadForm();
    fillContacts();

    const form = submitButton().closest('form');
    expect(form).toBeTruthy();
    fireEvent.submit(form!);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/согласие на обработку персональных данных/i);
    });
  });

  it('sends consent version, no query string in sourceUrl, no honeypot value', async () => {
    vi.mocked(apiPost).mockResolvedValue({ id: 1 });
    window.history.pushState({}, '', '/catalog?phone=79001234567');
    renderLeadForm();
    fillContacts();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.submit(submitButton().closest('form')!);
    await waitFor(() => expect(apiPost).toHaveBeenCalled());
    const body = vi.mocked(apiPost).mock.calls[0][1] as Record<string, unknown>;
    expect(body.consent).toBe(true);
    expect(body.consentVersion).toBe(PD_CONSENT_VERSION);
    expect(String(body.sourceUrl)).not.toContain('?');
    expect(body.website).toBeUndefined();
  });

  it('shows field errors instead of silently ignoring empty name and short phone', async () => {
    renderLeadForm();
    fireEvent.change(screen.getByLabelText('Телефон'), { target: { value: '900123' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(submitButton());
    expect(await screen.findByText('Укажите имя')).toBeInTheDocument();
    expect(screen.getByText(/10 цифр после \+7/)).toBeInTheDocument();
    expect(screen.getByLabelText('Имя')).toHaveAttribute('aria-invalid', 'true');
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('keeps the request contract: type, source, context and comment in one field', async () => {
    vi.mocked(apiPost).mockResolvedValue({ id: 7 });
    renderLeadForm({ source: 'home:selection', requestType: 'SELECTION', contextFooter: 'Квиз: Море', blockId: 12 });
    fillContacts();
    fireEvent.click(screen.getByRole('button', { name: /добавить комментарий/i }));
    fireEvent.change(screen.getByLabelText('Комментарий'), { target: { value: 'Звонить после 18' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(submitButton());
    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(1));
    const [path, body] = vi.mocked(apiPost).mock.calls[0] as [string, Record<string, unknown>];
    expect(path).toBe('/requests');
    expect(body).toMatchObject({ name: 'Иван', phone: '+79001234567', type: 'SELECTION', blockId: 12, consent: true });
    expect(body.comment).toBe('Звонить после 18\n\nИсточник формы: home:selection\n\nКвиз: Море');
  });

  it('shows the sent state with the phone and a close button when onDone is given', async () => {
    vi.mocked(apiPost).mockResolvedValue({ id: 8 });
    const onDone = vi.fn();
    renderLeadForm({ onDone });
    fillContacts();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(submitButton());
    expect(await screen.findByText('Заявка отправлена')).toBeInTheDocument();
    expect(screen.getByText('+7 (900) 123-45-67')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    expect(onDone).toHaveBeenCalled();
  });

  it('hides the comment toggle when hideComment is set', () => {
    renderLeadForm({ hideComment: true });
    expect(screen.queryByRole('button', { name: /добавить комментарий/i })).toBeNull();
  });
});
