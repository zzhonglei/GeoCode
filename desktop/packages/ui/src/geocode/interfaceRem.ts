import React from 'react';

import { useUIStore } from '@/stores/useUIStore';

// The default where there is no document to read, as when drawn to markup on its own.
const readRem = () => {
  const root: HTMLElement | undefined = globalThis.document?.documentElement;
  return root ? Number.parseFloat(getComputedStyle(root).fontSize) || 16 : 16;
};

/**
 * How many pixels a rem is now, for the sizes a script keeps, which the interface size setting reaches only through
 * this: the setting scales the root's font size. Restored at startup, it lands on the root in ThemeProvider's layout
 * effect, which runs after the render it causes and after the layout effects inside it, so it is read in a passive
 * effect, after every layout effect, as useHtmlRenderTheme reads it.
 */
export const useRem = (): number => {
  const interfaceSize = useUIStore((state) => state.fontSize);
  const [rem, setRem] = React.useState(readRem);
  React.useEffect(() => {
    setRem(readRem());
  }, [interfaceSize]);
  return rem;
};
