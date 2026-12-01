import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { z } from 'zod';

import { buildHtmlRenderDocument } from '@/components/chat/message/parts/htmlRender';
import type { JsonValue } from '@/lib/opencode/model';

const { ANSWER_ELEMENT, ANSWER_NAMES } = await import('./pageMaps');

const asked = { waiting: true, answer: { ids: [2, 8] } };
const declinePlaced = z.object({ type: z.literal('openchamber:html-render:decline-placed') });

// A page as the chat builds it. happy-dom's parser loses the scripts after upstream's bootstrap, which a browser reads
// whole, so the parts the drawing tools and the answer's names depend on are taken out of it: where the page stands on
// its answer, and upstream's answer script right after it.
const built = buildHtmlRenderDocument('<!doctype html><html><head></head><body></body></html>', { appearance: 'light', variables: {} }, { answerState: asked });
const [, state, answerScript] = new RegExp(`<script type="application/json" id="${ANSWER_ELEMENT}">([\\s\\S]*?)</script><script>([\\s\\S]*?)</script>`).exec(built) ?? [];

// Guards against an upstream merge renaming the object pages answer through, or the element a page learns from that it
// waits for an answer: geocode.submit, the name the agent is taught, would send nothing, and the drawing tools would
// take every page for one that no longer waits and hide themselves.
test('GeoCode: a page answers through geocode.submit and reads geocode.answer', () => {
  // happy-dom runs a page's scripts only when asked, from version 20.
  const page = new Window({ url: 'http://localhost/', settings: { enableJavaScriptEvaluation: true } });
  const sent: JsonValue[] = [];
  // Upstream's answer script holds back in a window that is not a frame, as a page saved with the download button is.
  Object.defineProperty(page, 'parent', { value: { postMessage: (message: JsonValue) => sent.push(message) } });
  const own = 'geocode.submit({ ids: [2] }, "Area 2"); parent.postMessage({ shown: geocode.answer }, "*");';
  page.document.write(`<!doctype html><html><head><script type="application/json" id="${ANSWER_ELEMENT}">${state}</script><script>${answerScript}</script>${ANSWER_NAMES}<script>${own}</script></head><body></body></html>`);
  // Upstream's script also reports where it put its Decline button, which says nothing about the answer.
  const answers = sent.filter((message) => !declinePlaced.safeParse(message).success);
  expect(answers).toMatchObject([{ method: 'ui/message', params: { _meta: { 'openchamber/data': { ids: [2] } } } }, { shown: asked.answer }]);
  page.happyDOM.abort();
});
