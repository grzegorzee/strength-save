import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from '@/contexts/LanguageContext';
import type { TranslationKey } from '@/i18n';
import { cn } from '@/lib/utils';

type ProgressTabId = 'summary' | 'charts' | 'records' | 'badges' | 'history';

const TABS: ReadonlyArray<{ id: ProgressTabId; to: string; labelKey: TranslationKey; phoneOnly?: boolean }> = [
  { id: 'summary', to: '/achievements?view=analytics', labelKey: 'progress.viewSummary' },
  { id: 'charts', to: '/achievements?view=analytics&tab=charts', labelKey: 'progress.viewCharts' },
  { id: 'records', to: '/achievements?view=records', labelKey: 'progress.viewRecords' },
  { id: 'badges', to: '/achievements?view=records&section=badges', labelKey: 'progress.tile.badges' },
  // 2026-12-04 (decyzja właściciela, środkowy przycisk „Trening" w dolnym menu):
  // Historia straciła własną zakładkę i jest piątym widokiem Postępów. Tylko na
  // telefonie: boczne menu dużego ekranu dalej ma osobną pozycję Historia.
  { id: 'history', to: '/history', labelKey: 'nav.history', phoneOnly: true },
];

const TAB_BASE = 'min-h-11 flex-auto whitespace-nowrap px-0 py-2 text-[11px] font-bold uppercase tracking-normal phone:flex-1 phone:px-1 phone:tracking-[0.04em] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';
const tabClass = (selected: boolean) => selected
  ? `${TAB_BASE} border-b-2 border-primary text-foreground`
  : `${TAB_BASE} border-b-2 border-transparent text-muted-foreground`;

// X72: jeden spokojny poziom Postępów: pełne etykiety w railu z podkreśleniem
// aktywnej, bez pigułek, menu i truncate (konflikt hierarchii z dolnym menu).
// Kolumny są równe i rosną tylko wtedy, gdy słowo się nie mieści.
// 2026-12-04: pięć słów nie zawsze się mieści. Poniżej 360 px zakładki oddają
// odstępy i rail wychodzi 8 px poza margines treści, a przy powiększonym tekście
// systemowym rząd się zawija. Nigdy nie ucina Historii poza ekran.
export const ProgressHeader = ({ view }: { view: 'records' | 'analytics' | 'history' }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const analyticsTab = searchParams.get('tab');
  const recordsSection = searchParams.get('section');
  const activeTab: ProgressTabId = view === 'history'
    ? 'history'
    : view === 'records'
      ? recordsSection === 'badges' ? 'badges' : 'records'
      : analyticsTab === 'charts' || analyticsTab === 'strava' ? 'charts' : 'summary';

  return (
    <div className="-mx-2 border-b border-border/70 phone:mx-0">
      <div
        className="flex min-w-0 flex-wrap"
        role="tablist"
        aria-label={t('progress.title')}
      >
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            data-testid={`progress-view-${tab.id}`}
            data-tour={tab.id === 'history' ? 'progress-history' : undefined}
            onClick={() => navigate(tab.to, { replace: true })}
            className={cn(tabClass(activeTab === tab.id), tab.phoneOnly && 'desktop-shell:hidden')}
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </div>
    </div>
  );
};
