import React from 'react';

import logo from './browser-logo.svg?url';

// GeoCode's mark for its browser: a map in a browser window, with the pointer that works it. An image, as BasemapLogo is.
export const BrowserLogo: React.FC<{ className?: string }> = ({ className }) => (
  <img src={logo} alt="" draggable={false} className={className} />
);
