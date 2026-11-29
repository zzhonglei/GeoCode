import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { useI18n, useI18nStore } from '@/lib/i18n';
import { formatShortcutForDisplay } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import type { PermissionReply } from '@/types/permission';

import { browserText } from './browser';
import { useGeoStatuses } from './geoEngineClient';
import { browserStatusOf } from './geoStatus';

/**
 * The browser's permission card: GeoCode asks to use it, whatever the call; the user's own browser by that name, once
 * the settings choose it and it has connected, as the kernel then starts it (geoengine/src/browser/index.ts).
 */
export const BrowserPermission: React.FC = () => {
  // Subscribed so the card follows a change of language.
  const locale = useI18nStore((state) => state.locale);
  const status = browserStatusOf(useGeoStatuses());
  const text = browserText(locale);
  return <div className="typography-meta px-2 py-2 text-foreground">{status?.mode === 'yours' && status.connected ? text.askYours : text.ask}</div>;
};

/**
 * Allow and deny, without "always allow": the kernel asks once a project until the app quits, and an allow answers
 * that. Drawn as PermissionActions in components/chat/PermissionCard.tsx draws its buttons.
 */
export const BrowserPermissionActions: React.FC<{
  isResponding: boolean;
  onRespond: (response: PermissionReply) => void;
  variant: 'inline' | 'dock';
}> = ({ isResponding, onRespond, variant }) => {
  const { t, locale } = useI18n();
  const allow = browserText(locale).allow;

  if (variant === 'dock') {
    return (
      <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2 pt-1">
        <Button variant="ghost" size="xs" disabled={isResponding} onClick={() => onRespond('reject')} className="text-[var(--status-error)]">
          <Icon name="close" className="size-3.5" />
          {t('chat.permissionCard.deny')}
          <kbd className="ms-1 hidden sm:inline typography-micro opacity-60">{formatShortcutForDisplay('alt+backspace')}</kbd>
        </Button>
        <div className="min-w-0 flex-1" />
        <Button size="xs" disabled={isResponding} onClick={() => onRespond('once')}>
          {isResponding ? <Icon name="loader-4" className="size-3.5 animate-spin" /> : <Icon name="check" className="size-3.5" />}
          {allow}
          <kbd className="ms-1 hidden sm:inline typography-micro opacity-60">{formatShortcutForDisplay('alt+enter')}</kbd>
        </Button>
      </div>
    );
  }

  const rowClass = cn(
    'flex items-center gap-1.5 sm:gap-1 px-3 sm:px-2 py-1.5 sm:py-1 typography-meta font-medium rounded transition-all min-h-[32px] sm:min-h-0 w-full sm:w-auto',
    'disabled:opacity-50 disabled:cursor-not-allowed',
  );

  return (
    <div className="px-2 pb-2 sm:pb-1.5 pt-1.5 sm:pt-1 flex flex-col sm:flex-row sm:items-center sm:flex-wrap gap-1.5 border-t border-edge-muted">
      <button
        onClick={() => onRespond('once')}
        disabled={isResponding}
        className={cn(rowClass, 'bg-[var(--status-success)]/10 text-[var(--status-success)] hover:bg-[var(--status-success)]/20')}
      >
        <Icon name="check" className="h-3.5 w-3.5 sm:h-3 sm:w-3 flex-shrink-0" />
        {allow}
        <kbd className="ms-1 hidden sm:inline typography-micro opacity-60">{formatShortcutForDisplay('alt+enter')}</kbd>
      </button>
      <button
        onClick={() => onRespond('reject')}
        disabled={isResponding}
        className={cn(rowClass, 'bg-[var(--status-error)]/10 text-[var(--status-error)] hover:bg-[var(--status-error)]/20')}
      >
        <Icon name="close" className="h-3.5 w-3.5 sm:h-3 sm:w-3 flex-shrink-0" />
        {t('chat.permissionCard.deny')}
        <kbd className="ms-1 hidden sm:inline typography-micro opacity-60">{formatShortcutForDisplay('alt+backspace')}</kbd>
      </button>
      {isResponding && (
        <div className="flex justify-center w-full sm:w-auto sm:ms-auto py-1 sm:py-0 typography-meta text-muted-foreground">
          <div className="animate-spin h-3 w-3 border border-primary border-t-transparent rounded-full" />
        </div>
      )}
    </div>
  );
};
