import type { Locale } from '@/lib/i18n';

/**
 * Whether a request asks for GeoCode's browser, an MCP server whose tools are `playwright_browser_click` and the like.
 * The kernel knows them by the same prefix (isBrowserTool in kernel/packages/core/src/geocode/browser.ts), and so do
 * the shell server's notifications (desktop/packages/web/server/geocode/geo-permissions.ts).
 */
export const isBrowserAction = (action: string) => action.startsWith('playwright_');

/** `askYours` while the agent works in the user's own browser, with their sign-ins. */
type Texts = { name: string; ask: string; askYours: string; allow: string };

const TEXT: { en: Texts } & Partial<Record<Locale, Texts>> = {
  en: { name: 'Use a browser', ask: 'GeoCode asks to use a browser.', askYours: 'GeoCode asks to use your browser.', allow: 'Allow' },
  'zh-CN': { name: '使用浏览器', ask: 'GeoCode 请求使用浏览器。', askYours: 'GeoCode 请求使用你的浏览器。', allow: '允许' },
  'zh-TW': { name: '使用瀏覽器', ask: 'GeoCode 請求使用瀏覽器。', askYours: 'GeoCode 請求使用你的瀏覽器。', allow: '允許' },
};

/** The browser's card in the interface's language. */
export const browserText = (locale: Locale) => TEXT[locale] ?? TEXT.en;

/** The name the browser's request shows beside its icon. */
export const browserPermissionName = (locale: Locale) => browserText(locale).name;

/**
 * The tray's label for the browser's request, in English like the rest of the tray; the shell server's notifications
 * copy it (desktop/packages/web/server/geocode/geo-permissions.ts).
 */
export const BROWSER_TRAY_LABEL = TEXT.en.name;
