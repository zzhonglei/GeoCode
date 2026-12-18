import { useShallow } from 'zustand/react/shallow';

import { toast } from '@/components/ui';
import { useSettingsDirectory } from '@/hooks/useSettingsDirectory';
import { getSkillSwitchState } from '@/stores/skillSwitch';
import { selectSkillPoliciesForDirectory, selectSkillsForDirectory, useSkillsStore } from '@/stores/useSkillsStore';
import { useSkillStore, type Change, type Progress, type StoreSkill } from './skillStore';
import type { SkillStoreText } from './skillStoreText';

export type SkillState =
  | 'available'
  | 'unreachable'
  | 'installing'
  | 'updating'
  | 'uninstalling'
  | 'installed'
  | 'updatable'
  | 'off'
  | 'deprecated'
  | 'removed'
  | 'gone'
  | 'failed';

export type SkillView = {
  skill: StoreSkill;
  /** What the page says of the skill. */
  state: SkillState;
  /** The same, leaving out a failure: what its buttons offer, as a failed change is tried again by the same button. */
  offer: SkillState;
  /** A skill of the user's own with the same name, which the kernel reads in its place. */
  shadowed: boolean;
  progress: Progress | undefined;
  failure: { change: Change; message: string } | undefined;
};

const CHANGE_STATES = { install: 'installing', update: 'updating', uninstall: 'uninstalling' } satisfies Record<Change, SkillState>;

const stateOf = (skill: StoreSkill, { change, gone, failed, off, offline }: {
  change: Change | undefined;
  gone: boolean;
  failed: boolean;
  off: boolean;
  offline: boolean;
}): SkillState => {
  if (change) return CHANGE_STATES[change];
  // The store lists a removed or deprecated skill only while it is installed, so one not installed was just uninstalled.
  if (gone || (!skill.installedVersion && (skill.removed || skill.deprecated))) return 'gone';
  if (failed) return 'failed';
  if (skill.removed) return 'removed';
  if (!skill.installedVersion) return offline ? 'unreachable' : 'available';
  if (skill.installedVersion !== skill.version) return 'updatable';
  if (skill.deprecated) return 'deprecated';
  return off ? 'off' : 'installed';
};


/**
 * Each listed skill with what the page shows of it. Whether it is switched off, and whether a skill of the user's own
 * takes its name, come from the Skills page's data for the project the settings are for, which SettingsView.tsx loads
 * as this page opens.
 */
export const useSkillViews = (): SkillView[] => {
  const directory = useSettingsDirectory();
  const listed = useSkillsStore((state) => selectSkillsForDirectory(state, directory));
  const policies = useSkillsStore((state) => selectSkillPoliciesForDirectory(state, directory));
  const { skills, gone, changes, failures, progress, unreachable } = useSkillStore(useShallow((state) => ({
    skills: state.skills,
    gone: state.gone,
    changes: state.changes,
    failures: state.failures,
    progress: state.progress,
    unreachable: state.unreachable,
  })));
  return skills.map((skill) => {
    const facts = {
      change: changes[skill.id],
      gone: gone.includes(skill.id),
      off: policies ? !getSkillSwitchState(policies, skill.id).enabled : false,
      offline: unreachable,
    };
    return {
      skill,
      state: stateOf(skill, { ...facts, failed: Boolean(failures[skill.id]) }),
      offer: stateOf(skill, { ...facts, failed: false }),
      // The Skills page's list has the store's skill under its name, marked as the store's, unless the user's own takes it.
      shadowed: listed.some((other) => other.name === skill.id && !other.store),
      progress: progress[skill.id],
      failure: failures[skill.id],
    };
  });
};

/** The skill the page shows: the one picked, or the first until one is. The list highlights the same. */
export const shownOf = (views: readonly SkillView[], selected: string | null) =>
  views.find((view) => view.skill.id === selected) ?? views[0];

export const isDownloading = (view: SkillView) => view.state === 'installing' || view.state === 'updating';

export const percentOf = (view: SkillView) =>
  view.progress && view.progress.total > 0 ? Math.min(100, (view.progress.done / view.progress.total) * 100) : 0;

// Told in a toast as well as on the skill's page, which may not be the one showing when it ends.
export const installSkill = async (skill: StoreSkill, text: SkillStoreText) => {
  const change = skill.installedVersion ? 'update' : 'install';
  if (await useSkillStore.getState().install(skill.id)) {
    toast.success(change === 'update' ? text.toast.updated(skill.displayName, skill.version) : text.toast.installed(skill.displayName));
  } else {
    toast.error(text.status.failed[change]);
  }
};

export const uninstallSkill = async (skill: StoreSkill, text: SkillStoreText) => {
  if (await useSkillStore.getState().uninstall(skill.id)) toast.success(text.toast.uninstalled(skill.displayName));
  else toast.error(text.status.failed.uninstall);
};
