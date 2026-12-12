import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  confirmResetPassword,
  confirmSignIn,
  resetPassword,
  signIn,
} from 'aws-amplify/auth';

interface SignInScreenProps {
  onSignedIn: () => Promise<void>;
}

type AuthMode = 'signin' | 'new_password' | 'forgot_request' | 'forgot_confirm';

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
  const [resetCode, setResetCode] = useState('');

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
    <div className="auth-page">
      <main className="auth-card">
        <div className="auth-header">
          <h1>Attendance Desk</h1>
          <p className="auth-subtitle">
            {mode === 'signin' && 'Volunteer sign-in'}
            {mode === 'new_password' && 'Set your own password'}
            {mode === 'forgot_request' && 'Reset your password'}
            {mode === 'forgot_confirm' && 'Enter reset code'}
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

        <p className="auth-footer">Need an account? Ask your event admin.</p>
      </main>
    </div>
  );
}
