import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CognitoError, createAuth, loginId, type Identity } from './lib/auth';
import './account.css';

type Mode = 'login' | 'signup' | 'verify' | 'forgot' | 'reset';
const content = {
  login: ['Welcome back.', 'Sign in to open your private wedding plans.', 'Sign in'],
  signup: [
    'Create your account.',
    'Start with a 400-guest sample or plan your own wedding.',
    'Create account',
  ],
  verify: ['Check your email.', 'Enter the verification code from your email.', 'Verify email'],
  forgot: [
    'Forgot your password?',
    'Enter your email or username to request a reset code.',
    'Send reset code',
  ],
  reset: [
    'Set a new password.',
    'If your account has a verified email, check your inbox for a reset code.',
    'Reset password',
  ],
} as const;
const policy = 'Use at least 12 characters with uppercase, lowercase, a number and a symbol.';
const messages: Record<string, string> = {
  UsernameExistsException: 'Try signing in. If you already requested a code, choose Verify email.',
  NotAuthorizedException: 'Check your email or username and password, then try again.',
  UserNotFoundException: 'Check the account details and try again.',
  CodeMismatchException: 'That code did not match. Check your latest email.',
  ExpiredCodeException: 'That code has expired. Request a new one.',
  TooManyFailedAttemptsException: 'Too many attempts. Wait a few minutes and try again.',
  TooManyRequestsException: 'Too many requests. Please wait before trying again.',
  LimitExceededException: 'Request limit reached. Wait before requesting another code.',
  InvalidPasswordException: policy,
  CodeDeliveryFailureException: 'We could not deliver the code. Check the address and try again later.',
};
function message(e: unknown, m: Mode) {
  if (e instanceof CognitoError) {
    if (m === 'signup' && e.code === 'NotAuthorizedException')
      return 'Registration is currently unavailable. Existing planners can still sign in.';
    if (e.code === 'NotAuthorizedException' && m === 'verify')
      return 'Verification is unavailable for this account. Try signing in.';
    if (m === 'forgot' && e.code === 'InvalidParameterException')
      return 'Password reset needs a verified email. For a legacy account, contact your planner administrator.';
    return messages[e.code] || 'We could not finish this request. Check your details and try again.';
  }
  if (e instanceof TypeError) return 'Connection failed. Check your network and try again.';
  return e instanceof Error ? e.message : 'Please try again.';
}
type Props = {
  initialMode?: 'login' | 'signup';
  auth: ReturnType<typeof createAuth>;
  configured: boolean;
  onLogin: (u: Identity) => void;
};
export function AccountForm({ auth, configured, onLogin, initialMode = 'login' }: Props) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = useRef(false);
  const [title, description, action] = content[mode];
  const isCode = mode === 'verify' || mode === 'reset';
  const newPassword = mode === 'signup' || mode === 'reset';
  const signingIn = mode === 'login';
  const id = loginId(account);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown((c) => Math.max(c - 1, 0)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  function go(next: Mode, note = '') {
    setAccount(next === 'signup' && !id.includes('@') ? '' : id);
    setPassword('');
    setVisible(false);
    setCode('');
    setError('');
    setInfo(note);
    setMode(next);
    requestAnimationFrame(() => heading.current?.focus());
  }
  async function send(resend = false) {
    if (pending.current || (resend && cooldown > 0)) return;
    setError('');
    setInfo('');
    if (!configured) {
      setError('The planner is missing its AWS configuration.');
      return;
    }
    if (!id) {
      setError('Enter your email or username.');
      return;
    }
    if (
      !resend &&
      newPassword &&
      (!/[A-Z]/.test(password) ||
        !/[a-z]/.test(password) ||
        !/[0-9]/.test(password) ||
        !/[^A-Za-z0-9\s]/.test(password) ||
        password.length < 12)
    ) {
      setError(policy);
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      if (resend) {
        if (mode === 'verify') await auth.resend(id);
        else await auth.forgot(id);
        setCode('');
        setCooldown(45);
        setInfo('Check your inbox and spam folder for a new code.');
        return;
      }
      if (mode === 'login') {
        onLogin(await auth.login(id, password));
        return;
      }
      if (mode === 'signup') {
        const result = await auth.signUp(id, password);
        if (result.UserConfirmed) go('login', 'Account created. Sign in to open your workspace.');
        else {
          setCooldown(45);
          go('verify', 'Check your inbox and spam folder.');
        }
      } else if (mode === 'verify') {
        await auth.confirm(id, code);
        go('login', 'Email verified. Sign in to start planning.');
      } else if (mode === 'forgot') {
        await auth.forgot(id);
        setCooldown(45);
        go('reset');
      } else {
        await auth.reset(id, code, password);
        go('login', 'Password updated. Sign in with your new password.');
      }
    } catch (e) {
      const reason = e instanceof CognitoError ? e.code : '';
      if (reason === 'UserNotConfirmedException') {
        go('verify', 'Finish verifying your account. If needed, request a new code.');
      } else if (
        mode === 'signup' &&
        ['LimitExceededException', 'CodeDeliveryFailureException'].includes(reason)
      ) {
        setCooldown(45);
        go('verify', 'Delivery may be delayed. Check your email before requesting another code.');
      } else {
        if (signingIn) setPassword('');
        setError(message(e, mode));
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    void send();
  }
  return (
    <section className="login-form account" aria-labelledby="access-heading">
      <div className="eyebrow">PLANNER WORKSPACE</div>
      {(signingIn || mode === 'signup') && (
        <div className="auth-choices" role="group" aria-label="Account access">
          {(['login', 'signup'] as const).map((m) => (
            <button
              type="button"
              aria-pressed={mode === m}
              key={m}
              disabled={busy}
              onClick={() => {
                if (mode !== m) go(m);
              }}
            >
              {m === 'login' ? 'Sign in' : 'Create account'}
            </button>
          ))}
        </div>
      )}
      <h2 id="access-heading" tabIndex={-1} ref={heading}>
        {title}
      </h2>
      <p className="muted">{description}</p>
      <form onSubmit={submit} aria-busy={busy}>
        <label>
          {mode === 'signup'
            ? 'Email address'
            : mode === 'verify'
              ? 'Account email'
              : 'Email or username'}
          <input
            type={mode === 'signup' ? 'email' : 'text'}
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={128}
            disabled={busy}
            value={account}
            onChange={(e) => {
              setAccount(e.target.value);
              if (isCode) setCode('');
            }}
          />
        </label>
        {isCode && (
          <label>
            {mode === 'verify' ? 'Verification code' : 'Reset code'}
            <input
              type="text"
              name="code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              title="Enter the six-digit code"
              autoComplete="one-time-code"
              maxLength={6}
              required
              value={code}
              disabled={busy}
              onChange={(e) => setCode(e.target.value.trim())}
            />
          </label>
        )}
        {(signingIn || newPassword) && (
          <div>
            <div className="password-row">
              <label htmlFor="account-pass">{mode === 'reset' ? 'New password' : 'Password'}</label>
              <button
                type="button"
                className="auth-link"
                disabled={busy}
                onClick={() => setVisible((v) => !v)}
              >
                {visible ? 'Hide password' : 'Show password'}
              </button>
            </div>
            <input
              id="account-pass"
              type={visible ? 'text' : 'password'}
              name="password"
              autoComplete={newPassword ? 'new-password' : 'current-password'}
              minLength={newPassword ? 12 : undefined}
              maxLength={256}
              required
              aria-describedby={newPassword ? 'password-help' : undefined}
              value={password}
              disabled={busy}
              onChange={(e) => setPassword(e.target.value)}
            />
            {newPassword && (
              <p id="password-help" className="small muted">
                {policy}
              </p>
            )}
          </div>
        )}
        {info && (
          <div role="status" className="notice success">
            {info}
          </div>
        )}
        {error && (
          <div role="alert" className="notice error">
            {error}
          </div>
        )}
        <button type="submit" disabled={busy} className="primary wide">
          {busy ? 'Please wait…' : action}
        </button>
      </form>
      <div className="auth-links">
        {signingIn && (
          <button type="button" className="auth-link" disabled={busy} onClick={() => go('forgot')}>
            Forgot password?
          </button>
        )}
        {(signingIn || mode === 'signup') && (
          <button type="button" className="auth-link" disabled={busy} onClick={() => go('verify')}>
            Verify email
          </button>
        )}
        {isCode && (
          <button
            type="button"
            className="auth-link"
            disabled={busy || cooldown > 0}
            onClick={() => void send(true)}
          >
            {cooldown ? 'Resend in ' + cooldown + 's' : 'Resend code'}
          </button>
        )}
        {!signingIn && (
          <button type="button" className="auth-link" disabled={busy} onClick={() => go('login')}>
            Back to sign in
          </button>
        )}
      </div>
    </section>
  );
}
