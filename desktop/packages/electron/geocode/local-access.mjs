import crypto from 'node:crypto';

// Only password mode makes upstream authenticate every socket; nobody types or uses this password.
export const localServerPassword = crypto.randomBytes(32).toString('base64url');
