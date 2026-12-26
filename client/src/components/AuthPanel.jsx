import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { EyeIcon, EyeOffIcon } from './Icons.jsx';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AuthPanel({ onSuccess }) {
  const { user, isAuthenticated, isRestoring, login, signup, logout } = useAuth();

  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  function switchMode(nextMode) {
    setMode(nextMode);
    setFieldErrors({});
    setFormError('');
    setPassword('');
    setShowPassword(false);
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
    if (Object.keys(errors).length > 0) return;

    setIsSubmitting(true);
    try {
      if (mode === 'signup') {
        await signup({ name: name.trim(), email: email.trim(), password });
      } else {
        await login({ email: email.trim(), password });
      }
      setPassword('');
      setFieldErrors({});
      if (onSuccess) onSuccess();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isRestoring) {
    return (
      <p role="status" aria-live="polite" className="py-4 text-sm text-slate-300">
        Restoring your session…
      </p>
    );
  }

  if (isAuthenticated && user) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <p className="text-base font-semibold text-white">{user.name}</p>
          <p className="mt-0.5 text-sm text-slate-400">{user.email}</p>
          <p className="mt-2 inline-flex rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
            Role: {user.role}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            logout();
            if (onSuccess) onSuccess();
          }}
          className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-semibold text-slate-100 transition hover:bg-slate-700"
        >
          Log out
        </button>
      </div>
    );
  }

  return (
    <div>
      <div
        role="tablist"
        aria-label="Authentication mode"
        className="grid grid-cols-2 rounded-xl border border-slate-800 bg-slate-950 p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          onClick={() => switchMode('login')}
          className={`min-h-[40px] rounded-lg text-sm font-semibold transition ${
            mode === 'login' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'
          }`}
        >
          Sign in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'signup'}
          onClick={() => switchMode('signup')}
          className={`min-h-[40px] rounded-lg text-sm font-semibold transition ${
            mode === 'signup' ? 'bg-emerald-500 text-slate-950' : 'text-slate-300 hover:text-white'
          }`}
        >
          Sign up
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-4">
        {formError && (
          <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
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
              placeholder="Your name"
              className="mt-1.5 min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-400"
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
            placeholder="you@example.com"
            className="mt-1.5 min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-400"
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
          <div className="relative mt-1.5">
            <input
              id="auth-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={
                fieldErrors.password
                  ? 'auth-password-error'
                  : mode === 'signup'
                    ? 'auth-password-hint'
                    : undefined
              }
              placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter password'}
              className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-3 pr-11 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-400"
            />
            <button
              type="button"
              onClick={() => setShowPassword((s) => !s)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              className="absolute right-1.5 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              {showPassword ? <EyeOffIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
            </button>
          </div>
          {mode === 'signup' && !fieldErrors.password && (
            <p id="auth-password-hint" className="mt-1 text-xs text-slate-500">
              Minimum 8 characters, max 72 bytes. New accounts always get the fan role.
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
          className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting
            ? mode === 'signup'
              ? 'Creating account…'
              : 'Signing in…'
            : mode === 'signup'
              ? 'Create fan account'
              : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
