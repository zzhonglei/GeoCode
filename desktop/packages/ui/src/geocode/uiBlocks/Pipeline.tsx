import type { BlockValue } from '@/components/chat/uiBlocks/catalog';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { props } from './catalog';
import { entrance, useEntrance } from './motion';
import { uiBlockText, type UiBlockText } from './text';
import { useProps } from './useProps';

type Step = { status?: 'done' | 'failed' };

const progressOf = (steps: Step[], text: UiBlockText) => {
  const done = steps.filter((step) => step.status === 'done').length;
  const failed = steps.filter((step) => step.status === 'failed').length;
  if (failed > 0) return `${text.done(done, steps.length)} · ${text.failed(failed)}`;
  if (done === 0) return text.steps(steps.length);
  if (done === steps.length) return text.allDone;
  return text.done(done, steps.length);
};

const MARK = {
  done: 'border-[var(--status-success)] bg-[var(--status-success)] text-background',
  failed: 'border-[var(--status-error)] bg-[var(--status-error)] text-background font-bold',
  todo: 'border-[color-mix(in_srgb,var(--foreground)_55%,transparent)] text-muted-foreground',
};

/**
 * A record of a piece of work: each step on a line, its status, what it was, the tool and what it gave; why a failed
 * one failed under it. Written once in a reply, so it never shows a step as running: progress as it happens is the
 * tool rows' and the background strip's.
 */
export function Pipeline({ props: value }: { props: BlockValue }) {
  const pipeline = useProps(props.Pipeline, value);
  const mode = useEntrance(`Pipeline ${JSON.stringify(value)}`);
  const { locale } = useI18n();
  if (!pipeline || mode === 'hidden') return null;
  const text = uiBlockText(locale);
  const head = entrance(mode, 'gc-rise');
  return (
    <div className="oc-box flex flex-col gap-2 border border-border">
      <div className={cn('flex flex-wrap items-baseline gap-2', head.className)} style={head.style}>
        <span className="font-semibold">{pipeline.title}</span>
        <span className="typography-meta text-muted-foreground">{progressOf(pipeline.steps, text)}</span>
      </div>
      <div className="flex flex-col">
        {pipeline.steps.map((step, index) => {
          const state = step.status ?? 'todo';
          const line = 120 + index * 70;
          const row = entrance(mode, 'gc-rise', line);
          const mark = entrance(mode, 'gc-pop', line + 120);
          const after = entrance(mode, 'gc-fade', line + 200);
          return (
            <div key={index} className={cn('border-b border-[color-mix(in_srgb,var(--foreground)_10%,transparent)] py-1.5 last:border-b-0', row.className)} style={row.style}>
              <div className="grid grid-cols-[calc(1.125rem*var(--padding-scale,1))_minmax(0,1fr)_auto] items-baseline gap-2">
                {/* The mark sits in the first line's box, so it meets that line's middle however the title wraps. */}
                <span className="flex h-[1lh] items-center self-start">
                  <span className={cn('flex size-4 items-center justify-center rounded-full border-[1.5px] text-[0.625rem] tabular-nums', MARK[state], mark.className)} style={mark.style}>
                    {state === 'done' ? <Icon name="check" className="size-3" /> : state === 'failed' ? '!' : index + 1}
                  </span>
                </span>
                <span className={cn('min-w-0', state === 'todo' && 'text-muted-foreground')}>
                  {step.title}
                  {step.tool && <span className="ms-1.5 typography-meta text-muted-foreground">{step.tool}</span>}
                </span>
                <span className={cn('typography-meta whitespace-nowrap text-muted-foreground tabular-nums', after.className)} style={after.style}>
                  {state === 'done' ? step.result : ''}
                </span>
              </div>
              {state === 'failed' && step.error && (
                <div className={cn('ps-[calc(1.625rem*var(--padding-scale,1))] typography-meta text-[var(--status-error)]', after.className)} style={after.style}>{step.error}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
