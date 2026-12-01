import { CHATS_SCOPE_PUBLIC_ID } from '../lib/scheduled-tasks/chats-scope.js';

// A model repeats the names it sees, so it gets GeoCode's; the interface and stored scheduled tasks keep upstream's.
export const MODEL_CHATS_ID = 'geocode:chats';

// Only a value that is the id itself matches: inside a longer string its quotes are escaped.
const swap = <Value>(value: Value, from: string, to: string): Value =>
  value === undefined ? value : JSON.parse(JSON.stringify(value).replaceAll(JSON.stringify(from), JSON.stringify(to)));

/** Runs a control action for an agent: its input and its result name Chats as the agent does. */
export const withModelChatsId = async <Input, Result>(input: Input, run: (input: Input) => Promise<Result>): Promise<Result> =>
  swap(await run(swap(input, MODEL_CHATS_ID, CHATS_SCOPE_PUBLIC_ID)), CHATS_SCOPE_PUBLIC_ID, MODEL_CHATS_ID);
