import type { Request, Response, NextFunction, CookieOptions } from 'express';

export const SESSION_COOKIE = 'fde_session';

export type Role = 'student' | 'admin';

export interface SessionUser {
  uid: string; // students.id atau admins.id
  email: string;
  name?: string | null;
  role: Role;
  exp: number; // epoch ms
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: SessionUser;
    rawBody?: Buffer;
  }
}

export function cookieOptions(maxAgeMs?: number): CookieOptions {
  return {
    httpOnly: true,
    signed: true,
    sameSite: 'lax', // menahan POST lintas-situs (CSRF) untuk endpoint form/HTMX
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
  };
}

export function setSession(res: Response, user: Omit<SessionUser, 'exp'>) {
  const ttlMs = Number(process.env.SESSION_TTL_HOURS ?? 12) * 3600_000;
  const session: SessionUser = { ...user, exp: Date.now() + ttlMs };
  res.cookie(SESSION_COOKIE, session, cookieOptions(ttlMs));
}

export function clearSession(res: Response) {
  res.clearCookie(SESSION_COOKIE, { ...cookieOptions(), maxAge: undefined });
}

/** Membaca cookie bertanda tangan → req.user. Cookie yang dipalsukan menghasilkan `false` dari cookie-parser. */
export function sessionMiddleware(req: Request, res: Response, next: NextFunction) {
  const raw = req.signedCookies?.[SESSION_COOKIE] as SessionUser | false | undefined;
  if (raw && typeof raw === 'object' && raw.exp > Date.now() && raw.uid && raw.role) {
    req.user = raw;
  } else if (raw !== undefined) {
    clearSession(res);
  }
  res.locals.currentUser = req.user ?? null;
  res.locals.currentPath = req.path;
  next();
}

export const isHtmx = (req: Request) => req.get('HX-Request') === 'true';
