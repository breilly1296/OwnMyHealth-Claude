/**
 * Login Page Component
 *
 * Dark-themed sign-in page: branding panel on wide screens, form first on
 * small ones.
 *
 * Validation is done here, not by the browser (`noValidate`): every problem
 * is shown inline next to its field, linked to it for screen readers
 * (aria-invalid / aria-describedby), and focus moves to the first field that
 * needs fixing. Inputs go read-only rather than disabled while a sign-in is in
 * flight, so keyboard focus is never dropped; after a failed attempt focus
 * returns to the (cleared) password field.
 */

import React, { useRef, useState } from 'react';
import {
  Heart,
  Eye,
  EyeOff,
  Mail,
  Lock,
  AlertCircle,
  Loader2,
  Shield,
  FileText,
  TrendingUp,
  Activity,
} from 'lucide-react';
import { logger } from '../../utils/logger';

interface LoginPageProps {
  onLogin: (email: string, password: string) => Promise<void>;
  onDemoLogin?: () => Promise<void>;
  onSwitchToRegister: () => void;
  onForgotPassword?: () => void;
  /** Sends a fresh verification email to the address. When provided, a
   *  sign-in refused because the address is unverified offers it inline —
   *  that state used to be a dead end (the only resend control lived on the
   *  post-registration screen, which a reload loses). */
  onResendVerification?: (email: string) => Promise<void>;
  error: string | null;
  isLoading: boolean;
}

/** Failures that say something about the credentials themselves. Anything
 *  else (offline, timeout, 5xx, rate limit) leaves a correctly typed password
 *  in place for the retry. */
const CREDENTIAL_FAILURE_STATUSES = new Set([401, 403, 423]);

export default function LoginPage({
  onLogin,
  onDemoLogin,
  onSwitchToRegister,
  onForgotPassword,
  onResendVerification,
  error,
  isLoading,
}: LoginPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [capsLockOn, setCapsLockOn] = useState(false);
  // Address whose sign-in was refused as unverified (null = not in that state).
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [resendState, setResendState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Enter in a field submits even while the button is disabled.
    if (isLoading) return;
    setEmailError(null);
    setPasswordError(null);

    // Field-level validation. Both errors render inline below their field;
    // we set them all up-front (instead of returning on first miss) so the
    // user sees every problem in one pass.
    const trimmedEmail = email.trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    let nextEmailError: string | null = null;
    let nextPasswordError: string | null = null;
    if (!trimmedEmail) {
      nextEmailError = 'Email is required';
    } else if (!emailRegex.test(trimmedEmail)) {
      nextEmailError = 'Please enter a valid email address';
    }
    if (!password) {
      nextPasswordError = 'Password is required';
    }
    if (nextEmailError || nextPasswordError) {
      setEmailError(nextEmailError);
      setPasswordError(nextPasswordError);
      (nextEmailError ? emailRef : passwordRef).current?.focus();
      return;
    }

    setUnverifiedEmail(null);
    setResendState('idle');
    try {
      await onLogin(trimmedEmail, password);
    } catch (err) {
      // Keep email so a mistyped password doesn't force re-typing the address.
      // Clear the password only when the server judged the credentials; a
      // dropped connection or a 5xx should not make the user retype a
      // password that may well be right. Either way focus returns to the
      // password field for the retry — the error itself is announced by the
      // alert region above the form.
      const { status, code } = (err ?? {}) as { status?: number; code?: string };
      if (status === undefined || CREDENTIAL_FAILURE_STATUSES.has(status)) {
        setPassword('');
      }
      if (code === 'EMAIL_NOT_VERIFIED') {
        setUnverifiedEmail(trimmedEmail);
      }
      passwordRef.current?.focus();
      // DEV-only log. Error objects can carry request bodies / headers in
      // their nested fields; logging them in production is a leak risk.
      if (import.meta.env.DEV) {
        logger.error('Login failed', { error: err });
      }
    }
  };

  const handleDemoLogin = async () => {
    if (onDemoLogin) {
      try {
        await onDemoLogin();
      } catch (err) {
        if (import.meta.env.DEV) {
          logger.error('Demo login failed', { error: err });
        }
      }
    }
  };

  const handleResendVerification = async () => {
    if (!onResendVerification || !unverifiedEmail || resendState === 'sending') return;
    setResendState('sending');
    try {
      await onResendVerification(unverifiedEmail);
      setResendState('sent');
    } catch {
      setResendState('error');
    }
  };

  const displayError = error;

  // A password typed with Caps Lock on is the commonest cause of a "wrong
  // password"; say so before the attempt is spent.
  const trackCapsLock = (e: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLockOn(typeof e.getModifierState === 'function' && e.getModifierState('CapsLock'));
  };
  const passwordDescribedBy =
    [passwordError ? 'password-error' : null, capsLockOn ? 'password-caps' : null]
      .filter(Boolean)
      .join(' ') || undefined;

  return (
    <div className="min-h-screen bg-slate-950 flex">
      {/* Left Side - Branding */}
      <div className="hidden lg:flex lg:w-1/2 xl:w-3/5 bg-gradient-to-br from-slate-900 via-slate-900 to-slate-950 p-12 flex-col justify-between relative overflow-hidden">
        {/* Background Pattern */}
        <div className="absolute inset-0 opacity-5">
          <div className="absolute top-0 left-0 w-96 h-96 bg-brand-500 rounded-full filter blur-3xl" />
          <div className="absolute bottom-0 right-0 w-96 h-96 bg-wellness-500 rounded-full filter blur-3xl" />
        </div>

        {/* Logo */}
        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 bg-gradient-to-br from-brand-500 to-brand-600 rounded-xl flex items-center justify-center shadow-lg shadow-brand-500/25">
              <Heart className="w-6 h-6 text-white" />
            </div>
            <div>
              <span className="text-2xl font-bold text-white">OwnMyHealth</span>
              <p className="text-sm text-slate-400">Personal Health Platform</p>
            </div>
          </div>
        </div>

        {/* Main Content */}
        <div className="relative z-10 max-w-lg">
          {/* Marketing line, not the page heading: the page is "sign in", and
              this panel is hidden on small screens. */}
          <p className="font-display tracking-tight text-4xl xl:text-5xl font-bold text-white mb-6 leading-tight">
            Take control of your
            <span className="bg-gradient-to-r from-brand-400 to-wellness-400 bg-clip-text text-transparent"> health data</span>
          </p>
          <p className="text-lg text-slate-400 mb-10">
            Track biomarkers, understand your insurance coverage, and make informed decisions about your health journey.
          </p>

          {/* Feature Pills */}
          <div className="grid grid-cols-2 gap-4">
            <div className="flex items-center gap-3 bg-slate-800/50 backdrop-blur-sm rounded-xl p-4 border border-slate-700/50">
              <div className="w-10 h-10 bg-brand-500/20 rounded-lg flex items-center justify-center">
                <Activity className="w-5 h-5 text-brand-400" aria-hidden="true" />
              </div>
              <div>
                <p className="text-white font-medium text-sm">Biomarker Tracking</p>
                <p className="text-slate-400 text-xs">Monitor your vitals</p>
              </div>
            </div>
            <div className="flex items-center gap-3 bg-slate-800/50 backdrop-blur-sm rounded-xl p-4 border border-slate-700/50">
              <div className="w-10 h-10 bg-wellness-500/20 rounded-lg flex items-center justify-center">
                <TrendingUp className="w-5 h-5 text-wellness-400" aria-hidden="true" />
              </div>
              <div>
                <p className="text-white font-medium text-sm">Trend Analysis</p>
                <p className="text-slate-400 text-xs">See your progress</p>
              </div>
            </div>
            <div className="flex items-center gap-3 bg-slate-800/50 backdrop-blur-sm rounded-xl p-4 border border-slate-700/50">
              <div className="w-10 h-10 bg-amber-500/20 rounded-lg flex items-center justify-center">
                <FileText className="w-5 h-5 text-amber-400" aria-hidden="true" />
              </div>
              <div>
                <p className="text-white font-medium text-sm">Lab Reports</p>
                <p className="text-slate-400 text-xs">Upload & extract data</p>
              </div>
            </div>
            <div className="flex items-center gap-3 bg-slate-800/50 backdrop-blur-sm rounded-xl p-4 border border-slate-700/50">
              <div className="w-10 h-10 bg-purple-500/20 rounded-lg flex items-center justify-center">
                <Shield className="w-5 h-5 text-purple-400" aria-hidden="true" />
              </div>
              <div>
                <p className="text-white font-medium text-sm">Insurance Intel</p>
                <p className="text-slate-400 text-xs">Understand coverage</p>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Text */}
        <footer className="relative z-10">
          <p className="text-slate-400 text-sm">
            Encrypted with AES-256. Shared with a provider only when you approve it.
          </p>
        </footer>
      </div>

      {/* Right Side - Login Form */}
      <div className="w-full lg:w-1/2 xl:w-2/5 flex flex-col">
        {/* Mobile Header */}
        <header className="lg:hidden px-6 py-4 sm:py-6 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-gradient-to-br from-brand-500 to-brand-600 rounded-xl flex items-center justify-center shadow-lg shadow-brand-500/25">
              <Heart className="w-5 h-5 text-white" />
            </div>
            <div>
              <span className="text-xl font-bold text-white">OwnMyHealth</span>
              <p className="text-xs text-slate-400">Personal Health Platform</p>
            </div>
          </div>
        </header>

        {/* Mobile Value Proposition — sits BELOW the form (order-3): someone
            on a phone came to sign in, and at 320px the form used to start
            below the fold. */}
        <div className="lg:hidden order-3 px-6 py-6 border-t border-slate-800 bg-slate-900/50">
          <p className="text-xl font-bold text-white mb-2 text-center">
            Take control of your
            <span className="bg-gradient-to-r from-brand-400 to-wellness-400 bg-clip-text text-transparent"> health data</span>
          </p>
          <p className="text-slate-400 text-sm mt-2 mb-4 text-center">
            Upload lab reports, track biomarkers, analyze trends, and understand your insurance coverage — all in one private, encrypted dashboard.
          </p>

          {/* Condensed Feature Pills */}
          <div className="flex flex-wrap justify-center gap-2 mb-4">
            <div className="flex items-center gap-1.5 bg-slate-800/50 rounded-full px-3 py-1.5 border border-slate-700/50">
              <Activity className="w-3.5 h-3.5 text-brand-400" />
              <span className="text-xs text-slate-300">Biomarkers</span>
            </div>
            <div className="flex items-center gap-1.5 bg-slate-800/50 rounded-full px-3 py-1.5 border border-slate-700/50">
              <TrendingUp className="w-3.5 h-3.5 text-wellness-400" />
              <span className="text-xs text-slate-300">Trends</span>
            </div>
            <div className="flex items-center gap-1.5 bg-slate-800/50 rounded-full px-3 py-1.5 border border-slate-700/50">
              <FileText className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-xs text-slate-300">Lab Reports</span>
            </div>
            <div className="flex items-center gap-1.5 bg-slate-800/50 rounded-full px-3 py-1.5 border border-slate-700/50">
              <Shield className="w-3.5 h-3.5 text-purple-400" />
              <span className="text-xs text-slate-300">Insurance</span>
            </div>
          </div>

          {/* Trust Badges */}
          <div className="flex items-center justify-center gap-4 text-xs text-slate-400">
            <div className="flex items-center gap-1">
              <Lock className="w-3 h-3" aria-hidden="true" />
              <span>256-bit encrypted</span>
            </div>
            <div className="flex items-center gap-1">
              <Shield className="w-3 h-3" aria-hidden="true" />
              <span>You control sharing</span>
            </div>
          </div>
        </div>

        {/* Login Form Container */}
        <main id="main-content" className="order-2 flex-1 flex items-center justify-center px-6 py-5 sm:py-8 lg:py-12 lg:px-12">
          <div className="w-full max-w-md">
            {/* Welcome Text — the page heading on every screen size. */}
            <div className="text-center mb-5 sm:mb-8">
              <h1 className="text-2xl font-bold text-white mb-1 sm:mb-2">Welcome back</h1>
              <p className="text-slate-400">Sign in to access your health dashboard</p>
            </div>

            {/* Error Message */}
            {displayError && (
              <div
                id="login-error"
                role="alert"
                aria-live="assertive"
                aria-atomic="true"
                className="mb-6 p-4 bg-red-500/10 border border-red-500/20 rounded-xl flex items-start gap-3"
              >
                <AlertCircle className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-sm text-red-300">{displayError}</p>
              </div>
            )}

            {/* Unverified address: offer the one action that gets the user
                unstuck, right where they are told about it. */}
            {onResendVerification && unverifiedEmail && (
              <div className="mb-6 -mt-3 text-sm">
                {resendState === 'sent' ? (
                  <p role="status" className="text-wellness-400">
                    Verification email sent to {unverifiedEmail}. Follow the link in it, then sign in.
                  </p>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleResendVerification}
                      disabled={resendState === 'sending'}
                      className="inline-flex items-center min-h-[24px] font-semibold text-brand-400 hover:text-brand-300 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 disabled:opacity-60 transition-colors"
                    >
                      {resendState === 'sending' ? 'Sending…' : 'Resend verification email'}
                    </button>
                    {resendState === 'error' && (
                      <p role="alert" className="mt-1 text-red-300">
                        Couldn&apos;t send it — please try again in a moment.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Login Form. noValidate: the inline validation above is the one
                validation path — native bubbles used to pre-empt it, so its
                messages never showed. */}
            <form
              onSubmit={handleSubmit}
              noValidate
              aria-busy={isLoading}
              aria-describedby={displayError ? 'login-error' : undefined}
              className="space-y-4 sm:space-y-5"
            >
              {/* Email Field */}
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-slate-300 mb-2">
                  Email address <span className="text-red-400" aria-hidden="true">*</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    <Mail className="w-5 h-5 text-slate-500" aria-hidden="true" />
                  </div>
                  <input
                    ref={emailRef}
                    id="email"
                    name="email"
                    type="email"
                    inputMode="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (emailError) setEmailError(null);
                      if (unverifiedEmail) setUnverifiedEmail(null);
                    }}
                    maxLength={255}
                    className={`block w-full pl-11 pr-4 py-3 bg-slate-900 border rounded-xl text-white placeholder-slate-400 focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-all read-only:opacity-70 ${
                      emailError ? 'border-red-500/70' : 'border-slate-700'
                    }`}
                    placeholder="you@example.com"
                    readOnly={isLoading}
                    autoComplete="email"
                    required
                    aria-invalid={emailError ? true : undefined}
                    aria-describedby={emailError ? 'email-error' : undefined}
                  />
                </div>
                {emailError && (
                  <p id="email-error" className="mt-1.5 text-sm text-red-300">{emailError}</p>
                )}
              </div>

              {/* Password Field */}
              <div>
                <label htmlFor="password" className="block text-sm font-medium text-slate-300 mb-2">
                  Password <span className="text-red-400" aria-hidden="true">*</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    <Lock className="w-5 h-5 text-slate-500" aria-hidden="true" />
                  </div>
                  <input
                    ref={passwordRef}
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (passwordError) setPasswordError(null);
                    }}
                    maxLength={128}
                    onKeyDown={trackCapsLock}
                    onKeyUp={trackCapsLock}
                    onBlur={() => setCapsLockOn(false)}
                    className={`block w-full pl-11 pr-12 py-3 bg-slate-900 border rounded-xl text-white placeholder-slate-400 focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-all read-only:opacity-70 ${
                      passwordError ? 'border-red-500/70' : 'border-slate-700'
                    }`}
                    placeholder="Enter your password"
                    readOnly={isLoading}
                    autoComplete="current-password"
                    required
                    aria-invalid={passwordError ? true : undefined}
                    aria-describedby={passwordDescribedBy}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-controls="password"
                    className="absolute inset-y-0 right-0 px-3.5 flex items-center rounded-r-xl text-slate-400 hover:text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 transition-colors"
                  >
                    {showPassword ? (
                      <EyeOff className="w-5 h-5" aria-hidden="true" />
                    ) : (
                      <Eye className="w-5 h-5" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {passwordError && (
                  <p id="password-error" className="mt-1.5 text-sm text-red-300">{passwordError}</p>
                )}
                {capsLockOn && (
                  <p id="password-caps" role="status" className="mt-1.5 text-sm text-amber-300">
                    Caps Lock is on
                  </p>
                )}
                {/* After the field, not in the label row: Tab from email now
                    lands on the password, not on this link. */}
                {onForgotPassword && (
                  <div className="mt-2 text-right">
                    <button
                      type="button"
                      onClick={onForgotPassword}
                      className="inline-flex items-center min-h-[24px] text-sm text-brand-400 hover:text-brand-300 font-medium rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 transition-colors"
                    >
                      Forgot password?
                    </button>
                  </div>
                )}
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3.5 px-4 bg-gradient-to-r from-brand-700 to-brand-800 text-white font-semibold rounded-xl hover:from-brand-800 hover:to-brand-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2 shadow-lg shadow-brand-500/25"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                    Signing in...
                  </>
                ) : (
                  'Sign in'
                )}
              </button>
            </form>

            {/* Demo Login Button (dev/staging only — onDemoLogin is undefined in prod) */}
            {onDemoLogin && (
              <button
                type="button"
                onClick={handleDemoLogin}
                disabled={isLoading}
                className="mt-6 w-full py-3.5 px-4 bg-slate-800/50 text-slate-300 font-medium rounded-xl border border-slate-700 hover:bg-slate-800 hover:border-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
              >
                Try Demo Account
              </button>
            )}

            {/* Register Link */}
            <p className="mt-8 text-center text-sm text-slate-400">
              Don't have an account?{' '}
              <button
                type="button"
                onClick={onSwitchToRegister}
                className="inline-flex items-center min-h-[24px] font-semibold text-brand-400 hover:text-brand-300 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 transition-colors"
              >
                Create one
              </button>
            </p>

            {/* Security Notice */}
            <footer className="mt-8 pt-8 border-t border-slate-800">
              <div className="flex items-center justify-center gap-2 text-slate-400 text-xs">
                <Shield className="w-4 h-4" aria-hidden="true" />
                <span>256-bit encrypted. Your health data stays private.</span>
              </div>
            </footer>
          </div>
        </main>
      </div>
    </div>
  );
}
