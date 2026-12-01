import { expect, test } from 'bun:test';

import { isRunnableLanguage } from '@/lib/opencode/reply-command';

// Guards against a reply's shell block getting a Run button: the composer's shell mode is closed, and a click should
// not run a command the agent wrote.
test('GeoCode: no code block in a reply is runnable', () => {
  for (const language of ['bash', 'sh', 'shell', 'zsh', 'BASH']) expect(isRunnableLanguage(language)).toBe(false);
});
