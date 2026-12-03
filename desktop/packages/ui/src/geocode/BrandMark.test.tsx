import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { AppStartupOverlay } from '@/components/ui/AppStartupOverlay';
import { OpenChamberLogo } from '@/components/ui/OpenChamberLogo';
import { OPEN_CHAMBER_LOGO_ART } from '@/components/ui/openChamberLogoArt';
import { BrandMark } from './BrandMark';
import { I18nProvider } from '@/lib/i18n';

// The loading mark is written out in three files that nothing links, so a change to one has to reach the others.
const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (file: string) => readFileSync(path.join(packages, file), 'utf8');

const literal = (text: string, name: string) => new RegExp(`const ${name} = \`([\\s\\S]*?)\``).exec(text)?.[1] ?? '';
const marks = (text: string) => text.match(/<svg\b[^>]*data-geocode-mark[^>]*>[\s\S]*?<\/svg>/g) ?? [];
const body = (mark: string) => mark.replace(/^<svg\b[^>]*>/, '').replace(/<\/svg>$/, '');
const clock = (text: string) =>
  ((text.match(/<script>[\s\S]*?<\/script>/g) ?? []).find((block) => block.includes('data-geocode-mark')) ?? '').replace(/\s+/g, ' ').trim();
const orbitColours = (text: string) => [...new Set(text.match(/#(?:5A6874|A8B5C1)/gi) ?? [])].map((c) => c.toUpperCase()).sort();
const size = (html: string) => /<svg\b[^>]*\bwidth="(\d+)"[^>]*\bheight="(\d+)"/.exec(html)?.slice(1, 3);

const render = (element: React.ReactElement) => renderToStaticMarkup(<I18nProvider>{element}</I18nProvider>);

describe('GeoCode: the loading mark', () => {
  const module = read('electron/geocode/loading-mark.mjs');
  const page = read('web/index.html');
  const component = read('ui/src/geocode/BrandMark.tsx');

  test('is one artwork in the first window, the page and the component', () => {
    const fromModule = marks(literal(module, 'LOADING_MARK'));
    const fromPage = marks(page);
    expect([fromModule.length, fromPage.length]).toEqual([1, 1]);
    const [pageMark = ''] = fromPage;
    expect(fromModule).toEqual([pageMark]);
    expect(body(pageMark).length).toBeGreaterThan(0);
    expect(literal(component, 'MOVING_BODY')).toBe(body(pageMark));
  });

  test('is set to the wall clock the same way in all three', () => {
    const fromModule = clock(literal(module, 'LOADING_MARK_CLOCK'));
    expect(fromModule).toContain('setCurrentTime((Date.now() / 1000) % period)');
    expect(fromModule).toContain("addEventListener('load'");
    expect(clock(page)).toBe(fromModule);
    expect(component).toContain('setCurrentTime((Date.now() / 1000) % period)');
  });

  test('takes the same pair of orbit colours in all three', () => {
    expect(orbitColours(module)).toEqual(['#5A6874', '#A8B5C1']);
    expect(orbitColours(page)).toEqual(orbitColours(module));
    expect(orbitColours(component)).toEqual(orbitColours(module));
  });

  // A startup overlay of another size would make the mark jump when the interface takes over from the page.
  test('keeps its size when the interface takes over', () => {
    const [pageMark = ''] = marks(page);
    expect(size(render(<AppStartupOverlay ready={false} />))).toEqual(size(pageMark));
    expect(size(pageMark)?.length).toBe(2);
  });
});

// Guards against upstream's logo reaching a screen: the component draws GeoCode's mark, and the splashes draw no
// logo of upstream's (one would only be harmless inside a template, which the browser never renders).
describe("GeoCode: upstream's logo", () => {
  test('is not drawn by the logo component', () => {
    // React numbers the ids of each render on its own.
    const withoutIds = (html: string) => html.replace(/-R[0-9a-z]+/gi, '-id');
    const html = render(<OpenChamberLogo width={48} height={48} variant="splash" />);
    expect(withoutIds(html)).toBe(withoutIds(render(<BrandMark className="" width={48} height={48} isAnimated />)));
    expect(html.includes(OPEN_CHAMBER_LOGO_ART.roof)).toBe(false);
  });

  test('is not drawn on either splash', () => {
    for (const file of ['web/index.html', 'electron/early-startup.mjs']) {
      const text = read(file);
      const starts = [...text.matchAll(/brand:flat-logo:start/g)].map((match) => match.index ?? 0);
      const outside = starts.filter((at) => text.lastIndexOf('<template>', at) <= text.lastIndexOf('</template>', at));
      expect([file, outside]).toEqual([file, []]);
    }
  });
});
