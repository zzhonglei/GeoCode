import React from 'react';

import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { SettingsBackButton } from '@/components/sections/shared/SettingsCards';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsSection } from '@/components/sections/shared/SettingsSection';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { openExternalUrl } from '@/lib/url';
import { cn } from '@/lib/utils';
import { BrowserLogo } from './BrowserLogo';
import { BROWSER_DOWNLOADS, browserPageText, type BrowserPageText } from './browserPageText';
import {
  configureBrowser,
  connectBrowser,
  fetchBrowserIcons,
  installBrowserExtension,
  recheckBrowser,
  useGeoStatuses,
} from './geoEngineClient';
import { CheckSteps, OverviewBackdrop, type StepMark } from './GeoDetailsParts';
import {
  BROWSER_CHANNELS,
  browserFaultOf,
  browserLightOf,
  browserStatusOf,
  type BrowserFault,
  type BrowserStatus,
} from './geoStatus';
import { LightPill } from './QgisDetails';
import { qgisText } from './qgisText';

/** The browser's colour, the interface's own accent; red where something needs doing. */
const ACCENT = 'var(--primary-base)';

/** The icon each browser found carries on this computer, read again when what is installed changes. */
const useBrowserIcons = (status: BrowserStatus | undefined) => {
  const [icons, setIcons] = React.useState<Record<string, string | null>>({});
  const key = status ? JSON.stringify(status.executables) : '';
  React.useEffect(() => {
    if (!key) return;
    let active = true;
    void fetchBrowserIcons().then((found) => {
      if (active) setIcons(found);
    });
    return () => {
      active = false;
    };
  }, [key]);
  return icons;
};

/**
 * The browser's settings page: what the agent browses with and how it stands, the two ways to choose between, and the
 * steps that set up the user's own browser. Every part keeps its place and height whatever the state; a change of state
 * changes colours and words, never the layout.
 */
export const BrowserDetails: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { locale } = useI18n();
  const text = browserPageText(locale);
  const statuses = useGeoStatuses();
  const status = React.useMemo(() => browserStatusOf(statuses), [statuses]);
  const fault = browserFaultOf(status);
  const icons = useBrowserIcons(status);

  const recheck = React.useCallback(() => {
    void recheckBrowser().then((outcome) => {
      if (!outcome.ok) toast.error(text.recheckFailed(outcome.reason));
    });
  }, [text]);

  // Looked for again on opening and on coming back to GeoCode, as after installing the extension or a browser.
  React.useEffect(() => {
    recheck();
    window.addEventListener('focus', recheck);
    return () => window.removeEventListener('focus', recheck);
  }, [recheck]);

  const change = (next: Parameters<typeof configureBrowser>[0]) => {
    void configureBrowser(next).then((outcome) => {
      if (!outcome.ok) toast.error(text.configureFailed(outcome.reason));
    });
  };
  const install = () => {
    void installBrowserExtension().then((outcome) => {
      if (!outcome.ok) toast.error(text.installFailed(outcome.reason));
    });
  };

  // The page's own connection test; its success is in the status, which remembers the browser that connected.
  const [test, setTest] = React.useState<ConnectionTest>({ phase: 'idle' });
  const running = React.useRef<AbortController | null>(null);
  const startTest = () => {
    const controller = new AbortController();
    running.current = controller;
    setTest({ phase: 'testing' });
    void connectBrowser(controller.signal).then((end) => {
      if (running.current !== controller) return;
      running.current = null;
      const stopped = end.ok || end.code === 'aborted' || end.code === 'cancelled';
      setTest(stopped ? { phase: 'idle' } : { phase: 'failed', code: end.code, reason: end.reason });
    });
  };
  const cancelTest = () => {
    running.current?.abort();
    running.current = null;
    setTest({ phase: 'idle' });
  };
  // Leaving the page stops a test waiting in the browser; choosing another browser forgets how the last one went.
  React.useEffect(() => () => running.current?.abort(), []);
  const chosen = `${status?.mode} ${status?.yours}`;
  React.useEffect(() => {
    if (!running.current) setTest({ phase: 'idle' });
  }, [chosen]);

  return (
    <SettingsPageLayout
      title={text.title}
      titleLeading={<SettingsBackButton label={text.back} onClick={onBack} />}
      titleAccessory={<LightPill light={browserLightOf(status)} text={qgisText(locale)} />}
    >
      <SettingsSection divider={false} settingsItem="geo-environment.browser">
        <Overview status={status} fault={fault} icons={icons} text={text} onRecheck={recheck} />
      </SettingsSection>
      <SettingsSection title={text.choiceHeading}>
        <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
          <Choice
            chosen={status?.mode === 'isolated'}
            faulty={fault === 'none' || fault === 'invalid'}
            disabled={!status}
            name={text.choices.isolated.name}
            description={text.choices.isolated.text}
            picture={<IsolatedPicture />}
            onChoose={() => change({ mode: 'isolated' })}
          >
            <p className="typography-micro mb-1.5 text-muted-foreground">{text.automatic}</p>
            <div className="flex gap-4">
              {status?.browsers[0] ? (
                <AppTile name={text.names[status.browsers[0]]} installed icon={icons[status.browsers[0]]} line={text.installed} />
              ) : (
                <AppTile name={text.names.chrome} installed={false} line={text.download} onClick={() => void openExternalUrl(BROWSER_DOWNLOADS.chrome)} />
              )}
            </div>
          </Choice>
          <Choice
            chosen={status?.mode === 'yours'}
            faulty={fault !== undefined}
            disabled={!status}
            name={text.choices.yours.name}
            description={text.choices.yours.text}
            picture={<YoursPicture />}
            onChoose={() => change({ mode: 'yours' })}
          >
            <p className="typography-micro mb-1.5 text-muted-foreground">{text.whichBrowser}</p>
            <div className={cn('flex gap-4 transition-opacity', status?.mode !== 'yours' && 'opacity-55')}>
              {BROWSER_CHANNELS.map((browser) =>
                status?.browsers.includes(browser) ? (
                  <AppTile
                    key={browser}
                    name={text.names[browser]}
                    installed
                    icon={icons[browser]}
                    line={status.yours === browser && status.mode === 'yours' ? text.inUse : text.installed}
                    chosen={status.yours === browser && status.mode === 'yours'}
                    onClick={() => change({ mode: 'yours', yours: browser })}
                  />
                ) : (
                  <AppTile
                    key={browser}
                    name={text.names[browser]}
                    installed={false}
                    line={text.download}
                    onClick={() => void openExternalUrl(BROWSER_DOWNLOADS[browser])}
                  />
                ),
              )}
            </div>
          </Choice>
        </div>
      </SettingsSection>
      <SettingsSection title={text.guideHeading} description={text.guideDescription}>
        <Guide status={status} fault={fault} test={test} text={text} onInstall={install} onTest={startTest} onCancel={cancelTest} />
      </SettingsSection>
    </SettingsPageLayout>
  );
};

/** What the agent browses with in a line, its second line, and three facts below a hairline. */
const Overview: React.FC<{
  status: BrowserStatus | undefined;
  fault: BrowserFault | undefined;
  icons: Record<string, string | null>;
  text: BrowserPageText;
  onRecheck: () => void;
}> = ({ status, fault, icons, text, onRecheck }) => {
  const light = fault ? 'failed' : status ? 'ready' : 'idle';
  const yours = status?.mode === 'yours' && status.yours ? status.yours : null;
  // The user's browser drives the agent only once it has connected; until then the separate browser does.
  const working = yours && status?.connected ? yours : null;
  const browser = yours ?? status?.browsers[0] ?? null;

  let name = text.isolated;
  let second = text.lines.isolated;
  if (!status) second = '';
  else if (fault === 'none') [name, second] = [text.none, text.lines.none];
  else if (fault === 'invalid') second = text.lines.invalid(status.invalid ?? '');
  else if (yours) [name, second] = [text.yours(text.names[yours]), working ? text.lines.yours(text.names[yours]) : text.lines.unverified];

  const facts: [string | undefined, string][] = [
    [browser ? text.names[browser] : undefined, text.facts.browser],
    [working ? (status?.extension?.name ?? text.lastUsedProfile) : yours ? undefined : status ? text.geocodeProfile : undefined, text.facts.profile],
    [yours ? (working ? text.browserDownloads : undefined) : status && browser ? text.projectDownloads : undefined, text.facts.downloads],
  ];

  return (
    <div className="oc-tile overflow-hidden rounded-xl">
      <div className="relative overflow-hidden">
        <OverviewBackdrop light={light} ready={ACCENT} texture="windows" />
        <div className="relative flex items-center gap-3.5 p-4">
          <span className="relative flex size-12 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-background)] ring-1 ring-[var(--interactive-border)] ring-inset">
            <BrowserLogo className={cn('size-7', fault === 'none' && 'opacity-45 grayscale')} />
            {browser && icons[browser] ? (
              <img src={icons[browser] ?? undefined} alt="" draggable={false} className="absolute -bottom-1 -end-1 size-5 rounded-[0.3125rem]" />
            ) : null}
          </span>
          <div className="min-w-0 flex-1">
            <p className="h-[1.5rem] truncate text-[1.0625rem] font-semibold leading-[1.5rem] tracking-[-0.01em] text-foreground" title={name}>{name}</p>
            <p className="typography-micro mt-0.5 h-[1.25rem] truncate leading-[1.25rem] text-muted-foreground" title={second}>{second}</p>
          </div>
          <Button variant="ghost" size="xs" className={cn('shrink-0 text-muted-foreground', !status && 'invisible')} onClick={onRecheck} title={text.recheck}>
            <Icon name="refresh" className="size-3.5" />
            <span className="hidden @md:inline">{text.recheck}</span>
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-3 border-t border-[var(--interactive-border)]">
        {facts.map(([value, label]) => (
          <div key={label} className="min-w-0 px-4 py-3 [&+&]:border-s [&+&]:border-[var(--interactive-border)]">
            <div className={cn('h-[1.375rem] truncate text-base leading-[1.375rem]', value ? 'font-semibold text-foreground' : 'text-muted-foreground')} title={value}>
              {value ?? '—'}
            </div>
            <div className="typography-micro h-[1rem] truncate leading-[1rem] text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>
    </div>
  );
};

/**
 * One of the two ways to browse: its picture, the radio with its name, what it means, and its browsers below. The
 * picture stands outside the radio's button, whose drawings the app's buttons would fill with the text's colour; a
 * click on it chooses all the same.
 */
const Choice: React.FC<{
  chosen: boolean;
  faulty: boolean;
  disabled: boolean;
  name: string;
  description: string;
  picture: React.ReactNode;
  onChoose: () => void;
  children: React.ReactNode;
}> = ({ chosen, faulty, disabled, name, description, picture, onChoose, children }) => {
  const tone = chosen && faulty ? 'var(--status-error)' : ACCENT;
  return (
    <div
      className="oc-tile flex min-w-0 flex-col rounded-xl p-3"
      style={chosen ? { boxShadow: `inset 0 0 0 1.5px ${tone}`, background: `color-mix(in srgb, ${tone} 6%, transparent)` } : undefined}
    >
      <div
        aria-hidden
        onClick={disabled ? undefined : onChoose}
        className={cn('oc-tile-inset flex h-[120px] items-end justify-center overflow-hidden rounded-lg pt-2', !disabled && 'cursor-pointer')}
      >
        {picture}
      </div>
      <button type="button" role="radio" aria-checked={chosen} disabled={disabled} onClick={onChoose} className="min-w-0 rounded-lg text-start focus-visible:outline-none">
        <span className="mt-3 flex items-center gap-2.5">
          <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded-full border" style={{ borderColor: chosen ? tone : 'var(--interactive-border-hover)' }}>
            {chosen ? <span className="size-2 rounded-full" style={{ background: tone }} /> : null}
          </span>
          <span className="typography-ui-label truncate font-semibold text-foreground">{name}</span>
        </span>
        <span className="typography-micro mt-1 block min-h-[3.2em] ps-[calc(1.625rem*var(--padding-scale,1))] text-muted-foreground">{description}</span>
      </button>
      <div className="mt-3 ps-[calc(1.625rem*var(--padding-scale,1))]">{children}</div>
    </div>
  );
};

/**
 * A browser as the system shows it: its own icon over its name, a plain mark while its icon is not read; for one the
 * computer does not have, a dashed box that opens its download page.
 */
const AppTile: React.FC<{
  name: string;
  installed: boolean;
  icon?: string | null;
  line: string;
  chosen?: boolean;
  onClick?: () => void;
}> = ({ name, installed, icon, line, chosen = false, onClick }) => {
  const body = (
    <>
      <span
        className={cn(
          'flex size-11 items-center justify-center rounded-xl',
          installed ? 'bg-[var(--surface-background)]' : 'border-[1.5px] border-dashed border-[var(--interactive-border-hover)] text-muted-foreground',
        )}
        style={chosen ? { boxShadow: `0 0 0 2px ${ACCENT}` } : undefined}
      >
        {!installed ? (
          <Icon name="download" className="size-[calc(1.125rem*var(--padding-scale,1))]" />
        ) : icon ? (
          <img src={icon} alt="" draggable={false} className="size-7" />
        ) : (
          <Icon name="global" className="size-5 text-muted-foreground" />
        )}
      </span>
      <span className={cn('typography-micro mt-1.5 max-w-full truncate font-semibold', installed ? 'text-foreground' : 'text-muted-foreground')}>{name}</span>
      <span className="text-[0.65625rem] leading-[0.75rem]" style={{ color: chosen ? ACCENT : 'var(--muted-foreground)' }}>{line}</span>
    </>
  );
  const className = 'flex w-16 flex-col items-center rounded-lg py-1 focus-visible:bg-[var(--interactive-hover)] focus-visible:outline-none';
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(className, 'hover:bg-[var(--interactive-hover)]')}>{body}</button>
  ) : (
    <div className={className}>{body}</div>
  );
};

/** The page's connection test: none running, waiting in the browser, or how the last one failed. */
type ConnectionTest = { phase: 'idle' } | { phase: 'testing' } | { phase: 'failed'; code: string; reason: string };

/**
 * Where the user's browser stands in its three steps: chosen; the extension, which only Windows lets GeoCode see
 * installed and is otherwise shown installed by a connection; the connection, which this page tests.
 */
const marksOf = (status: BrowserStatus | undefined, fault: BrowserFault | undefined, test: ConnectionTest): [StepMark, StepMark, StepMark] => {
  if (!status || status.mode !== 'yours') return ['waiting', 'waiting', 'waiting'];
  if (fault === 'none' || fault === 'invalid') return ['failed', 'skipped', 'skipped'];
  if (test.phase === 'testing') return ['done', status.extension ? 'done' : 'todo', 'busy'];
  if (test.phase === 'failed') return ['done', status.extension ? 'done' : 'todo', 'failed'];
  if (status.connected) return ['done', 'done', 'done'];
  return ['done', status.extension ? 'done' : 'todo', 'todo'];
};

/** How the guide stands, in a line: set up, stopped at a step, waiting, or not yet asked for. */
type GuideVerdict = { kind: 'ready' | 'failed' | 'idle' | 'checking'; line: string };

const VERDICT_ICON = {
  ready: { name: 'checkbox-circle', className: 'text-[var(--status-success)]' },
  failed: { name: 'error-warning', className: 'text-[var(--status-error)]' },
  idle: { name: 'information', className: 'text-muted-foreground' },
  checking: { name: 'loader-4', className: 'animate-spin text-[var(--status-warning)]' },
} satisfies Record<GuideVerdict['kind'], { name: IconName; className: string }>;

const verdictOf = (
  status: BrowserStatus | undefined,
  fault: BrowserFault | undefined,
  test: ConnectionTest,
  browser: string,
  text: BrowserPageText,
): GuideVerdict => {
  if (fault === 'none') return { kind: 'failed', line: text.verdicts.none };
  if (fault === 'invalid') return { kind: 'failed', line: text.verdicts.invalid };
  if (status?.mode !== 'yours') return { kind: 'idle', line: text.verdicts.isolated };
  if (test.phase === 'testing') return { kind: 'checking', line: text.verdicts.testing(browser) };
  if (test.phase === 'failed') {
    return { kind: 'failed', line: test.code === 'timeout' ? text.verdicts.timeout(browser) : text.verdicts.failed(test.reason) };
  }
  if (status.connected) return { kind: 'ready', line: text.verdicts.ready(browser) };
  return { kind: 'idle', line: text.verdicts.unverified };
};

/** The steps as the check draws its own, the step at hand with what to do, and a line saying where it stands. */
const Guide: React.FC<{
  status: BrowserStatus | undefined;
  fault: BrowserFault | undefined;
  test: ConnectionTest;
  text: BrowserPageText;
  onInstall: () => void;
  onTest: () => void;
  onCancel: () => void;
}> = ({ status, fault, test, text, onInstall, onTest, onCancel }) => {
  const marks = marksOf(status, fault, test);
  const browser = text.names[status?.yours ?? 'chrome'];
  const details = [
    marks[0] === 'done' ? browser : '',
    marks[1] === 'done' ? (status?.extension?.name ?? '') : marks[1] === 'todo' ? text.stepDetails.install : '',
    marks[2] === 'busy'
      ? text.stepDetails.testing
      : marks[2] === 'done'
        ? text.stepDetails.connected
        : marks[2] === 'failed'
          ? text.stepDetails.failed
          : '',
  ];
  const steps = text.steps.map((name, i) => ({ name, mark: marks[i], detail: details[i] }));
  const verdict = verdictOf(status, fault, test, browser, text);
  const active = status?.mode === 'yours' && fault !== 'none' && fault !== 'invalid';
  const testing = test.phase === 'testing';
  const connected = active && status.connected && !testing && test.phase !== 'failed';

  const [title, words] = testing
    ? [text.testing.title(browser), text.testing.text(browser)]
    : connected
      ? [text.done.title, text.done.text(browser)]
      : [text.todo.title, text.todo.text(browser)];

  return (
    <div className={cn('oc-tile rounded-xl px-4 pb-3 pt-4 transition-opacity', !active && 'opacity-60')}>
      <CheckSteps steps={steps} columns={3} />
      <div className="mt-4 flex min-h-[4.625rem] flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-[var(--surface-background)] px-4 py-3 ring-1 ring-[var(--interactive-border)] ring-inset">
        <div className="min-w-[12rem] flex-1">
          <p className="typography-ui-label font-semibold text-foreground">{title}</p>
          <p className="typography-micro mt-0.5 text-muted-foreground">{words}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {testing ? (
            <Button size="sm" variant="secondary" onClick={onCancel}>{text.cancel}</Button>
          ) : connected ? (
            <Button size="sm" variant="secondary" onClick={onTest}>
              <Icon name="refresh" className="size-3.5" />
              {text.retest}
            </Button>
          ) : (
            <>
              <Button size="sm" variant="secondary" disabled={!active} onClick={onInstall}>
                <Icon name="external-link" className="size-3.5" />
                {text.install(browser)}
              </Button>
              <Button size="sm" disabled={!active} onClick={onTest}>{text.test}</Button>
            </>
          )}
        </div>
      </div>
      <div className="mt-4 flex h-[calc(0.75rem*var(--padding-scale,1)+2.4375rem)] items-center gap-2.5 border-t border-[var(--interactive-border)] pt-3">
        <Icon name={VERDICT_ICON[verdict.kind].name} className={cn('size-[1.125rem] shrink-0', VERDICT_ICON[verdict.kind].className)} aria-hidden />
        <p className="typography-meta line-clamp-2 min-w-0 flex-1 text-foreground" title={verdict.line}>{verdict.line}</p>
      </div>
    </div>
  );
};

/** GeoCode's own profile: a clean window with a map, locked away from the user's browsing. */
const IsolatedPicture: React.FC = () => (
  <svg viewBox="0 0 220 112" className="h-[112px] w-auto max-w-full" aria-hidden>
    <rect x="40" y="14" width="140" height="96" rx="10" fill="var(--surface-background)" stroke="var(--muted-foreground)" strokeWidth="2" />
    <path d="M40 32H180" stroke="var(--muted-foreground)" strokeWidth="2" />
    {[52, 61, 70].map((cx) => <circle key={cx} cx={cx} cy="23" r="2.6" fill="var(--muted-foreground)" />)}
    <rect x="88" y="19" width="64" height="8" rx="4" fill="var(--interactive-border)" />
    <MapInside x={52} />
    <g transform="translate(150 66)">
      <circle r="15" fill="var(--surface-background)" stroke="var(--muted-foreground)" strokeWidth="2" />
      <path d="M-5 -1v-3a5 5 0 0 1 10 0v3M-7 -1h14v10h-14z" fill="none" stroke="var(--muted-foreground)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </g>
  </svg>
);

/** The user's browser: their window, a GeoCode tab group in its tab strip, and their own sign-in. */
const YoursPicture: React.FC = () => (
  <svg viewBox="0 0 220 112" className="h-[112px] w-auto max-w-full" aria-hidden>
    <rect x="22" y="24" width="150" height="88" rx="10" fill="var(--surface-background)" stroke="var(--muted-foreground)" strokeWidth="2" opacity="0.45" />
    <rect x="46" y="10" width="160" height="100" rx="10" fill="var(--surface-background)" stroke="var(--muted-foreground)" strokeWidth="2" />
    <path d="M46 34H206" stroke="var(--muted-foreground)" strokeWidth="2" />
    <path d="M58 34v-12a4 4 0 0 1 4-4h28a4 4 0 0 1 4 4v12" fill="var(--interactive-border)" stroke="var(--muted-foreground)" strokeWidth="1.5" />
    {[98, 144].map((x) => (
      <path key={x} d={`M${x} 34v-12a4 4 0 0 1 4-4h34a4 4 0 0 1 4 4v12`} fill="color-mix(in srgb, #F2A93B 22%, var(--surface-background))" stroke="var(--muted-foreground)" strokeWidth="1.5" />
    ))}
    <rect x="98" y="15" width="88" height="3.5" rx="1.75" fill="#F2A93B" />
    <MapInside x={58} wide />
    <g transform="translate(186 92)">
      <circle r="14" fill="#F2A93B" stroke="var(--surface-background)" strokeWidth="2.5" />
      <circle cy="-3" r="4.5" fill="none" stroke="#fff" strokeWidth="2" />
      <path d="M-8 8a8 7 0 0 1 16 0" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
    </g>
  </svg>
);

/** The map in a window, in the basemap logo's colours. */
const MapInside: React.FC<{ x: number; wide?: boolean }> = ({ x, wide = false }) => {
  const w = wide ? 136 : 116;
  return (
    <g>
      <rect x={x} y="44" width={w} height="54" rx="6" fill="#8FD1F0" />
      <path d={`M${x} 84C${x + 22} 74 ${x + 40} 90 ${x + 60} 82S${x + w - 18} 70 ${x + w} 76V98H${x}Z`} fill="#BFE3A5" />
      <path d={`M${x + 10} 88L${x + 32} 72L${x + 52} 80L${x + 80} 60`} fill="none" stroke="#F2A93B" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x + 32} cy="72" r="3.2" fill="#F2A93B" />
    </g>
  );
};
