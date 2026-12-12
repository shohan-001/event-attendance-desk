import { useState, type FormEvent } from 'react';
import { confirmSignIn, signIn } from 'aws-amplify/auth';

interface SignInScreenProps {
  onSignedIn: () => Promise<void>;
}

export function SignInScreen({ onSignedIn }: SignInScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [needsNewPassword, setNeedsNewPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignIn(e: FormEvent) {
    e.preventDefault();
    setError(null);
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
        setNeedsNewPassword(true);
        return;
      }

      setError(`Additional sign-in step required: ${result.nextStep.signInStep}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmNewPassword(e: FormEvent) {
    e.preventDefault();
    setError(null);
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
        setError('Could not complete password update.');
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to set new password.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-container">
      <h1>Attendance Desk</h1>

      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}

      {!needsNewPassword ? (
        <form onSubmit={handleSignIn} noValidate>
          <div className="field">
            <label htmlFor="signin-email">Email</label>
            <input
              id="signin-email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="signin-password">Password</label>
            <input
              id="signin-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          <button
            type="submit"
            className="btn-primary"
            style={{ width: '100%' }}
            disabled={submitting || !email.trim() || !password}
          >
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
      ) : (
        <form onSubmit={handleConfirmNewPassword} noValidate>
          <p className="muted">
            Set a new password for your account before continuing.
          </p>

          <div className="field">
            <label htmlFor="new-display-name">Your name (shown on check-ins)</label>
            <input
              id="new-display-name"
              type="text"
              autoComplete="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="new-password">New password</label>
            <input
              id="new-password"
              type="password"
              autoComplete="new-password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>

          <button
            type="submit"
            className="btn-primary"
            style={{ width: '100%' }}
            disabled={submitting || !newPassword}
          >
            {submitting ? 'Saving...' : 'Set password and sign in'}
          </button>
        </form>
      )}
    </main>
  );
}
