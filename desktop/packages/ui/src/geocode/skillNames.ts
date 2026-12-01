import { useI18nStore } from '@/lib/i18n';

/**
 * The skill names the shell's closed catalog routes take (CLOSED_ROUTES in web/server/geocode/closed-surface.ts): a
 * skill of one of them is read or created at that route's path, which answers as closed. Upstream's own catalog route
 * already takes `catalog` before a skill of the name.
 */
export const RESERVED_SKILL_NAMES: ReadonlySet<string> = new Set(['catalog', 'scan', 'install']);

const TEXT = {
  en: (name: string) => `"${name}" is a name GeoCode keeps for itself. Choose another.`,
  'zh-CN': (name: string) => `「${name}」是 GeoCode 保留的名字，请换一个。`,
  'zh-TW': (name: string) => `「${name}」是 GeoCode 保留的名稱，請換一個。`,
};

/** Why a new skill may not take `name`, in the interface's language; null for any other name. */
export const reservedSkillName = (name: string): string | null => {
  if (!RESERVED_SKILL_NAMES.has(name)) return null;
  const { locale } = useI18nStore.getState();
  return (locale === 'zh-CN' || locale === 'zh-TW' ? TEXT[locale] : TEXT.en)(name);
};
