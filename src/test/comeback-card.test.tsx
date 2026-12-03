// Ekran powrotu na „Dzisiaj" (etap 5 budowy v3): karta powitania po przerwie.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ComebackCard } from '@/components/ComebackCard';

vi.mock('@/contexts/LanguageContext', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string | number>) =>
      (params ? `${key}:${Object.values(params).join(',')}` : key),
    lang: 'pl',
  }),
}));

const renderCard = (props: Partial<Parameters<typeof ComebackCard>[0]> = {}) => {
  const handlers = { onStartLighter: vi.fn(), onKeepPlan: vi.fn(), onFollowUp: vi.fn() };
  render(<ComebackCard daysAway={9} nextDayLabel="Piątek" {...handlers} {...props} />);
  return handlers;
};

describe('ComebackCard', () => {
  it('wita liczbą dni i proponuje lżejszy start w dniu najbliższej sesji', () => {
    const handlers = renderCard();
    expect(screen.getByText('comeback.eyebrow:9')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'comeback.startLighterDay:Piątek' }));
    expect(handlers.onStartLighter).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'comeback.keepPlan' }));
    expect(handlers.onKeepPlan).toHaveBeenCalledTimes(1);
  });

  it('bez najbliższej sesji przycisk nie zgaduje dnia', () => {
    renderCard({ nextDayLabel: null });
    expect(screen.getByRole('button', { name: 'comeback.startLighter' })).toBeInTheDocument();
  });

  it('w trakcie zapisu przycisk lżejszego startu jest wyłączony', () => {
    renderCard({ busy: true });
    expect(screen.getByTestId('comeback-start-lighter')).toBeDisabled();
  });

  it('powód jest opcjonalny: bez wyboru nie ma podpowiedzi, wybór pokazuje pasującą zmianę', () => {
    const handlers = renderCard();
    expect(screen.queryByTestId('comeback-follow-up')).toBeNull();

    const cases = [
      ['time', 'comeback.follow.fewerDays', 'changePlan'],
      ['illness', 'comeback.follow.reducedMode', 'reducedMode'],
      ['travel', 'comeback.follow.vacation', 'vacation'],
      ['injury', 'comeback.follow.reducedMode', 'reducedMode'],
      ['tooHard', 'comeback.follow.changePlan', 'changePlan'],
    ] as const;
    for (const [reason, label, action] of cases) {
      const chip = screen.getByTestId(`comeback-reason-${reason}`);
      fireEvent.click(chip);
      expect(chip).toHaveAttribute('aria-pressed', 'true');
      const followUp = screen.getByTestId('comeback-follow-up');
      expect(followUp).toHaveTextContent(label);
      fireEvent.click(followUp);
      expect(handlers.onFollowUp).toHaveBeenLastCalledWith(action);
    }

    // Drugie dotknięcie tego samego powodu cofa wybór.
    fireEvent.click(screen.getByTestId('comeback-reason-tooHard'));
    expect(screen.queryByTestId('comeback-follow-up')).toBeNull();
  });

  it('„Mam przerwę" prowadzi do urlopu, a przyciski mają pole dotyku 44 px', () => {
    const handlers = renderCard();
    fireEvent.click(screen.getByTestId('comeback-vacation'));
    expect(handlers.onFollowUp).toHaveBeenCalledWith('vacation');
    for (const button of screen.getAllByRole('button')) {
      expect(button.className, button.textContent ?? '').toMatch(/(^|\s)(min-h-1[12]|h-11)(\s|$)/);
    }
  });
});
