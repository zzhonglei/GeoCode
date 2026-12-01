import type { NextFunction, Request, Response } from '../lib/shared/http-contracts.js';

// A DNS-rebinding page reaches the server under its own host name.
const LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i;

// The raw header: with trust proxy on, req.hostname would follow X-Forwarded-Host.
export const loopbackHostOnly = (req: Request, res: Response, next: NextFunction) => {
  if (LOOPBACK_HOST.test(req.headers.host ?? '')) {
    next();
    return;
  }
  res.status(403).json({ error: 'Host not allowed' });
};
