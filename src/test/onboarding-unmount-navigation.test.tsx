import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { UnitProvider } from '@/contexts/UnitContext';
import type { PlanWizardChoice } from '@/components/PlanWizard';

const clearDraftDeferred = vi.hoisted(() => ({
  resolve: null as null | (() => void),
}));
const clearOnboardingDraft = vi.hoisted(() =>
  vi.fn(() => new Promise<void>((resolve) => {
    clearDraftDeferred.resolve = resolve;
  })),
);
vi.mock('@/lib/onboarding-draft', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/onboarding-draft')>();
  return { ...actual, clearOnboardingDraft };
});

vi.mock('@/components/PlanBuilder', () => ({ PlanBuilder: () => null }));
vi.mock('@/components/PlanPreview', () => ({ PlanPreview: () => null }));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(() => ({})), updateDoc: vi.fn(async () => {}) }));
vi.mock('@/lib/firebase', () => ({ db: {}, functions: {} }));
vi.mock('@/contexts/UserContext', () => ({
  useCurrentUser: () => ({
    uid: 'u1',
    profile: { displayName: 'Grzegorz', photoURL: '', consents: { marketingGranted: false, marketingVersion: '1.0' } },
    mergeConfirmedConsentMirror: vi.fn(),
  }),
}));
vi.mock('@/hooks/useTrainingPlan', () => ({
  useTrainingPlan: () => ({ savePlan: vi.fn(async () => ({ success: true })) }),
}));
vi.mock('@/hooks/usePlanCycles', () => ({
  usePlanCycles: () => ({ createActiveCycle: vi.fn(async () => 'cycle-1') }),
}));
vi.mock('@/hooks/useSubscription', () => ({ useRequiresPaywall: () => false }));
vi.mock('@/lib/consents-api', () => ({ recordConsents: vi.fn(async () => {}) }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigate };
});
const completeOnboardingPlan = vi.hoisted(() => vi.fn(async (choice: PlanWizardChoice, deps: {
  markOnboardingComplete: (c: PlanWizardChoice, d: PlanWizardChoice['days'], s: string) => Promise<void>;
}) => {
  await deps.markOnboardingComplete(choice, choice.days, '2026-08-31');
  return { success: true };
}));
vi.mock('@/lib/cycle-actions', () => ({ completeOnboardingPlan }));

import Onboarding from '@/pages/Onboarding';

const withProviders = (node: React.ReactNode) => (
  <MemoryRouter>
    <LanguageProvider>
      <UnitProvider>{node}</UnitProvider>
    </LanguageProvider>
  </MemoryRouter>
);

const walkToStep6 = async () => {
  fireEvent.click(screen.getByTestId('ob-personalization-next'));
  fireEvent.click(screen.getByTestId('consent-terms'));
  fireEvent.click(screen.getByTestId('consent-privacy'));
  fireEvent.click(screen.getByTestId('consent-health'));
  fireEvent.click(screen.getByTestId('ob-legal-submit'));
  await screen.findByRole('button', { name: /Następny krok/ });
  fireEvent.click(screen.getByRole('button', { name: /Następny krok/ }));
  fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
  fireEvent.click(screen.getByRole('button', { name: /Dalej/ }));
  fireEvent.click(await screen.findByTestId('ob-match-next'));
  await screen.findByTestId('ob-start-cta');
};

describe('Onboarding unmount navigation guard', () => {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
    localStorage.setItem('app-language', 'pl');
    navigate.mockClear();
    completeOnboardingPlan.mockClear();
    clearOnboardingDraft.mockClear();
    clearDraftDeferred.resolve = null;
  });

  it('nie nadpisuje nawigacji po odmontowaniu komponentu w trakcie kończenia onboardingu', async () => {
    const view = render(withProviders(<Onboarding />));
    await walkToStep6();
    fireEvent.click(screen.getByRole('button', { name: /Zacznij budować masę/ }));
    await waitFor(() => expect(clearOnboardingDraft).toHaveBeenCalledTimes(1));

    // Symuluje odmontowanie Onboarding (UserContext przełączył już trasę przed zakończeniem czyszczenia szkicu).
    view.unmount();
    clearDraftDeferred.resolve?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(navigate).not.toHaveBeenCalled();
  });
});
