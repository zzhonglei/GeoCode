import { menuLabel as upstreamMenuLabel } from '../menu-locales.mjs';
import { trayLabel as upstreamTrayLabel } from '../tray-locales.mjs';

// Upstream's menu and tray dictionaries name OpenChamber in every language; the menus and the tray name GeoCode instead.
export const menuLabel = (locale, key) => upstreamMenuLabel(locale, key).replaceAll('OpenChamber', 'GeoCode');
export const trayLabel = (locale, key, count) => upstreamTrayLabel(locale, key, count).replaceAll('OpenChamber', 'GeoCode');
