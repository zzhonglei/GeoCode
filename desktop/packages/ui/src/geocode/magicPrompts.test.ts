import { afterAll, expect, spyOn, test } from 'bun:test';

import { getDefaultMagicPromptTemplate, loadMagicPrompts } from '@/lib/magicPrompts';

const requests: string[] = [];
const fetching = spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
  requests.push(input.toString());
  return new Response('{}', { status: 404 });
});
afterAll(() => fetching.mockRestore());

// Guards against the slash commands, review and commit messages failing: the prompts' read now throws instead of falling
// back to the built-in text, and the endpoint it reads is closed.
test('GeoCode: magic prompts render the built-in text without asking the server', async () => {
  const prompts = await loadMagicPrompts('/repo');
  expect(prompts.render('git.commit.generate.visible')).toBe(getDefaultMagicPromptTemplate('git.commit.generate.visible'));
  expect(requests).toEqual([]);
});
