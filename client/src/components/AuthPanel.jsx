import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AuthPanel() {
  const { user, isAuthenticated, isRestoring, login, signup, logout } = useAuth();

  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  function switchMode(nextMode) {
    setMode(nextMode);
    setFieldErrors({});
    setFormError('');
    setPassword('');
  }

  function validateForm() {
    const errors = {};
    const trimmedEmail = email.trim();
    const trimmedName = name.trim();

    if (mode === 'signup') {
      if (trimmedName.length < 2) {
        errors.name = 'Name must be at least 2 characters.';
      } else if (trimmedName.length > 80) {
        errors.name = 'Name must be at most 80 characters.';
      }
    }

    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      errors.email = 'Please enter a valid email address.';
    }

    const passwordBytes = new TextEncoder().encode(password).length;
    if (mode === 'signup' && password.length < 8) {
      errors.password = 'Password must be at least 8 characters.';
    } else if (mode === 'login' && password.length < 1) {
      errors.password = 'Password is required.';
    } else if (passwordBytes > 72) {
      errors.password = 'Password must not exceed 72 bytes.';
    }

    return errors;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');

    const errors = validateForm();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === 'signup') {
        await signup({ name: name.trim(), email: email.trim(), password });
      } else {
        await login({ email: email.trim(), password });
      }
      setPassword('');
      setFieldErrors({});
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isRestoring) {
    return (
      <section
        aria-labelledby="auth-heading"
        className="rounded-2xl border border-slate-800 bg-slate-900 p-5"
      >
        <h2 id="auth-heading" className="text-base font-semibold text-white">
          Account
        </h2>
        <p role="status" aria-live="polite" className="mt-3 text-sm text-slate-300">
          Restoring your session...
        </p>
      </section>
    );
  }

  if (isAuthenticated && user) {
    return (
      <section
        aria-labelledby="auth-heading"
        className="rounded-2xl border border-slate-800 bg-slate-900 p-5"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 id="auth-heading" className="text-base font-semibold text-white">
              Signed in
            </h2>
            <p className="mt-1 text-sm text-slate-300">
              {user.name} ({user.email})
            </p>
            <p className="mt-2 inline-flex items-center rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
              Role: {user.role}
            </p>
          </div>
          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-100 transition hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            Log out
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="auth-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="auth-heading" className="text-base font-semibold text-white">
            {mode === 'login' ? 'Sign in to Krikbuzz Live' : 'Create a fan account'}
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            New accounts always receive the <code className="rounded bg-slate-800 px-1 text-slate-200">fan</code> role.
          </p>
        </div>
        <div
          role="tablist"
          aria-label="Authentication mode"
          className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => switchMode('login')}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
              mode === 'login'
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            onClick={() => switchMode('signup')}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
              mode === 'signup'
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Sign up
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
        {formError && (
          <div
            role="alert"
            className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300"
          >
            {formError}
          </div>
        )}

        {mode === 'signup' && (
          <div>
            <label htmlFor="auth-name" className="block text-sm font-medium text-slate-200">
              Full name
            </label>
            <input
              id="auth-name"
              name="name"
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? 'auth-name-error' : undefined}
              placeholder="Aarav Sharma"
              className="mt-1.5 block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50"
            />
            {fieldErrors.name && (
              <p id="auth-name-error" className="mt-1 text-xs text-rose-400">
                {fieldErrors.name}
              </p>
            )}
          </div>
        )}

        <div>
          <label htmlFor="auth-email" className="block text-sm font-medium text-slate-200">
            Email address
          </label>
          <input
            id="auth-email"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? 'auth-email-error' : undefined}
            placeholder="fan@example.com"
            className="mt-1.5 block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50"
          />
          {fieldErrors.email && (
            <p id="auth-email-error" className="mt-1 text-xs text-rose-400">
              {fieldErrors.email}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="auth-password" className="block text-sm font-medium text-slate-200">
            Password
          </label>
          <input
            id="auth-password"
            name="password"
            type="password"
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={
              fieldErrors.password ? 'auth-password-error' : mode === 'signup' ? 'auth-password-hint' : undefined
            }
            placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter your password'}
            className="mt-1.5 block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50"
          />
          {mode === 'signup' && !fieldErrors.password && (
            <p id="auth-password-hint" className="mt-1 text-xs text-slate-500">
              Minimum 8 characters, maximum 72 bytes.
            </p>
          )}
          {fieldErrors.password && (
            <p id="auth-password-error" className="mt-1 text-xs text-rose-400">
              {fieldErrors.password}
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex w-full items-center justify-center rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
        >
          {isSubmitting
            ? mode === 'signup'
              ? 'Creating account...'
              : 'Signing in...'
            : mode === 'signup'
              ? 'Create account'
              : 'Sign in'}
        </button>
      </form>
    </section>
  );
}
