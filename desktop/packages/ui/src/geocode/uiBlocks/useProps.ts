import React from 'react';
import type { z } from 'zod';

import type { BlockValue } from '@/components/chat/uiBlocks/catalog';

/** As UiBlock's `useBlockProps`: while a block streams, a node keeps drawing the last props that parsed. */
export function useProps<S extends z.ZodType>(schema: S, value: BlockValue): z.infer<S> | null {
  const parsed = schema.safeParse(value);
  const last = React.useRef<z.infer<S> | null>(null);
  if (parsed.success) last.current = parsed.data;
  return last.current;
}
