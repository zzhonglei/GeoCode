import { create } from 'zustand';

/* --- GeoCode: one plain heading, not upstream's rotating lines (see useDraftHeading) ---
import { useEasterEggCopy } from '@/lib/easter-eggs/easterEggCopy';
--- /GeoCode --- */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- GeoCode: draftTitleLine is used only in the closed part of useDraftHeading
import { draftMomentAt, draftTitleLine, type DraftMoment } from '@/lib/easter-eggs/lines';
import { useI18n } from '@/lib/i18n';
import { useSessionUIStore } from '@/sync/session-ui-store';

/* --- GeoCode: unused while the rotating lines are closed (see useDraftHeading) ---
const SEED = Math.floor(Math.random() * 1000);
--- /GeoCode --- */

const useDraftVisit = create<{ visit: number; moment: DraftMoment }>(() => ({
  visit: 0,
  moment: draftMomentAt(new Date()),
}));

useSessionUIStore.subscribe((state, previous) => {
  if (!state.newSessionDraft.open || previous.newSessionDraft.open) return;
  useDraftVisit.setState(({ visit }) => ({ visit: visit + 1, moment: draftMomentAt(new Date()) }));
});

export function useDraftHeading(projectLabel: string | null): string {
  const { t } = useI18n();
  /* --- GeoCode: one plain heading, not upstream's rotating lines, which joke about writing code ---
  const copy = useEasterEggCopy();
  const visit = useDraftVisit((state) => state.visit);
  const moment = useDraftVisit((state) => state.moment);
  --- /GeoCode --- */
  if (!projectLabel) return t('chat.emptyState.draftTitle');
  return t('chat.emptyState.draftTitleWithProject', { project: projectLabel }); // GeoCode: see above
  /* --- GeoCode: see above ---
  const line = copy ? draftTitleLine(copy, moment, SEED + visit) : null;
  return line
    ? line.replace('{project}', () => projectLabel)
    : t('chat.emptyState.draftTitleWithProject', { project: projectLabel });
  --- /GeoCode --- */
}
