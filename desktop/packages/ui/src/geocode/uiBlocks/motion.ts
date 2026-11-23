import React from 'react';

/**
 * Whether the block a component draws in is finished: its fence closed, so its data will not grow. UiBlock provides it;
 * outside a block a component counts as finished.
 */
export const BlockComplete = React.createContext(true);

/**
 * The entrances of GeoCode's figures and of the pipeline card: once, about a second, nothing that loops; the drawing
 * at the end is the drawing without them. Added to the document once, as UiBlock adds its visual kit.
 */
const MOTION_CSS = [
  '.gc-grow-y,.gc-grow-x,.gc-pop{transform-box:fill-box}',
  '.gc-grow-y{transform-origin:center bottom;animation:gc-grow-y .6s cubic-bezier(.2,.8,.2,1) both}',
  '.gc-grow-x{transform-origin:left center;animation:gc-grow-x .6s cubic-bezier(.2,.8,.2,1) both}',
  '.gc-draw{stroke-dasharray:1;stroke-dashoffset:1;animation:gc-draw .8s cubic-bezier(.3,.6,.3,1) forwards}',
  '.gc-fade{animation:gc-fade .35s ease-out both}',
  '.gc-pop{transform-origin:center;animation:gc-pop .35s cubic-bezier(.2,.8,.2,1) both}',
  '.gc-rise{animation:gc-rise .35s cubic-bezier(.2,.8,.2,1) both}',
  '@keyframes gc-grow-y{from{transform:scaleY(0)}}',
  '@keyframes gc-grow-x{from{transform:scaleX(0)}}',
  '@keyframes gc-draw{to{stroke-dashoffset:0}}',
  '@keyframes gc-fade{from{opacity:0}}',
  '@keyframes gc-pop{from{opacity:0;transform:scale(.4)}}',
  '@keyframes gc-rise{from{opacity:0;transform:translateY(4px)}}',
  '@media (prefers-reduced-motion:reduce){.gc-grow-y,.gc-grow-x,.gc-fade,.gc-pop,.gc-rise{animation:none}.gc-draw{animation:none;stroke-dashoffset:0}}',
].join('');

function addMotionCss() {
  if (document.head.querySelector('style[data-geocode-motion]')) return;
  const style = document.createElement('style');
  style.dataset.geocodeMotion = '';
  style.textContent = MOTION_CSS;
  document.head.append(style);
}

// What has made its entrance in this window: drawn again, as when the chat scrolls it back into view, it stays still.
const entered = new Set<string>();

/**
 * How a figure of `key` (its component and props) shows: not at all until its block is finished, so it enters once
 * with all its data instead of again at each piece that streams in; with its entrance the first time; still after.
 */
export function useEntrance(key: string): 'hidden' | 'enter' | 'still' {
  const complete = React.useContext(BlockComplete);
  const decided = React.useRef<'enter' | 'still' | null>(null);
  React.useLayoutEffect(addMotionCss, []);
  if (!complete) return 'hidden';
  if (decided.current === null) {
    decided.current = entered.has(key) ? 'still' : 'enter';
    entered.add(key);
  }
  return decided.current;
}

/** The class and delay of one part's entrance, or none when the figure is still. */
export const entrance = (mode: 'enter' | 'still', name: string, delay = 0) => (mode === 'enter'
  ? { className: name, style: { animationDelay: `${delay}ms` } }
  : { className: undefined, style: undefined });
