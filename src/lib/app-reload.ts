import { preserveFirestoreCrashDraft } from '@/lib/firestore-crash-guard';

// Ręczny restart z ekranu błędu: najpierw zabezpiecz szkic treningu (ta sama
// ścieżka co automatyczny reload crash-guarda), potem pełne przeładowanie,
// które stawia od nowa zawieszonego klienta Firestore.
export const reloadAppPreservingDrafts = (): void => {
  preserveFirestoreCrashDraft();
  window.location.reload();
};
