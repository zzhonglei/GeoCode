import React from 'react';

import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { Button } from '@/components/ui/button';
import { useI18n, type Locale } from '@/lib/i18n';
import { useSkillStore, type StoreSkill } from './skillStore';

type SkillStoreText = {
  title: string;
  description: string;
  refresh: string;
  loading: string;
  install: string;
  update: (version: string) => string;
  uninstall: string;
  installed: (version: string) => string;
  deprecated: string;
  removed: string;
  downloads: (count: number) => string;
  details: string;
};

const TEXT: Partial<Record<Locale, SkillStoreText>> & { en: SkillStoreText } = {
  en: {
    title: 'Skill Store',
    description: 'Skills from GeoCode’s skill repository. An installed skill appears under Skills, where it can be switched off.',
    refresh: 'Refresh',
    loading: 'Loading…',
    install: 'Install',
    update: (version) => `Update to ${version}`,
    uninstall: 'Uninstall',
    installed: (version) => `Installed ${version}`,
    deprecated: 'Deprecated',
    removed: 'No longer in the store',
    downloads: (count) => `${count} downloads`,
    details: 'Details',
  },
  'zh-CN': {
    title: '技能集市',
    description: '来自 GeoCode 技能仓库的技能。装好的技能出现在「技能」页,可以在那里关闭。',
    refresh: '刷新',
    loading: '正在加载…',
    install: '安装',
    update: (version) => `更新到 ${version}`,
    uninstall: '卸载',
    installed: (version) => `已安装 ${version}`,
    deprecated: '已弃用',
    removed: '已从集市下架',
    downloads: (count) => `${count} 次下载`,
    details: '详情',
  },
  'zh-TW': {
    title: '技能市集',
    description: '來自 GeoCode 技能倉庫的技能。裝好的技能出現在「技能」頁,可以在那裡關閉。',
    refresh: '重新整理',
    loading: '正在載入…',
    install: '安裝',
    update: (version) => `更新到 ${version}`,
    uninstall: '解除安裝',
    installed: (version) => `已安裝 ${version}`,
    deprecated: '已棄用',
    removed: '已從市集下架',
    downloads: (count) => `${count} 次下載`,
    details: '詳情',
  },
};

const REPOSITORY = 'https://github.com/zzhonglei/GeoCode-Release/tree/main/contributions';

/** The store, listed as the page opens and again on Refresh. */
const useStoreSkills = () => {
  const load = useSkillStore((state) => state.load);
  React.useEffect(() => { void load(); }, [load]);
  return useSkillStore();
};

const SkillRow: React.FC<{ skill: StoreSkill; text: SkillStoreText; busy: boolean }> = ({ skill, text, busy }) => {
  const install = useSkillStore((state) => state.install);
  const uninstall = useSkillStore((state) => state.uninstall);
  const installed = skill.installedVersion;
  const meta = skill.removed ? [`v${skill.version}`] : [skill.author, `v${skill.version}`, text.downloads(skill.downloadCount)];
  return (
    <div className="flex items-start gap-3 border-b border-[var(--interactive-border)] py-3 last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="typography-ui-label flex items-center gap-2 text-foreground">
          <span className="truncate">{skill.displayName}</span>
          {installed ? <span className="typography-micro text-muted-foreground">{text.installed(installed)}</span> : null}
          {skill.deprecated ? <span className="typography-micro text-[var(--status-warning)]">{text.deprecated}</span> : null}
          {skill.removed ? <span className="typography-micro text-[var(--status-warning)]">{text.removed}</span> : null}
        </div>
        <p className="typography-meta mt-0.5 text-muted-foreground">{skill.description}</p>
        <p className="typography-micro mt-1 text-muted-foreground">
          {meta.join(' · ')}
          {skill.removed ? null : (
            <>
              {' · '}
              <a className="underline" href={skill.sourceUrl ?? `${REPOSITORY}/${skill.id}`} target="_blank" rel="noreferrer">{text.details}</a>
            </>
          )}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        {installed && !skill.removed && installed !== skill.version ? (
          <Button size="sm" disabled={busy} onClick={() => void install(skill.id)}>{text.update(skill.version)}</Button>
        ) : null}
        {installed ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void uninstall(skill.id)}>{text.uninstall}</Button>
        ) : (
          <Button size="sm" disabled={busy || skill.deprecated} onClick={() => void install(skill.id)}>{text.install}</Button>
        )}
      </div>
    </div>
  );
};

/** A first draft of the store's page: the list, with install, update and uninstall. */
export const SkillStorePage: React.FC = () => {
  const { locale } = useI18n();
  const text = TEXT[locale] ?? TEXT.en;
  const { skills, failure, loading, busy, load } = useStoreSkills();
  return (
    <SettingsPageLayout
      title={text.title}
      description={text.description}
      headerEnd={<Button size="sm" variant="outline" disabled={loading} onClick={() => void load()}>{text.refresh}</Button>}
    >
      {failure ? <p className="typography-meta mb-3 text-[var(--status-error)]">{failure}</p> : null}
      {loading && skills.length === 0 ? <p className="typography-meta text-muted-foreground">{text.loading}</p> : null}
      <div>
        {skills.map((skill) => <SkillRow key={skill.id} skill={skill} text={text} busy={busy.has(skill.id)} />)}
      </div>
    </SettingsPageLayout>
  );
};
