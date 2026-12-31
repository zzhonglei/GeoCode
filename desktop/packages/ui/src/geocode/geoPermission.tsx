import React from 'react';

import type { PermissionReply, PermissionRequest } from '@/types/permission';

import { isBrowserAction } from './browser';
import { BrowserPermission, BrowserPermissionActions } from './BrowserPermission';
import { GeeRunPermission } from './GeeRunPermission';
import { geeAsking, osmAsking, qgisAsking } from './geoAsking';
import { OsmPermission } from './OsmPermission';
import { isOsmTool } from './osmView';
import { QgisRunPermission } from './QgisRunPermission';

/**
 * A geo tool's own permission card body in place of the generic one; undefined for any other request, and for one
 * whose card cannot be sure of having said all it must.
 */
export const geoPermissionContent = (permission: PermissionRequest): React.ReactNode | undefined => {
  const { action, metadata = {}, sessionID } = permission;
  if (action === 'qgisrun') {
    const run = qgisAsking.safeParse(metadata).data;
    return run && <QgisRunPermission run={run} />;
  }
  if (action === 'geerun') {
    const run = geeAsking.safeParse(metadata).data;
    return run && <GeeRunPermission run={run} />;
  }
  if (isOsmTool(action)) {
    const call = osmAsking(action).safeParse(metadata).data;
    return call && <OsmPermission action={action} call={call} sessionID={sessionID} />;
  }
  if (isBrowserAction(action)) return <BrowserPermission />;
  return undefined;
};

/**
 * Whether a reply may allow the request for good. Never for the browser: its card offers no always allow, and a rule
 * saved for good would override the user's own rule that asks before the browser is used.
 */
export const geoPermissionSaves = (permission: PermissionRequest) => !isBrowserAction(permission.action);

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
