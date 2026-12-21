import { Body, Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { clearSession, cookieOptions, setSession } from '../common/session';
import type { LoginPageVM, OtpVerifyPageVM } from '../views/view-models';
import { AuthService, Identity, normalizeEmail, OTP_TTL_MS, safeNext } from './auth.service';

const STATE_COOKIE = 'fde_oauth_state';

const LOGIN_ERRORS: Record<string, string> = {
  not_whitelisted: 'Email Google Anda tidak terdaftar sebagai peserta FDE yang eligible.',
  oauth_state: 'Sesi login Google kedaluwarsa. Silakan coba lagi.',
  oauth_failed: 'Login Google gagal. Silakan coba lagi atau masuk dengan kode OTP.',
  google_disabled: 'Login Google belum diaktifkan. Silakan masuk dengan kode OTP.',
};

/** Tautan "Hubungi admin program": ADMIN_CONTACT_URL, atau mailto ke admin pertama di ADMIN_EMAILS. */
function adminContactUrl(): string {
  if (process.env.ADMIN_CONTACT_URL) return process.env.ADMIN_CONTACT_URL;
  const first = (process.env.ADMIN_EMAILS ?? '').split(',')[0]?.trim();
  return first ? `mailto:${first}` : '#';
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('login')
  login(@Req() req: Request, @Res() res: Response, @Query('next') next?: string, @Query('error') error?: string) {
    if (req.user) return res.redirect(safeNext(next, '/'));
    const nextPath = safeNext(next, '');
    const vm: LoginPageVM = {
      googleUrl: this.auth.googleEnabled ? `/auth/google${nextPath ? `?next=${encodeURIComponent(nextPath)}` : ''}` : null,
      otpRequestUrl: '/auth/otp/request',
      next: nextPath,
      error: error ? (LOGIN_ERRORS[error] ?? 'Login gagal. Silakan coba lagi.') : null,
      adminContactUrl: adminContactUrl(),
    };
    res.render('pages/login', vm);
  }

  private otpPage(email: string, next: string | undefined, error?: string): OtpVerifyPageVM {
    return {
      email,
      next: safeNext(next, ''),
      verifyUrl: '/auth/otp/verify',
      restartUrl: '/auth/login',
      ttlMinutes: OTP_TTL_MS / 60_000,
      error,
    };
  }

  // ── OTP ───────────────────────────────────────────────────────────────
  @Post('otp/request')
  @HttpCode(200)
  async otpRequest(@Body() body: { email?: string; next?: string }, @Res() res: Response) {
    const email = normalizeEmail(body.email ?? '');
    await this.auth.requestOtp(email);
    res.render('pages/otp-verify', this.otpPage(email, body.next));
  }

  @Post('otp/verify')
  @HttpCode(200)
  async otpVerify(@Body() body: { email?: string; code?: string; next?: string }, @Res() res: Response) {
    const identity = await this.auth.verifyOtp(body.email ?? '', body.code ?? '');
    if (!identity) {
      return res
        .status(400)
        .render(
          'pages/otp-verify',
          this.otpPage(
            normalizeEmail(body.email ?? ''),
            body.next,
            'Kode salah, kedaluwarsa, atau terlalu banyak percobaan. Minta kode baru bila perlu.',
          ),
        );
    }
    this.startSession(res, identity, body.next);
  }

  // ── Google OAuth ──────────────────────────────────────────────────────
  @Get('google')
  google(@Res() res: Response, @Query('next') next?: string) {
    if (!this.auth.googleEnabled) return res.redirect('/auth/login?error=google_disabled');
    const state = randomBytes(24).toString('base64url');
    res.cookie(STATE_COOKIE, { state, next: safeNext(next, '') }, cookieOptions(10 * 60_000));
    res.redirect(this.auth.googleAuthUrl(state));
  }

  @Get('google/callback')
  async googleCallback(
    @Req() req: Request,
    @Res() res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
  ) {
    const saved = req.signedCookies?.[STATE_COOKIE] as { state: string; next: string } | false | undefined;
    res.clearCookie(STATE_COOKIE, { ...cookieOptions(), maxAge: undefined });
    if (!code || !saved || saved.state !== state) return res.redirect('/auth/login?error=oauth_state');

    const email = await this.auth.googleEmailFromCode(code);
    if (!email) return res.redirect('/auth/login?error=oauth_failed');
    const identity = await this.auth.resolveIdentity(email);
    if (!identity) return res.redirect('/auth/login?error=not_whitelisted');
    this.startSession(res, identity, saved.next);
  }

  @Post('logout')
  logout(@Res() res: Response) {
    clearSession(res);
    res.redirect('/auth/login');
  }

  private startSession(res: Response, identity: Identity, next?: string) {
    setSession(res, identity);
    res.redirect(safeNext(next, identity.role === 'admin' ? '/admin' : '/projects'));
  }
}
