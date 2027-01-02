import { expect, test } from 'bun:test';
import fs from 'node:fs';

import { opencodeNamespaceTool } from '@/lib/opencode/opencode-namespace-tools';

import { GEO_TOOLS } from './geoTools';

const kernel = new URL('../../../../../kernel/packages/core/src/geocode/', import.meta.url);

// Guards against a geo tool the kernel adds or renames, which the conversation would show as an unknown tool.
test('GeoCode: the interface knows every geo tool the kernel has', () => {
  const tools = fs.readdirSync(kernel)
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) => [...fs.readFileSync(new URL(file, kernel), 'utf8').matchAll(/^export const \w*[nN]ame = "(\w+)"$/gm)].map((match) => match[1]));
  expect([...GEO_TOOLS].sort()).toEqual(tools.sort());
});

// Guards against the namespace the kernel moves OpenCode's own tools into and the one the interface knows them by
// parting: the chat would show each as an unknown tool.
test("GeoCode: the interface knows the kernel's own tools by the namespace it gives them", () => {
  const namespace = fs.readFileSync(new URL('tools.ts', kernel), 'utf8').match(/^const namespace = "(\w+)"$/m)?.[1];
  expect(opencodeNamespaceTool(`${namespace}_session_rename`)).toBe('session_rename');
});
