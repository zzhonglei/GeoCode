import type { AuthJson } from '../lib/source-control/auth-storage.js';

/**
 * Whether the shell leaves the gh CLI's login alone. Upstream runs `gh auth token` and sends that token to GitHub on
 * every status check, so a user who never connected GitHub still has another app's login read and used. In GeoCode it
 * stays off until the user enables it on the GitHub card, which until then only reads whether gh has a login, to offer it.
 */
export const ghCliDisabled = (stored: AuthJson | undefined) => stored === undefined || stored === null || Boolean(stored);
