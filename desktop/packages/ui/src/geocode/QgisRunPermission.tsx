import React from 'react';
import type { z } from 'zod';

import { Icon } from '@/components/icon/Icon';
import { useI18nStore } from '@/lib/i18n';
import { cn, formatPathForDisplay } from '@/lib/utils';
import { useDirectoryStore } from '@/stores/useDirectoryStore';

import type { qgisAsking } from './geoAsking';
import { geoCardText, qgisAlgorithmText } from './geoTools';

/** A line of a geo tool's permission card: its label, then the value, cut short where it runs long or wrapped whole. */
export const Labelled: React.FC<{
  label: string;
  children: React.ReactNode;
  mono?: boolean;
  /** For paths, which the user reads whole before allowing the call, as upstream's card shows them. */
  wrap?: boolean;
}> = ({ label, children, mono, wrap }) => (
  <div
    className={cn(
      'typography-meta min-w-0 text-foreground',
      wrap ? 'break-all' : 'truncate whitespace-nowrap',
      mono && 'font-mono',
    )}
  >
    <span className={cn('text-muted-foreground', mono ? 'me-2 font-sans' : undefined)}>{label}</span>
    {children}
  </div>
);

/** A line of a geo tool's permission card in the warning colour, such as a write outside the project. */
export const Warning: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="typography-meta flex items-start gap-1.5 text-[var(--status-warning)]">
    <Icon name="error-warning" className="mt-0.5 size-3.5 shrink-0" />
    <span className="min-w-0 break-words">{children}</span>
  </div>
);

/**
 * qgisrun's permission card, line by line. An output outside the project, or one that is no file, shows in the warning
 * colour.
 */
export const QgisRunPermission: React.FC<{ run: z.infer<typeof qgisAsking> }> = ({ run }) => {
  // Subscribed so the card follows a change of language.
  const locale = useI18nStore((state) => state.locale);
  const home = useDirectoryStore((state) => state.homeDirectory);
  const text = geoCardText(locale);
  const algorithm = run.algorithm && qgisAlgorithmText(run.algorithm, locale);
  const colon = text.colon;
  const path = (value: string) => formatPathForDisplay(value, home);
  return (
    <div className="flex min-w-0 flex-col gap-1 px-2 py-2">
      {run.description ? <Labelled label={`${text.reason}${colon}`}>{run.description}</Labelled> : null}
      {algorithm?.description ? <Labelled label={`${text.purpose}${colon}`}>{algorithm.description}</Labelled> : null}
      {run.external.map((directory) => (
        <Warning key={directory}>{text.outside(formatPathForDisplay(directory, home))}</Warning>
      ))}
      {run.elsewhere.map((target) => (
        <Warning key={target}>{text.elsewhere(target)}</Warning>
      ))}
      {run.guarded ? <Warning>{text.guarded}</Warning> : null}
      {run.inputs.length ? (
        <Labelled label={text.input} mono wrap>
          {run.inputs.map((input) => path(input.value)).join(', ')}
        </Labelled>
      ) : null}
      {run.options.length ? (
        <Labelled label={text.parameters} mono>
          {run.options.map((option) => `${option.name}=${option.value}`).join(', ')}
        </Labelled>
      ) : null}
      {run.outputs.length ? (
        <Labelled label={text.output} mono wrap>
          {run.outputs.map((output, index) => (
            <React.Fragment key={output.name}>
              {index > 0 ? ', ' : null}
              <span className={output.external || output.place ? 'text-[var(--status-warning)]' : undefined}>
                {path(output.value)}
              </span>
            </React.Fragment>
          ))}
        </Labelled>
      ) : null}
    </div>
  );
};
