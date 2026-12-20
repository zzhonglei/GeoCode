import React from 'react';

import { SimpleMarkdownRenderer } from '@/components/chat/MarkdownRenderer';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { openSkillSettings } from '@/components/sections/skills/openSkillSettings';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SETTINGS_DESCRIPTION_CLASS } from '@/components/sections/shared/SettingsSection';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useI18n, type Locale } from '@/lib/i18n';
import { formatFileSize } from '@/lib/fileSize';
import { cn } from '@/lib/utils';
import { installSkill, isDownloading, percentOf, shownOf, uninstallSkill, useSkillViews, type SkillState, type SkillView } from './skillStates';
import { readmeKey, useSkillStore, type Readme } from './skillStore';
import { skillStoreText, type SkillStoreText } from './skillStoreText';

// Swapped content fades in where the old stood; nothing around it moves.
const ENTER = 'animate-in fade-in duration-200 motion-reduce:animate-none';

const size = (bytes: number) => formatFileSize(bytes) || '0 B';

// What the main button offers in each state, beside Uninstall. A change under way or a done one only shows itself.
type Offer = { label: keyof SkillStoreText['button']; icon?: IconName; spin?: boolean; acts: boolean; tinted: boolean };

const OFFERS = {
  available: { label: 'install', acts: true, tinted: true },
  unreachable: { label: 'install', acts: false, tinted: true },
  installing: { label: 'installing', icon: 'loader-4', spin: true, acts: false, tinted: true },
  updating: { label: 'updating', icon: 'loader-4', spin: true, acts: false, tinted: true },
  uninstalling: { label: 'installed', icon: 'check', acts: false, tinted: false },
  installed: { label: 'installed', icon: 'check', acts: false, tinted: false },
  updatable: { label: 'update', acts: true, tinted: true },
  off: { label: 'installed', icon: 'check', acts: false, tinted: false },
  deprecated: { label: 'installed', icon: 'check', acts: false, tinted: false },
  removed: { label: 'removed', acts: false, tinted: false },
  gone: { label: 'gone', acts: false, tinted: false },
  failed: { label: 'install', acts: true, tinted: true },
} satisfies Record<SkillState, Offer>;

const TONES = {
  muted: 'text-muted-foreground',
  primary: 'text-[var(--primary-text)]',
  success: 'text-[var(--status-success)]',
  info: 'text-[var(--status-info)]',
  warning: 'text-[var(--status-warning)]',
  error: 'text-[var(--status-error)]',
};

/** What the status bar shows of a skill: an icon and two lines of text. */
type Status = { icon: IconName; tone: string; spin?: boolean; lines: readonly [string, string] };

const statusOf = (view: SkillView, text: SkillStoreText, offline: boolean): Status => {
  const { skill, progress } = view;
  const downloaded = text.progress(size(progress?.done ?? 0), size(progress?.total ?? skill.size));
  const installed = skill.installedVersion ?? '';
  switch (view.state) {
    case 'available': return { icon: 'download', tone: TONES.muted, lines: text.status.available(size(skill.size)) };
    case 'unreachable': return { icon: 'cloud-off', tone: TONES.warning, lines: text.status.unreachable };
    case 'installing': return { icon: 'loader-4', tone: TONES.primary, spin: true, lines: text.status.installing(downloaded) };
    case 'updating': return { icon: 'loader-4', tone: TONES.primary, spin: true, lines: text.status.updating(skill.version, downloaded) };
    case 'uninstalling': return { icon: 'loader-4', tone: TONES.muted, spin: true, lines: text.status.uninstalling };
    case 'installed': return { icon: 'checkbox-circle', tone: TONES.success, lines: text.status.installed(installed) };
    case 'updatable': return { icon: 'arrow-up', tone: TONES.info, lines: text.status.updatable(skill.version, installed, offline) };
    case 'off': return { icon: 'pause', tone: TONES.muted, lines: text.status.off(installed) };
    case 'deprecated': return { icon: 'alert', tone: TONES.warning, lines: text.status.deprecated(installed) };
    case 'removed': return { icon: 'alert', tone: TONES.warning, lines: text.status.removed(installed) };
    case 'gone': return { icon: 'close', tone: TONES.muted, lines: text.status.gone };
    case 'failed': return { icon: 'error-warning', tone: TONES.error, lines: [text.status.failed[view.failure?.change ?? 'install'], view.failure?.message ?? ''] };
  }
};

const StatusBar: React.FC<{ view: SkillView; text: SkillStoreText; offline: boolean }> = ({ view, text, offline }) => {
  const status = statusOf(view, text, offline);
  const busy = isDownloading(view);
  return (
    <div className="oc-tile relative flex h-[3.5rem] items-center overflow-hidden rounded-lg px-3.5">
      <div key={view.state} className={cn('flex min-w-0 flex-1 items-center gap-3', ENTER)}>
        <Icon name={status.icon} className={cn('size-[1.125rem] shrink-0', status.tone, status.spin && 'animate-spin motion-reduce:animate-none')} />
        <div className="min-w-0 flex-1">
          <div className="typography-ui-label truncate font-medium text-foreground">{status.lines[0]}</div>
          <div className="typography-micro truncate tabular-nums text-muted-foreground">{status.lines[1]}</div>
        </div>
        {view.state === 'off' ? (
          <Button size="xs" variant="outline" className="shrink-0" onClick={() => openSkillSettings(view.skill.id)}>{text.status.turnOn}</Button>
        ) : null}
      </div>
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-[3px]">
        <span
          className="block h-full bg-[var(--primary-base)] transition-[width,opacity] duration-150 ease-out"
          style={{ width: `${busy ? percentOf(view) : 0}%`, opacity: busy ? 1 : 0 }}
        />
      </span>
    </div>
  );
};

// Images standing alone in a paragraph, as a figure or a screenshot, take a 16:9 box while loading or failed, so what
// follows moves at most once, and their own shape once loaded, since a README's figure may be of any shape; inline ones,
// as badges, keep theirs. The failed label is upstream's, inside a link to the image when it is remote (MediaLabel in
// components/chat/markdown/MarkdownMedia.tsx); the box is the background of .oc-tile in styles/design-system.css, which
// a variant cannot apply as a class.
const README_FIGURES = [
  '[&_p>img:only-child]:block [&_p>img:only-child]:aspect-[auto_16/9] [&_p>img:only-child]:w-full [&_p>img:only-child]:rounded-lg',
  '[&_p>img:only-child]:object-contain [&_p>img:only-child]:bg-[color-mix(in_srgb,var(--foreground)_var(--oc-tile-tone),transparent)]',
  '[&_p>[data-oc-media-state=failed]:only-child]:flex [&_p>[data-oc-media-state=failed]:only-child]:aspect-video',
  '[&_p>[data-oc-media-state=failed]:only-child]:w-full [&_p>[data-oc-media-state=failed]:only-child]:items-center',
  '[&_p>[data-oc-media-state=failed]:only-child]:justify-center [&_p>[data-oc-media-state=failed]:only-child]:rounded-lg',
  '[&_p>[data-oc-media-state=failed]:only-child]:bg-[color-mix(in_srgb,var(--foreground)_var(--oc-tile-tone),transparent)]',
  '[&_p>a:only-child>[data-oc-media-state=failed]]:flex [&_p>a:only-child>[data-oc-media-state=failed]]:aspect-video',
  '[&_p>a:only-child>[data-oc-media-state=failed]]:w-full [&_p>a:only-child>[data-oc-media-state=failed]]:items-center',
  '[&_p>a:only-child>[data-oc-media-state=failed]]:justify-center [&_p>a:only-child>[data-oc-media-state=failed]]:rounded-lg',
  '[&_p>a:only-child>[data-oc-media-state=failed]]:bg-[color-mix(in_srgb,var(--foreground)_var(--oc-tile-tone),transparent)]',
].join(' ');

const readmeBody = (readme: Readme | undefined) => {
  if (!readme?.read) return readme?.checking === false ? 'failed' : 'loading';
  return readme.file ? 'shown' : 'none';
};

const ReadmeSection: React.FC<{ view: SkillView; text: SkillStoreText; locale: Locale }> = ({ view, text, locale }) => {
  const { skill } = view;
  const readme = useSkillStore((state) => state.readmes[readmeKey(skill.id, locale)]);
  const loadReadme = useSkillStore((state) => state.loadReadme);
  const body = readmeBody(readme);
  const file = readme?.read ? readme.file : null;
  return (
    <section className="border-t border-[var(--interactive-border)] pt-4">
      {body === 'loading' ? (
        <div className="flex flex-col gap-2.5 pt-1" aria-busy>
          <div className="oc-tile h-[1.125rem] w-2/5 rounded" />
          <div className="oc-tile h-[0.75rem] w-11/12 rounded" />
          <div className="oc-tile h-[0.75rem] w-5/6 rounded" />
          <div className="oc-tile h-[0.75rem] w-3/5 rounded" />
        </div>
      ) : body === 'failed' ? (
        <div className={cn('typography-meta flex items-center gap-3 text-muted-foreground', ENTER)}>
          {text.readme.failed}
          <Button size="xs" variant="outline" onClick={() => loadReadme(skill.id, locale)}>{text.retry}</Button>
        </div>
      ) : body === 'none' ? (
        <div className={cn('typography-meta text-muted-foreground', ENTER)}>
          {skill.sourceUrl ? (
            <>
              {text.readme.noneWithSource}{' '}
              <a className="text-[var(--primary-text)] hover:underline" href={skill.sourceUrl} target="_blank" rel="noreferrer">{text.readme.source}</a>
            </>
          ) : text.readme.none}
        </div>
      ) : (
        <div key={`${file}:${readme?.markdown?.length ?? 0}`} className={cn(README_FIGURES, ENTER)}>
          {/* allowRawHtml also puts the renderer in its document mode, the one that loads remote images (MarkdownRendererImpl.tsx). */}
          <SimpleMarkdownRenderer content={readme?.markdown ?? ''} className="typography-markdown-body" enableFileReferences={false} allowRawHtml />
        </div>
      )}
    </section>
  );
};

const SkillDetail: React.FC<{ view: SkillView; text: SkillStoreText; locale: Locale; offline: boolean }> = ({ view, text, locale, offline }) => {
  const { skill, state, offer, shadowed } = view;
  const [confirming, setConfirming] = React.useState(false);
  const loadReadme = useSkillStore((store) => store.loadReadme);
  React.useEffect(() => {
    loadReadme(skill.id, locale);
  }, [loadReadme, skill.id, locale]);

  const action: Offer = OFFERS[offer];
  const changing = state === 'installing' || state === 'updating' || state === 'uninstalling';
  const uninstallable = Boolean(skill.installedVersion) && offer !== 'gone';
  const pills = skill.removed ? [] : [
    text.pill.author(skill.author),
    text.pill.version(skill.version),
    text.pill.size(size(skill.size)),
    text.pill.downloads(skill.downloadCount),
    text.pill.license(skill.license),
  ];
  // The skill's page: its README on GitHub, or else the repository it was taken from, which GeoCode-Release's
  // validate-skill.mjs checks is an http(s) URL.
  const readmePage = useSkillStore((store) => store.readmes[readmeKey(skill.id, locale)]?.page);
  const page = skill.removed ? null : readmePage ?? skill.sourceUrl ?? null;
  const host = page ? new URL(page).hostname.replace(/^www\./, '') : '';

  return (
    <SettingsPageLayout
      title={skill.displayName}
      // Two lines, however long the description, or none: what is below stays put from skill to skill.
      description={<p className={cn(SETTINGS_DESCRIPTION_CLASS, 'line-clamp-2 h-[2.34375rem]')} title={skill.description || undefined}>{skill.description}</p>}
      headerEnd={(
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className={cn('w-[5.5rem] transition-opacity duration-150', !uninstallable && 'invisible opacity-0')}
            disabled={!uninstallable || changing}
            onClick={() => setConfirming(true)}
          >
            {text.button.uninstall}
          </Button>
          <Button
            size="sm"
            variant={action.tinted ? 'default' : 'chip'}
            className="w-[7.5rem]"
            disabled={!action.acts || changing || offline}
            onClick={() => void installSkill(skill, text)}
          >
            <span key={offer} className={cn('inline-flex items-center gap-1.5', ENTER)}>
              {action.icon ? <Icon name={action.icon} className={cn('size-3.5', action.spin && 'animate-spin motion-reduce:animate-none')} /> : null}
              {text.button[action.label]}
            </span>
          </Button>
        </div>
      )}
    >
      <div className="flex flex-col gap-4">
        <StatusBar view={view} text={text} offline={offline} />
        {pills.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {pills.map((pill) => <span key={pill} className="oc-tile typography-micro rounded-[5px] px-2 py-0.5 text-muted-foreground">{pill}</span>)}
            {page ? (
              <a
                key={page}
                href={page}
                target="_blank"
                rel="noreferrer"
                className={cn('oc-tile typography-micro inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-muted-foreground hover:text-foreground', ENTER)}
              >
                {host === 'github.com' ? 'GitHub' : host}
                <Icon name="external-link" className="size-3" />
              </a>
            ) : null}
          </div>
        ) : null}
        {shadowed ? (
          <div className="typography-meta rounded-lg bg-[color-mix(in_srgb,var(--status-warning)_10%,transparent)] px-3 py-2.5">
            <div className="font-medium text-[var(--status-warning)]">{text.shadowed.title}</div>
            <div className="text-foreground">
              {text.shadowed.body(skill.id)}{' '}
              <button type="button" className="text-[var(--primary-text)] hover:underline" onClick={() => openSkillSettings(skill.id)}>{text.shadowed.link}</button>
            </div>
          </div>
        ) : null}
        <ReadmeSection view={view} text={text} locale={locale} />
      </div>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{text.confirm.title(skill.displayName)}</DialogTitle>
            <DialogDescription>{skill.removed ? text.confirm.removedBody : text.confirm.body}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>{text.confirm.cancel}</Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                setConfirming(false);
                void uninstallSkill(skill, text);
              }}
            >
              {text.confirm.uninstall}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsPageLayout>
  );
};

/** The selected skill of the store's list (SkillStoreSidebar.tsx), with install, update and uninstall. */
export const SkillStorePage: React.FC = () => {
  const { locale, t } = useI18n();
  const text = skillStoreText(locale);
  const views = useSkillViews();
  const selected = useSkillStore((state) => state.selected);
  const offline = useSkillStore((state) => state.unreachable);
  const view = shownOf(views, selected);
  // Nothing to show until the list comes, or while the store cannot be reached and was never read; the list says which.
  if (!view) return <SettingsPageLayout title={t('settings.page.skillsCatalog.title')} namedBySidebar>{null}</SettingsPageLayout>;
  return <SkillDetail view={view} text={text} locale={locale} offline={offline} />;
};
