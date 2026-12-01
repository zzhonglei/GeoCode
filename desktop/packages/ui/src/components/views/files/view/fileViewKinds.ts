import { findGuestFileEditor } from '@/lib/guests/file-editors';
import { useGuestsStore } from '@/lib/guests/store';
import { isGeoDataFile } from '@/geocode/preview/geoFiles'; // GeoCode: see isJsonFile

export const isMarkdownFile = (path: string): boolean => {
  if (!path) return false;
  const lower = path.toLowerCase();
  if (lower.endsWith('.excalidraw.md')) return false;
  const ext = lower.split('.').pop();
  return ext === 'md' || ext === 'markdown';
};

export const opensInFileCanvas = (path: string | null | undefined): boolean => Boolean(
  path && findGuestFileEditor(useGuestsStore.getState().guests, path),
);

export const isJsonFile = (path: string): boolean => {
  if (!path) return false;
  if (isGeoDataFile(path)) return false; // GeoCode: GeoJSON opens as a map, with no tree of its text to switch to
  const ext = path.toLowerCase().split('.').pop();
  return ext === 'json' || ext === 'jsonc' || ext === 'json5' || ext === 'geojson';
};

export const isHtmlFile = (path: string): boolean => {
  if (!path) return false;
  const ext = path.toLowerCase().split('.').pop();
  return ext === 'html' || ext === 'htm';
};
