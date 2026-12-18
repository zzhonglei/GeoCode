import React from 'react';

import { SETTINGS_DESCRIPTION_CLASS } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { openInSkillStore } from './skillStore';
import { skillStoreText } from './skillStoreText';

// A skill the store installed shows on the Skills page read only, as the store's: its switch works there, but it is
// updated and uninstalled in the store. The shell server marks it (store in GET /api/config/skills) and refuses writes
// to its files.

/** The skill page's description for a store skill, in place of where its file lives. */
export const StoreSkillNote: React.FC<{ name: string }> = ({ name }) => {
  const { locale } = useI18n();
  const text = skillStoreText(locale).skillsPage;
  return (
    <p className={SETTINGS_DESCRIPTION_CLASS}>
      {text.note}
      {' · '}
      <button type="button" className="text-[var(--primary-text)] hover:underline" onClick={() => openInSkillStore(name)}>{text.manage}</button>
    </p>
  );
};

/** Beside the skill's name in the list, as upstream marks a skill switched off. */
export const StoreSkillTag: React.FC = () => {
  const { locale } = useI18n();
  return <span className="typography-micro shrink-0 text-muted-foreground">{skillStoreText(locale).skillsPage.tag}</span>;
};

/** The list menu's Delete, for a store skill: it opens the skill in the store, which uninstalls it. */
export const StoreUninstallLabel: React.FC = () => {
  const { locale } = useI18n();
  return <>{skillStoreText(locale).skillsPage.uninstall}</>;
};
