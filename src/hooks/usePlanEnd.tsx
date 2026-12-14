import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useTranslation } from '@/contexts/LanguageContext';
import { useToast } from '@/hooks/use-toast';
import { endPlan, type EndPlanDeps } from '@/lib/cycle-actions';
import { buildPlanEventEmitter } from '@/lib/user-events';
import { workoutDraftDb } from '@/lib/workout-draft-db';

// Plan i Cykle używają tego samego potwierdzenia, archiwizacji i ochrony szkiców.
export function usePlanEnd(deps: EndPlanDeps & { recordsReady: boolean }) {
  const { t, lang } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [request, setRequest] = useState<{ chooseNew: boolean; start: string | null } | null>(null);
  const [isEndingPlan, setIsEndingPlan] = useState(false);
  const saving = useRef(false);

  const canClosePlan = async () => {
    // Szybki trening może być nowszy niż otwarta sesja z planu.
    const drafts = await workoutDraftDb.listDrafts(deps.uid);
    if (drafts.some(d => !d.completedLocally && deps.currentPlan.some(day => day.id === d.dayId))) {
      toast({ title: t('cycles.endPlanDraftBlocked'), variant: 'destructive' });
      return false;
    }
    return true;
  };

  const askToEnd = async (chooseNew: boolean) => {
    if (!saving.current && await canClosePlan()) setRequest({ chooseNew, start: deps.planStartDate });
  };

  const confirm = async () => {
    if (!request || saving.current) return;
    saving.current = true;
    setIsEndingPlan(true);
    try {
      if (!await canClosePlan()) return;
      if (!deps.recordsReady) {
        toast({ title: t('cycles.endPlanRetry'), variant: 'destructive' });
        return;
      }
      if (request.start !== deps.planStartDate) throw new Error('plan-changed');
      const result = await endPlan({ chooseNew: request.chooseNew }, {
        ...deps, lang, emitPlanEvent: buildPlanEventEmitter(deps.uid),
      });
      if (!result.success) throw new Error('end-plan-failed');
      toast({ title: t('cycles.endPlanDone') });
      if (request.chooseNew) {
        navigate(result.archivedCycleId ? `/new-plan?fromCycle=${result.archivedCycleId}` : '/new-plan');
      }
    } catch {
      toast({ title: t('cycles.endPlanFailed'), variant: 'destructive' });
    } finally {
      saving.current = false;
      setIsEndingPlan(false);
    }
  };

  const endPlanDialog = (
    <ConfirmDialog
      open={request !== null}
      onOpenChange={open => { if (!open) setRequest(null); }}
      title={t('cycles.endPlanConfirmTitle')}
      description={t(request?.chooseNew ? 'cycles.endPlanNewConfirmDesc' : 'cycles.endPlanConfirmDesc')}
      confirmLabel={t(request?.chooseNew ? 'cycles.endPlanConfirmAction' : 'cycles.endPlan')}
      onConfirm={() => { void confirm(); }}
    />
  );
  return { askToEnd, isEndingPlan, endPlanDialog, canClosePlan };
}
