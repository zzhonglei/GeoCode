import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { Streamdown } from 'streamdown';

import { sessionLinkText } from '@/components/chat/composer/sessionReferences';
import { getMarkdownProcessingOptions } from '@/components/chat/markdown/streamdownPlugins';
import { findSessionLinks } from '@/lib/sessionLinks';

// What an older message holds: the link upstream's composer wrote.
const OLDER = 'openchamber://session/ses_rivers';

const linksIn = (markdown: string): (string | null)[] => {
  const html = renderToStaticMarkup(
    <Streamdown
      mode="static" parseIncompleteMarkdown={false} controls={false} {...getMarkdownProcessingOptions(false, false)} urlTransform={(value) => value}
      components={{ a: ({ node: _node, ...props }) => <a {...props} /> }}
    >
      {markdown}
    </Streamdown>,
  );
  const body = new Window().document.createElement('div');
  body.innerHTML = html;
  return [...body.querySelectorAll('a')].map((anchor) => anchor.getAttribute('href'));
};

// Guards against a session mention naming OpenChamber in the text the model reads, and against the mentions older
// messages hold no longer reading as mentions.
test('GeoCode: a session mention links under GeoCode\'s name, and an older one still reads as a mention', () => {
  const mention = sessionLinkText('ses_roads');
  expect(mention).not.toContain('openchamber');
  const sessions = findSessionLinks(`compare ${mention} with ${OLDER}.`, []).map((range) => range.target.sessionId);
  expect(sessions).toEqual(['ses_roads', 'ses_rivers']);
});

// Guards against a reply's session link, either name, left as text or dropped by the link policy, and against a link
// under GeoCode's name that is no session being kept for another program to open.
test('GeoCode: a reply links a session under either name, and no other link under GeoCode\'s', () => {
  const mention = sessionLinkText('ses_roads');
  expect(linksIn(`See ${mention} and ${OLDER}`)).toEqual([mention, OLDER]);
  expect(linksIn(`[roads](${mention}) and [elsewhere](geocode://elsewhere)`)).toEqual([mention, null]);
});
