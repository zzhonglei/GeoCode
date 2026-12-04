import React from 'react';

import type { IconName } from '@/components/icon/icons';
import { ToolbarTooltipButton } from '@/components/ui/action-toolbar';
import { onEachFrame } from '@/lib/timing/onEachFrame';
import { cn } from '@/lib/utils';
import { useRem } from '../interfaceRem';
import type { PreviewText } from './previewText';

/** A tab shows as its icon alone, as the files view's toolbar shows its actions; `label` is said where it is pointed at. */
export type PanelTab = { id: string; label: string; icon: IconName; content: React.ReactNode };

// The panel's height over the bottom of the map, in rem, as what it shows is set in the interface's text: as it opens,
// and the least it is dragged to.
const HEIGHT_REM = 17.5;
const LEAST_REM = 7.5;
// What a drag leaves of the map above the panel, in rem: room for the map's buttons down its side, set in rem.
const MAP_LEAST_REM = 10;
// Its width over the right of the map.
const WIDTH = '21.25rem';

/**
 * What goes with the map, a tab at a time. It lies over the map, never beside it, so the map keeps its size as it
 * opens and closes: along the map's bottom in a room taller than wide, as the app's side panel mostly is, where its
 * strip is dragged to size it; along the map's right where `beside` says the room is wide. It slides in from that edge
 * and out to it as the app's panels move. `room` is the map's height.
 */
export const GeoPanel: React.FC<{
  tabs: readonly PanelTab[];
  active: string;
  open: boolean;
  beside: boolean;
  room: number;
  text: PreviewText;
  onActive: (id: string) => void;
  onOpen: (open: boolean) => void;
}> = ({ tabs, active, open, beside, room, text, onActive, onOpen }) => {
  const rem = useRem();
  // In rem, so that a panel dragged to a height keeps what it shows when the interface size changes.
  const [height, setHeight] = React.useState(HEIGHT_REM);
  const drag = React.useRef<{ from: number; height: number } | null>(null);
  const drop = () => {
    drag.current = null;
  };
  // What a tab shows stays while the panel slides out and goes once it is out of sight: a closed panel reads nothing,
  // as its table would page after page.
  const [leaving, setLeaving] = React.useState(false);
  const [was, setWas] = React.useState(open);
  if (was !== open) {
    setWas(open);
    setLeaving(!open);
  }
  // Moved to the other edge as the room changed, an open panel fades in there: sliding out at one edge and in at the
  // other would take twice as long as the app's own layout just did.
  const [edge, setEdge] = React.useState(beside);
  const [arriving, setArriving] = React.useState(false);
  if (edge !== beside) {
    setEdge(beside);
    setArriving(open);
  }
  React.useEffect(() => {
    if (!arriving) return;
    // A frame after it was drawn unseen, so that it fades from there.
    return onEachFrame(() => {
      setArriving(false);
      return false;
    });
  }, [arriving]);
  const shown = tabs.find((tab) => tab.id === active) ?? tabs[0];
  if (!shown) return null;
  // A height in pixels as the panel takes it: within the room, which a short one may make less than its least.
  const fitted = (wanted: number) => {
    const held = Math.max(LEAST_REM * rem, Math.min(wanted, room - MAP_LEAST_REM * rem));
    return room > 0 ? Math.min(held, room) : held;
  };
  const tall = fitted(height * rem);

  const strip = (
    <div
      className={cn('relative flex h-9 shrink-0 items-center gap-1 border-b border-edge-muted bg-[var(--surface-subtle)] px-2', !beside && 'cursor-row-resize touch-none')}
      onPointerDown={(event) => {
        // The strip itself, not a button on it, and with the button that drags.
        if (beside || event.button !== 0 || event.target !== event.currentTarget) return;
        drag.current = { from: event.clientY, height: tall };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        const wanted = drag.current.height + drag.current.from - event.clientY;
        setHeight(fitted(wanted) / rem);
      }}
      onPointerUp={drop}
      onPointerCancel={drop}
      onLostPointerCapture={drop}
    >
      {beside ? null : <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-[3px] h-[3px] w-9 -translate-x-1/2 rounded-full bg-[color-mix(in_srgb,var(--foreground)_18%,transparent)]" />}
      {tabs.map((tab) => (
        <ToolbarTooltipButton key={tab.id} label={tab.label} icon={tab.icon} pressed={tab.id === shown.id} onClick={() => onActive(tab.id)} />
      ))}
      <div className="pointer-events-none flex-1" />
      <ToolbarTooltipButton label={text.closePanel} icon="close" onClick={() => onOpen(false)} />
    </div>
  );

  return (
    <div
      aria-hidden={!open}
      inert={!open}
      className={cn(
        'absolute z-10 flex flex-col bg-background shadow-md transition-[translate,opacity] duration-[var(--oc-motion-layout-duration)] ease-[var(--oc-motion-layout-easing)]',
        beside ? 'inset-y-0 end-0 border-s border-edge-muted' : 'inset-x-0 bottom-0 border-t border-edge-muted',
        !open && 'pointer-events-none opacity-0',
        !open && (beside ? 'translate-x-full' : 'translate-y-full'),
        arriving && 'opacity-0 transition-none',
      )}
      style={beside ? { width: WIDTH } : { height: tall }}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && !open) setLeaving(false);
      }}
    >
      {strip}
      <div className="min-h-0 flex-1">{open || leaving ? shown.content : null}</div>
    </div>
  );
};
