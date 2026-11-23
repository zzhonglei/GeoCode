import React from 'react';

// Drawn at this width until the reply's column is measured: a figure is laid out in pixels so its text stays the
// chat's size.
const BEFORE_MEASURED = 640;

/** The width of the element `ref` is on, followed as the window or the panels beside the chat change it. */
export function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = React.useState(BEFORE_MEASURED);
  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth > 0) setWidth(element.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
