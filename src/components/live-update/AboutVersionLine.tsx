import { useTranslation } from '@/contexts/LanguageContext';

// Wersja w oknie „O aplikacji”. Sam tekst: żadnego przycisku ani ukrytego gestu
// (Apple 2.3.1(a)). Do 2026-12-03 pod wersją stał jeszcze „Kanał aktualizacji:
// produkcyjny/testowy" — właściciel słusznie uznał to za szum dla użytkownika
// (to informacja serwisowa; kanał przypisuje i widzi admin w panelu, karta
// użytkownika > Uprawnienia).
export const AboutVersionLine = ({ label }: { label: string }) => {
  const { t } = useTranslation();
  return (
    <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground" data-testid="about-version">
      {t('profile.about.version', { version: label })}
    </p>
  );
};
