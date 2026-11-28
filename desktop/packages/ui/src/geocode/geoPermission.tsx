import React from 'react';

import type { PermissionReply, PermissionRequest } from '@/types/permission';

import { isBrowserAction } from './browser';
import { BrowserPermission, BrowserPermissionActions } from './BrowserPermission';
import { GeeRunPermission } from './GeeRunPermission';
import { OsmPermission } from './OsmPermission';
import { isOsmTool } from './osmView';
import { QgisRunPermission } from './QgisRunPermission';

/** A geo tool's own permission card body in place of the generic one; undefined for any other request. */
export const geoPermissionContent = (permission: PermissionRequest): React.ReactNode | undefined => {
  if (permission.action === 'qgisrun') return <QgisRunPermission permission={permission} />;
  if (permission.action === 'geerun') return <GeeRunPermission permission={permission} />;
  if (isOsmTool(permission.action)) return <OsmPermission permission={permission} />;
  if (isBrowserAction(permission.action)) return <BrowserPermission />;
  return undefined;
};

/** A request's own buttons in place of allow once, always allow and deny; undefined for any other request. */
export const geoPermissionActions = (
  permission: PermissionRequest,
  isResponding: boolean,
  onRespond: (response: PermissionReply) => void,
  variant: 'inline' | 'dock',
): React.ReactNode | undefined =>
  isBrowserAction(permission.action) ? (
    <BrowserPermissionActions isResponding={isResponding} onRespond={onRespond} variant={variant} />
  ) : undefined;
