import React from 'react';

import { Icon } from '@/components/icon/Icon';

import { BROWSER_LOGOS } from './browserLogos';
import { followGeoEngine } from './geoEngineClient';
import { browserDrivenOf, browserStatusOf, NO_GEO_STATUSES, type BrowserChannel, type GeoStatuses } from './geoStatus';

// One follow of the statuses for every browser row, while any is shown: each row would otherwise read them itself.
let statuses: GeoStatuses = NO_GEO_STATUSES;
let driven: BrowserChannel | null = null;
let stop: (() => void) | undefined;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  stop ??= followGeoEngine({
    statuses: (change) => {
      statuses = change(statuses);
      const next = browserDrivenOf(browserStatusOf(statuses));
      if (next === driven) return;
      driven = next;
      for (const each of listeners) each();
    },
    engine: () => {},
  });
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stop?.();
    stop = undefined;
  };
};

const current = () => driven;

/** A browser row's mark: the logo of the Chrome or Edge it drives; a globe until GeoEngine says which, or with neither. */
export const BrowserToolIcon: React.FC<{ className: string }> = ({ className }) => {
  const browser = React.useSyncExternalStore(subscribe, current);
  return browser
    ? <img src={BROWSER_LOGOS[browser]} alt="" draggable={false} className={className} />
    : <Icon name="global" className={className} />;
};
