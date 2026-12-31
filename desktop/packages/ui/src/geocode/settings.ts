// Kept free of runtime imports: the settings metadata that calls these is imported everywhere.
import type { SettingsPageMeta } from '@/lib/settings/metadata';

// Search finds settings, not pages, and the Work environment page lists none: it is found as a whole, by its keywords.
export const GEO_ENVIRONMENT_SEARCH_ITEM = {
  id: 'geo-environment',
  page: 'geo-environment' as const,
  keywords: ['qgis', 'gis', 'geo', 'geoengine', 'environment', 'work environment', '工作环境', '工作環境', '地理', '環境', '环境', 'gee', 'earth engine', 'basemap', '底图', '底圖', 'browser', '浏览器', '瀏覽器', 'chrome', 'edge', 'playwright'],
};

// Nor the skill store's page, whose upstream settings are closed (CLOSED_SEARCH_ITEMS).
export const SKILL_STORE_SEARCH_ITEM = {
  id: 'skill-store',
  page: 'skills.catalog' as const,
  keywords: ['skill store', 'store', 'marketplace', 'install skill', 'install skills', '技能集市', '集市', '技能市集', '市集', '安装技能', '安裝技能'],
};

export const GEOCODE_SEARCH_ITEMS = [GEO_ENVIRONMENT_SEARCH_ITEM, SKILL_STORE_SEARCH_ITEM];

// Every page takes a stand, so one upstream adds fails the type check until someone decides on it.
const PAGES = {
  home: 'open',
  general: 'open',
  projects: 'open',
  'remote-instances': 'closed',
  providers: 'open',
  'web-search': 'open',
  usage: 'open',
  agents: 'open',
  behavior: 'open',
  commands: 'open',
  mcp: 'open',
  plugins: 'closed',
  'skills.installed': 'open',
  'skills.catalog': 'open',
  git: 'open',
  appearance: 'open',
  chat: 'open',
  shortcuts: 'open',
  sessions: 'open',
  routing: 'open',
  'magic-prompts': 'closed',
  snippets: 'closed',
  notifications: 'open',
  voice: 'open',
  tunnel: 'closed',
  'isolated-spaces': 'closed',
  about: 'closed',
  'geo-environment': 'open',
  integrations: 'open',
  extensions: 'closed',
} as const satisfies Record<SettingsPageMeta['slug'], 'open' | 'closed'>;
const CLOSED_PAGES: ReadonlySet<string> = new Set(Object.entries(PAGES).flatMap(([slug, stand]) => (stand === 'closed' ? [slug] : [])));

// Skills and the skill store, which shows GeoCode's in the catalog's place (geocode/skills/SkillStorePage.tsx), are the
// library pages left open, so they join the OpenCode group rather than head a group of their own. A group shows only
// while SettingsView.tsx's NAV_GROUP_ORDER lists it.
const MOVED_PAGES = new Map<SettingsPageMeta['slug'], SettingsPageMeta['group']>([['skills.installed', 'opencode'], ['skills.catalog', 'opencode']]);

export const CLOSED_SEARCH_ITEMS = new Set([
  'sessions.desktop-ui-password',
  'sessions.desktop-lan-access',
  'sessions.opencode-binary',
  'sessions.opencode-restart',
  'sessions.opencode-update-notifications',
  'appearance.usage-reports',
  'integrations.guests',
  'integrations.browse',
  'integrations.extensions',
  'integrations.extensions.excalidraw',
  'integrations.extensions.resource-monitor',
  'sessions.agent-secret-tool',
  'sessions.agent-workflow-tool',
  'sessions.agent-workflow-auto-approve',
  'sessions.agent-terminal-tool',
  'sessions.agent-actions-tool',
  'sessions.agent-schedule-tool',
  'sessions.agent-memory-dreaming',
  'sessions.agent-memory-dreaming-model',
  'sessions.warming',
  'chat.message-transport',
  'sessions.opencode-shared-service',
  'general.isolated-spaces',
  'general.isolated-spaces-idle-stop',
  'general.isolated-spaces-machine',
  'sessions.browser-provider',
  'chat.draft-starters-visible',
  'chat.session-goal-checker',
  'chat.session-review-offer',
  'projects.worktree.setup.replace',
  'projects.shared',
  'projects.shared.plansDir',
  // Upstream's catalog page's settings, which the skill store in its place has none of.
  'skills.catalog.source',
  'skills.catalog.search',
  'skills.catalog.add-catalog',
]);

type Gated = { isAvailable?: (ctx: never) => boolean };

// Words that name closed features, or phones and tablets GeoCode does not run on: on an open page or setting they would
// lead search and the palette somewhere that has none of them.
const CLOSED_KEYWORDS: ReadonlySet<string> = new Set(['gitlab', 'merge request', 'linear', 'jev', 'classification', 'safety net', 'passkey', 'telemetry', 'plugin', 'plugins', 'catalog', 'skills catalog', 'lan', 'network', 'binary', 'cli', 'password', 'mobile', 'phone', 'tablet']);

const dropClosedKeywords = (entry: { keywords?: readonly string[] | undefined }) => {
  if (entry.keywords) entry.keywords = entry.keywords.filter((keyword) => !CLOSED_KEYWORDS.has(keyword.toLowerCase()));
};

const hide = (entry: Gated) => {
  entry.isAvailable = () => false;
};

export const isClosedSettingsPage = (slug: string) => CLOSED_PAGES.has(slug);

export const adaptSettingsPages = (pages: readonly SettingsPageMeta[]) => {
  pages.filter((page) => CLOSED_PAGES.has(page.slug)).forEach(hide);
  for (const page of pages) page.group = MOVED_PAGES.get(page.slug) ?? page.group;
  // The skill store lists its skills in a column beside the selected one's page, as Skills does; SettingsView.tsx's
  // renderPageSidebar draws the column.
  for (const page of pages.filter((each) => each.slug === 'skills.catalog')) {
    page.kind = 'split';
    page.keywords = SKILL_STORE_SEARCH_ITEM.keywords;
  }
  pages.forEach(dropClosedKeywords);
};

export const closeSettingsSearchItems = (items: readonly (Gated & { id: string; keywords?: readonly string[] | undefined })[]) => {
  items.filter((item) => CLOSED_SEARCH_ITEMS.has(item.id)).forEach(hide);
  items.forEach(dropClosedKeywords);
};
