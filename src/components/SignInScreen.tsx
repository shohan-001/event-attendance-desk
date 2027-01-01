import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  confirmResetPassword,
  confirmSignIn,
  confirmSignUp,
  resendSignUpCode,
  resetPassword,
  signIn,
  signUp,
} from 'aws-amplify/auth';

interface SignInScreenProps {
  onSignedIn: () => Promise<void>;
}

type AuthMode =
  | 'signin'
  | 'signup'
  | 'confirm_signup'
  | 'new_password'
  | 'forgot_request'
  | 'forgot_confirm';

const TURNSTILE_SITE_KEY = (
  import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined
)?.trim();

function formatAuthError(err: unknown): string {
  const error = err as { name?: string; message?: string } | undefined;
  const name = error?.name ?? '';
  const msg = error?.message ?? '';

  if (name === 'NotAuthorizedException' || /incorrect username or password/i.test(msg)) {
    return 'Incorrect email or password. Check for typos or use Forgot password below.';
  }
  if (name === 'UserNotFoundException') {
    return 'No account matches that email. Check the address or ask your event admin.';
  }
  if (name === 'UserDisabledException' || /disabled/i.test(msg)) {
    return 'This account is disabled. Ask your event admin to re-enable it.';
  }
  if (name === 'CodeMismatchException') {
    return 'That reset code did not match. Check the latest code sent to your email.';
  }
  if (name === 'ExpiredCodeException') {
    return 'That reset code has expired. Request a new code and try again.';
  }
  if (name === 'LimitExceededException') {
    return 'Too many attempts. Wait a few minutes before trying again.';
  }
  if (name === 'InvalidPasswordException') {
    return 'Password does not meet all rules listed above. Adjust it and try again.';
  }
  if (/network|failed to fetch/i.test(msg)) {
    return 'No internet connection. Check your connection and try again.';
  }
  return msg || 'Could not complete sign-in. Try again.';
}

function checkPasswordRules(pw: string) {
  return {
    length: pw.length >= 8,
    caseMix: /[A-Z]/.test(pw) && /[a-z]/.test(pw),
    number: /\d/.test(pw),
    symbol: /[^A-Za-z0-9]/.test(pw),
  };
}

function PasswordRulesList({ password }: { password: string }) {
  const rules = checkPasswordRules(password);
  const items = [
    { key: 'length', met: rules.length, text: 'At least 8 characters' },
    { key: 'caseMix', met: rules.caseMix, text: 'Both uppercase and lowercase letters' },
    { key: 'number', met: rules.number, text: 'At least one number' },
    { key: 'symbol', met: rules.symbol, text: 'At least one symbol (e.g. ! @ # $)' },
  ];

  return (
    <ul className="password-rules" aria-label="Password requirements">
      {items.map((item) => (
        <li key={item.key} className={item.met ? 'rule-met' : undefined}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            {item.met ? (
              <path
                d="M3 8.5L6.5 12L13 4.5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : (
              <circle cx="8" cy="8" r="3" stroke="currentColor" strokeWidth="1.5" />
            )}
          </svg>
          <span>{item.text}</span>
        </li>
      ))}
    </ul>
  );
}

export function SignInScreen({ onSignedIn }: SignInScreenProps) {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [clubName, setClubName] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileRef = useRef<HTMLDivElement | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const emailRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);

  // Read one-time #invite=... hash fragment (never sent to servers), pre-fill, and immediately clear URL hash
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash.startsWith('#invite=')) return;
    try {
      const encoded = hash.slice('#invite='.length).replace(/-/g, '+').replace(/_/g, '/');
      const padded = encoded + '='.repeat((4 - (encoded.length % 4)) % 4);
      const binary = atob(padded);
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
        e?: string;
        p?: string;
      };
      if (parsed.e && parsed.p) {
        setEmail(parsed.e);
        setPassword(parsed.p);
        setInfo('Invite link loaded. Tap Sign in to set your own password.');
      }
    } catch {
      // Ignore malformed invite hash
    } finally {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search
      );
    }
  }, []);

  function clearFeedback() {
    setError(null);
    setInfo(null);
    setFieldErrors({});
  }

  // Load Cloudflare Turnstile widget on the Sign-up form when VITE_TURNSTILE_SITE_KEY is set
  useEffect(() => {
    if (mode !== 'signup' || !TURNSTILE_SITE_KEY) return;
    setTurnstileToken('');

    const w = window as unknown as {
      turnstile?: {
        render: (
          el: HTMLElement,
          opts: { sitekey: string; callback: (token: string) => void }
        ) => string;
        remove: (id: string) => void;
      };
    };

    let widgetId: string | null = null;
    const mount = () => {
      if (!turnstileRef.current || !w.turnstile) return;
      widgetId = w.turnstile.render(turnstileRef.current, {
        sitekey: TURNSTILE_SITE_KEY,
        callback: (token: string) => setTurnstileToken(token),
      });
    };

    if (w.turnstile) {
      mount();
    } else {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.onload = mount;
      document.head.appendChild(script);
    }

    return () => {
      if (widgetId && w.turnstile) {
        try {
          w.turnstile.remove(widgetId);
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [mode]);

  async function handleSignUp(e: FormEvent) {
    e.preventDefault();
    clearFeedback();

    const errs: Record<string, string> = {};
    if (!clubName.trim()) errs.clubName = 'Enter your club or organization name.';
    if (!displayName.trim()) errs.displayName = 'Enter your full name.';
    if (!email.trim() || !email.includes('@')) {
      errs.email = 'Enter a valid email address.';
    }
    const rules = checkPasswordRules(password);
    if (!rules.length || !rules.caseMix || !rules.number || !rules.symbol) {
      errs.password = 'Meet all four password rules below.';
    }
    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      errs.turnstile = 'Complete the verification check above.';
    }

    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    setSubmitting(true);
    try {
      const res = await signUp({
        username: email.trim().toLowerCase(),
        password,
        options: {
          userAttributes: {
            email: email.trim().toLowerCase(),
            name: displayName.trim(),
          },
          clientMetadata: turnstileToken ? { turnstileToken } : undefined,
        },
      });

      if (res.isSignUpComplete) {
        const signed = await signIn({
          username: email.trim().toLowerCase(),
          password,
        });
        if (signed.isSignedIn) {
          await onSignedIn();
          return;
        }
      }

      setInfo(
        `Verification code sent to ${email.trim().toLowerCase()}. Enter the 6-digit code from your inbox.`
      );
      setMode('confirm_signup');
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmSignUp(e: FormEvent) {
    e.preventDefault();
    clearFeedback();

    if (!verifyCode.trim()) {
      setFieldErrors({ verifyCode: 'Enter the 6-digit code from your email.' });
      return;
    }

    setSubmitting(true);
    try {
      await confirmSignUp({
        username: email.trim().toLowerCase(),
        confirmationCode: verifyCode.trim(),
        options: {
          clientMetadata: {
            clubName: clubName.trim(),
          },
        },
      });

      try {
        if (clubName.trim()) {
          window.localStorage.setItem('deskpass_pending_org_name', clubName.trim());
        }
      } catch {
        // Ignore storage restrictions
      }

      const signed = await signIn({
        username: email.trim().toLowerCase(),
        password,
      });
      if (signed.isSignedIn) {
        await onSignedIn();
      } else {
        setMode('signin');
        setInfo('Email verified! Sign in with your email and password.');
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendCode() {
    clearFeedback();
    setSubmitting(true);
    try {
      await resendSignUpCode({ username: email.trim().toLowerCase() });
      setInfo(`New verification code sent to ${email.trim().toLowerCase()}.`);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignIn(e: FormEvent) {
    e.preventDefault();
    clearFeedback();

    const errs: Record<string, string> = {};
    if (!email.trim()) errs.email = 'Enter your email address.';
    if (!password) errs.password = 'Enter your password.';
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      if (errs.email) emailRef.current?.focus();
      else passwordRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const result = await signIn({
        username: email.trim(),
        password,
      });

      if (result.isSignedIn) {
        await onSignedIn();
        return;
      }

      if (
        result.nextStep.signInStep ===
        'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED'
      ) {
        setMode('new_password');
        return;
      }

      setError(
        `Extra verification is required (${result.nextStep.signInStep}). Ask your event admin for help.`
      );
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmNewPassword(e: FormEvent) {
    e.preventDefault();
    clearFeedback();

    const rules = checkPasswordRules(newPassword);
    if (!rules.length || !rules.caseMix || !rules.number || !rules.symbol) {
      setFieldErrors({
        newPassword: 'Meet all four password rules above before continuing.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const options = displayName.trim()
        ? { userAttributes: { name: displayName.trim() } }
        : undefined;
      const result = await confirmSignIn({
        challengeResponse: newPassword,
        options,
      });
      if (result.isSignedIn) {
        await onSignedIn();
      } else {
        setError('Could not finish setting your password. Try signing in again.');
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleForgotRequest(e: FormEvent) {
    e.preventDefault();
    clearFeedback();

    if (!email.trim()) {
      setFieldErrors({ email: 'Enter your account email to receive a reset code.' });
      emailRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      await resetPassword({ username: email.trim() });
      setInfo(`Reset code sent to ${email.trim()}. Check your inbox.`);
      setMode('forgot_confirm');
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleForgotConfirm(e: FormEvent) {
    e.preventDefault();
    clearFeedback();

    const errs: Record<string, string> = {};
    if (!resetCode.trim()) errs.resetCode = 'Enter the code from your email.';
    const rules = checkPasswordRules(newPassword);
    if (!rules.length || !rules.caseMix || !rules.number || !rules.symbol) {
      errs.newPassword = 'Meet all four password rules above.';
    }
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    setSubmitting(true);
    try {
      await confirmResetPassword({
        username: email.trim(),
        confirmationCode: resetCode.trim(),
        newPassword,
      });
      setPassword('');
      setNewPassword('');
      setResetCode('');
      setMode('signin');
      setInfo('Password updated. Sign in with your new password.');
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-split">
      <aside className="auth-showcase" aria-label="DeskPass overview">
        <div className="auth-aurora-layer" aria-hidden="true">
          <div className="auth-aurora-a" />
          <div className="auth-aurora-b" />
          <div className="auth-dot-overlay" />
        </div>

        <div className="auth-showcase-inner">
          <div className="auth-showcase-brand">
            <img
              src="/icon.svg"
              alt=""
              width="32"
              height="32"
              className="auth-brand-logo"
            />
            <span>DeskPass</span>
          </div>

          <div className="auth-showcase-hero">
            <h1>Live event check-in for every volunteer phone.</h1>
            <p>
              Import any Google Form sheet, scan student IDs, and sync arrivals
              in real time—even when venue Wi-Fi drops.
            </p>
          </div>

          <div className="auth-preview-card" aria-hidden="true">
            <div className="auth-preview-top">
              <span className="auth-preview-title">Annual Tech Meetup</span>
              <span className="auth-preview-live">
                <span className="live-dot" />
                Live synced
              </span>
            </div>

            <div className="auth-preview-bar-meta">
              <span>
                <strong>53</strong> / 63 present
              </span>
              <span>84%</span>
            </div>
            <div className="auth-preview-track">
              <div className="auth-preview-fill" />
            </div>

            <div className="auth-preview-row">
              <div className="auth-preview-left">
                <span className="auth-preview-av">AP</span>
                <div>
                  <div className="auth-preview-name">Asha Perera</div>
                  <div className="auth-preview-sub">CS2024001 · Vegetarian</div>
                </div>
              </div>
              <span className="auth-preview-btn">Check in</span>
            </div>

            <div className="auth-preview-row">
              <div className="auth-preview-left">
                <span className="auth-preview-av">NF</span>
                <div>
                  <div className="auth-preview-name">Nimal Fernando</div>
                  <div className="auth-preview-sub">CS2024003 · Vegan</div>
                </div>
              </div>
              <span className="auth-preview-status">Present · 14:42</span>
            </div>
          </div>

          <div className="auth-showcase-foot">
            <span>Free club workspaces</span>
            <span>QR &amp; barcode scan</span>
            <span>Offline queue</span>
          </div>
        </div>
      </aside>

      <main className="auth-form-pane">
        <div className="auth-form-box">
          {(mode === 'signin' || mode === 'signup') && (
            <div
              className="auth-mode-switch"
              role="tablist"
              aria-label="Account mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signin'}
                onClick={() => {
                  clearFeedback();
                  setMode('signin');
                }}
              >
                Sign in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                onClick={() => {
                  clearFeedback();
                  setMode('signup');
                }}
              >
                Create workspace
              </button>
            </div>
          )}

          <div className="auth-header">
            <h2>
              {mode === 'signin' && 'Sign in to DeskPass'}
              {mode === 'signup' && 'Create a free workspace'}
              {mode === 'confirm_signup' && 'Verify your email'}
              {mode === 'new_password' && 'Set your own password'}
              {mode === 'forgot_request' && 'Reset your password'}
              {mode === 'forgot_confirm' && 'Enter reset code'}
            </h2>
            <p className="auth-subtitle">
              {mode === 'signin' &&
                'Open your event check-in desk or volunteer account.'}
              {mode === 'signup' &&
                'Isolated club workspace with 3 free events and 500 attendees each.'}
              {mode === 'confirm_signup' &&
                'Enter the 6-digit verification code sent to your inbox.'}
              {mode === 'new_password' &&
                'Choose your own password before entering the desk.'}
              {mode === 'forgot_request' &&
                'We will send a password reset code to your email.'}
              {mode === 'forgot_confirm' &&
                'Enter the code from your email and choose a new password.'}
            </p>
          </div>

        {info && (
          <div className="banner banner-ok" role="status">
            {info}
          </div>
        )}

        {error && (
          <div className="banner banner-error" role="alert">
            {error}
          </div>
        )}

        {mode === 'signin' && (
          <form onSubmit={handleSignIn} noValidate>
            <div className="field">
              <label htmlFor="signin-email">Email</label>
              <input
                ref={emailRef}
                id="signin-email"
                type="email"
                autoComplete="username"
                aria-invalid={Boolean(fieldErrors.email)}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: '' }));
                }}
              />
              {fieldErrors.email && (
                <p className="field-error">{fieldErrors.email}</p>
              )}
            </div>

            <div className="field">
              <label htmlFor="signin-password">Password</label>
              <div className="password-wrap">
                <input
                  ref={passwordRef}
                  id="signin-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  aria-invalid={Boolean(fieldErrors.password)}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) {
                      setFieldErrors((p) => ({ ...p, password: '' }));
                    }
                  }}
                />
                <button
                  type="button"
                  className="password-toggle"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {fieldErrors.password && (
                <p className="field-error">{fieldErrors.password}</p>
              )}
            </div>

            <button
              type="submit"
              className="btn-primary"
              style={{ width: '100%' }}
              disabled={submitting}
            >
              {submitting ? 'Signing in...' : 'Sign in'}
            </button>

            <div style={{ textAlign: 'center', marginTop: '8px' }}>
              <button
                type="button"
                className="btn-link"
                onClick={() => {
                  clearFeedback();
                  setMode('forgot_request');
                }}
              >
                Forgot password?
              </button>
            </div>
          </form>
        )}

        {mode === 'new_password' && (
          <form onSubmit={handleConfirmNewPassword} noValidate>
            <p className="muted" style={{ marginTop: 0 }}>
              Your admin gave you a temporary password. Choose a password only
              you know before continuing.
            </p>

            <PasswordRulesList password={newPassword} />

            <div className="field">
              <label htmlFor="new-display-name">
                Your name (shown when you check students in)
              </label>
              <input
                id="new-display-name"
                type="text"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Nimal"
              />
            </div>

            <div className="field">
              <label htmlFor="new-password">New password</label>
              <div className="password-wrap">
                <input
                  id="new-password"
                  type={showNewPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  aria-invalid={Boolean(fieldErrors.newPassword)}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="password-toggle"
                  aria-pressed={showNewPassword}
                  aria-label={
                    showNewPassword ? 'Hide new password' : 'Show new password'
                  }
                  onClick={() => setShowNewPassword((v) => !v)}
                >
                  {showNewPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {fieldErrors.newPassword && (
                <p className="field-error">{fieldErrors.newPassword}</p>
              )}
            </div>

            <button
              type="submit"
              className="btn-primary"
              style={{ width: '100%' }}
              disabled={submitting}
            >
              {submitting ? 'Saving password...' : 'Save password and sign in'}
            </button>
          </form>
        )}

        {mode === 'forgot_request' && (
          <form onSubmit={handleForgotRequest} noValidate>
            <p className="muted" style={{ marginTop: 0 }}>
              Enter your email address and we will send a 6-digit reset code.
            </p>

            <div className="field">
              <label htmlFor="reset-email">Email</label>
              <input
                ref={emailRef}
                id="reset-email"
                type="email"
                autoComplete="username"
                aria-invalid={Boolean(fieldErrors.email)}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              {fieldErrors.email && (
                <p className="field-error">{fieldErrors.email}</p>
              )}
            </div>

            <button
              type="submit"
              className="btn-primary"
              style={{ width: '100%' }}
              disabled={submitting}
            >
              {submitting ? 'Sending code...' : 'Send reset code'}
            </button>

            <div style={{ textAlign: 'center', marginTop: '8px' }}>
              <button
                type="button"
                className="btn-link"
                onClick={() => {
                  clearFeedback();
                  setMode('signin');
                }}
              >
                Back to sign in
              </button>
            </div>
          </form>
        )}

        {mode === 'forgot_confirm' && (
          <form onSubmit={handleForgotConfirm} noValidate>
            <PasswordRulesList password={newPassword} />

            <div className="field">
              <label htmlFor="reset-code">Reset code</label>
              <input
                id="reset-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-invalid={Boolean(fieldErrors.resetCode)}
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value)}
              />
              {fieldErrors.resetCode && (
                <p className="field-error">{fieldErrors.resetCode}</p>
              )}
            </div>

            <div className="field">
              <label htmlFor="reset-new-password">New password</label>
              <div className="password-wrap">
                <input
                  id="reset-new-password"
                  type={showNewPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  aria-invalid={Boolean(fieldErrors.newPassword)}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="password-toggle"
                  aria-pressed={showNewPassword}
                  aria-label={
                    showNewPassword ? 'Hide new password' : 'Show new password'
                  }
                  onClick={() => setShowNewPassword((v) => !v)}
                >
                  {showNewPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {fieldErrors.newPassword && (
                <p className="field-error">{fieldErrors.newPassword}</p>
              )}
            </div>

            <button
              type="submit"
              className="btn-primary"
              style={{ width: '100%' }}
              disabled={submitting}
            >
              {submitting ? 'Updating password...' : 'Update password'}
            </button>

            <div style={{ textAlign: 'center', marginTop: '8px' }}>
              <button
                type="button"
                className="btn-link"
                onClick={() => {
                  clearFeedback();
                  setMode('signin');
                }}
              >
                Back to sign in
              </button>
            </div>
          </form>
        )}

        {mode === 'signup' && (
          <form onSubmit={handleSignUp} noValidate>
            <div className="field">
              <label htmlFor="signup-club">Club or organization name</label>
              <input
                id="signup-club"
                type="text"
                placeholder="e.g. Robotics Society"
                aria-invalid={Boolean(fieldErrors.clubName)}
                value={clubName}
                onChange={(e) => {
                  setClubName(e.target.value);
                  if (fieldErrors.clubName) {
                    setFieldErrors((p) => ({ ...p, clubName: '' }));
                  }
                }}
              />
              {fieldErrors.clubName && (
                <p className="field-error">{fieldErrors.clubName}</p>
              )}
            </div>

            <div className="field">
              <label htmlFor="signup-name">Your full name</label>
              <input
                id="signup-name"
                type="text"
                autoComplete="name"
                aria-invalid={Boolean(fieldErrors.displayName)}
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  if (fieldErrors.displayName) {
                    setFieldErrors((p) => ({ ...p, displayName: '' }));
                  }
                }}
              />
              {fieldErrors.displayName && (
                <p className="field-error">{fieldErrors.displayName}</p>
              )}
            </div>

            <div className="field">
              <label htmlFor="signup-email">Email</label>
              <input
                id="signup-email"
                type="email"
                autoComplete="email"
                aria-invalid={Boolean(fieldErrors.email)}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (fieldErrors.email) {
                    setFieldErrors((p) => ({ ...p, email: '' }));
                  }
                }}
              />
              {fieldErrors.email && (
                <p className="field-error">{fieldErrors.email}</p>
              )}
            </div>

            <div className="field">
              <label htmlFor="signup-password">Password</label>
              <div className="password-wrap">
                <input
                  id="signup-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  aria-invalid={Boolean(fieldErrors.password)}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) {
                      setFieldErrors((p) => ({ ...p, password: '' }));
                    }
                  }}
                />
                <button
                  type="button"
                  className="password-toggle"
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {fieldErrors.password && (
                <p className="field-error">{fieldErrors.password}</p>
              )}
            </div>

            <PasswordRulesList password={password} />

            {TURNSTILE_SITE_KEY && (
              <div className="field">
                <div ref={turnstileRef} />
                {fieldErrors.turnstile && (
                  <p className="field-error">{fieldErrors.turnstile}</p>
                )}
              </div>
            )}

            <button
              type="submit"
              className="btn-primary"
              style={{ width: '100%' }}
              disabled={submitting}
            >
              {submitting ? 'Creating workspace...' : 'Create free workspace'}
            </button>
          </form>
        )}

        {mode === 'confirm_signup' && (
          <form onSubmit={handleConfirmSignUp} noValidate>
            <div className="field">
              <label htmlFor="verify-code">6-digit verification code</label>
              <input
                id="verify-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-invalid={Boolean(fieldErrors.verifyCode)}
                value={verifyCode}
                onChange={(e) => {
                  setVerifyCode(e.target.value);
                  if (fieldErrors.verifyCode) {
                    setFieldErrors((p) => ({ ...p, verifyCode: '' }));
                  }
                }}
              />
              {fieldErrors.verifyCode && (
                <p className="field-error">{fieldErrors.verifyCode}</p>
              )}
            </div>

            <button
              type="submit"
              className="btn-primary"
              style={{ width: '100%' }}
              disabled={submitting}
            >
              {submitting ? 'Verifying...' : 'Verify and open workspace'}
            </button>

            <div className="row-between" style={{ marginTop: '12px' }}>
              <button
                type="button"
                className="btn-link"
                disabled={submitting}
                onClick={() => void handleResendCode()}
              >
                Resend code
              </button>
              <button
                type="button"
                className="btn-link"
                onClick={() => {
                  clearFeedback();
                  setMode('signin');
                }}
              >
                Back to sign in
              </button>
            </div>
          </form>
        )}

        <p className="auth-footer">
          {mode === 'signup' ? (
            <>
              Already have a workspace?{' '}
              <button
                type="button"
                className="btn-link"
                style={{ minHeight: 'auto', display: 'inline' }}
                onClick={() => {
                  clearFeedback();
                  setMode('signin');
                }}
              >
                Sign in
              </button>
            </>
          ) : (
            <>
              Organizing an event?{' '}
              <button
                type="button"
                className="btn-link"
                style={{ minHeight: 'auto', display: 'inline' }}
                onClick={() => {
                  clearFeedback();
                  setMode('signup');
                }}
              >
                Create a free workspace
              </button>
            </>
          )}
        </p>
        </div>
      </main>
    </div>
  );
}
