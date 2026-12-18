import React from 'react';
import { useShallow } from 'zustand/react/shallow';

import { Icon } from '@/components/icon/Icon';
import { SETTINGS_SECTION_TITLE_CLASS } from '@/components/sections/shared/SettingsSection';
import { Button } from '@/components/ui/button';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { installSkill, isDownloading, percentOf, shownOf, useSkillViews, type SkillState, type SkillView } from './skillStates';
import { useSkillStore } from './skillStore';
import { skillStoreText, type SkillStoreText } from './skillStoreText';

// A row's status, in a tone only where it asks for attention; none for a skill simply on offer.
type Badge = { badge: keyof SkillStoreText['badge']; tone: string };

const BADGES = {
  available: null,
  unreachable: null,
  installing: { badge: 'installing', tone: 'text-[var(--primary-text)]' },
  updating: { badge: 'updating', tone: 'text-[var(--primary-text)]' },
  uninstalling: { badge: 'uninstalling', tone: 'text-muted-foreground' },
  installed: { badge: 'installed', tone: 'text-muted-foreground' },
  updatable: { badge: 'updatable', tone: 'text-[var(--status-info)]' },
  off: { badge: 'off', tone: 'text-muted-foreground' },
  deprecated: { badge: 'deprecated', tone: 'text-[var(--status-warning)]' },
  removed: { badge: 'removed', tone: 'text-[var(--status-warning)]' },
  gone: { badge: 'gone', tone: 'text-muted-foreground' },
  failed: { badge: 'failed', tone: 'text-[var(--status-error)]' },
} satisfies Record<SkillState, Badge | null>;

const initialOf = (name: string) => (name.match(/[A-Za-z0-9]/)?.[0] ?? name.charAt(0)).toUpperCase();

const SkillRow: React.FC<{ view: SkillView; text: SkillStoreText; selected: boolean; onSelect: () => void }> = ({ view, text, selected, onSelect }) => {
  const { skill, state, shadowed } = view;
  const entry = BADGES[state];
  const badge = shadowed && (state === 'available' || state === 'installed')
    ? { label: text.badge.shadowed, tone: 'text-[var(--status-warning)]' }
    : entry && { label: text.badge[entry.badge], tone: entry.tone };
  const busy = isDownloading(view);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        'relative flex h-[4.5rem] w-full items-center gap-2.5 overflow-hidden rounded-md px-2 text-start transition-colors duration-200',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selected ? 'oc-selected' : 'hover:bg-interactive-hover',
      )}
    >
      <span aria-hidden className="oc-tile flex size-[2.25rem] shrink-0 items-center justify-center rounded-md typography-ui-label font-semibold text-muted-foreground">
        {initialOf(skill.displayName)}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="typography-ui-label truncate text-foreground">{skill.displayName}</span>
        {/* The status takes its fixed place from the description, which is cut short anyway, not from the line below. */}
        <span className="typography-micro flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{skill.description}</span>
          <span
            key={badge?.label ?? ''}
            className={cn('w-[4.5rem] shrink-0 truncate text-end animate-in fade-in duration-200 motion-reduce:animate-none', badge?.tone)}
          >
            {badge?.label}
          </span>
        </span>
        <span className="typography-micro truncate tabular-nums text-muted-foreground">
          {skill.removed ? skill.installedVersion : `${skill.author} · ${text.pill.downloads(skill.downloadCount)}`}
        </span>
      </span>
      <span aria-hidden className="absolute inset-x-2 bottom-1 h-[2px]">
        <span
          className="block h-full rounded-full bg-[var(--primary-base)] transition-[width,opacity] duration-150 ease-out"
          style={{ width: `${busy ? percentOf(view) : 0}%`, opacity: busy ? 1 : 0 }}
        />
      </span>
    </button>
  );
};

/**
 * The store's skills, beside the selected one's page (SkillStorePage.tsx). The store is read as this column mounts,
 * the copy read last at once and the latest after, and its rows let go as it unmounts.
 */
export const SkillStoreSidebar: React.FC<{ onItemSelect?: () => void }> = ({ onItemSelect }) => {
  const { locale, t } = useI18n();
  const text = skillStoreText(locale);
  const views = useSkillViews();
  const { selected, fetchedAt, latest, checking, unreachable, select, open, close, refresh } = useSkillStore(useShallow((state) => ({
    selected: state.selected,
    fetchedAt: state.fetchedAt,
    latest: state.latest,
    checking: state.checking,
    unreachable: state.unreachable,
    select: state.select,
    open: state.open,
    close: state.close,
    refresh: state.refresh,
  })));
  React.useEffect(() => {
    open();
    return close;
  }, [open, close]);

  const shown = shownOf(views, selected);
  const updatable = views.filter((view) => view.state === 'updatable');
  // The copy read last is not given as current: until the latest comes, or fails to, the line says it is checking.
  const summary = unreachable
    ? (fetchedAt ? text.offline(new Date(fetchedAt).toLocaleDateString(locale, { month: 'long', day: 'numeric' })) : text.unreachable)
    : checking && !latest
      ? text.checking
      : text.summary(views.filter((view) => !view.skill.removed).length, updatable.length);

  return (
    <div className="flex h-full flex-col bg-background">
      <div className="border-b px-3 pt-4 pb-3">
        {/* The page's name in Settings, which geocode/brand.ts gives as the store's. */}
        <h2 className={`${SETTINGS_SECTION_TITLE_CLASS} mb-3`}>{t('settings.page.skillsCatalog.title')}</h2>
        <div className="flex h-[1.75rem] items-center justify-between gap-2">
          <span
            key={summary}
            className={cn(
              'typography-meta min-w-0 truncate tabular-nums animate-in fade-in duration-200 motion-reduce:animate-none',
              unreachable ? 'text-[var(--status-warning)]' : 'text-muted-foreground',
            )}
          >
            {summary}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="xs"
              className={cn('transition-opacity duration-150', updatable.length < 2 && 'invisible opacity-0')}
              disabled={updatable.length < 2 || unreachable}
              onClick={() => updatable.forEach((view) => void installSkill(view.skill, text))}
            >
              {text.updateAll}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="-my-1 h-7 w-7 px-0 text-muted-foreground"
              aria-label={text.refresh}
              title={text.refresh}
              disabled={checking}
              onClick={() => void refresh()}
            >
              <Icon name="refresh" className={cn('h-3.5 w-3.5', checking && 'animate-spin motion-reduce:animate-none')} />
            </Button>
          </div>
        </div>
      </div>

      <ScrollableOverlay outerClassName="flex-1 min-h-0" className="space-y-0.5 overflow-x-hidden px-3 py-2">
        {views.length === 0 && checking ? (
          Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="flex h-[4.5rem] items-center gap-2.5 px-2" aria-hidden>
              <span className="oc-tile size-[2.25rem] shrink-0 rounded-md" />
              <span className="flex flex-1 flex-col gap-1.5">
                <span className="oc-tile h-[0.75rem] w-1/2 rounded" />
                <span className="oc-tile h-[0.625rem] w-4/5 rounded" />
              </span>
            </div>
          ))
        ) : views.length === 0 && unreachable ? (
          <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <Icon name="cloud-off" className="h-8 w-8 text-muted-foreground opacity-60" />
            <Button size="sm" variant="outline" onClick={() => void refresh()}>{text.retry}</Button>
          </div>
        ) : (
          views.map((view) => (
            <SkillRow
              key={view.skill.id}
              view={view}
              text={text}
              selected={view === shown}
              onSelect={() => {
                select(view.skill.id);
                onItemSelect?.();
              }}
            />
          ))
        )}
      </ScrollableOverlay>
    </div>
  );
};
