export type AuthConfig = {
  poolId: string;
  clientId: string;
};
type Tokens = {
  AccessToken: string;
  IdToken?: string;
  RefreshToken?: string;
  ExpiresIn: number;
};
type AuthReply = {
  AuthenticationResult?: Tokens;
  ChallengeName?: string;
  Session?: string;
  ChallengeParameters?: Record<string, string>;
};
export type Identity = {
  sub: string;
  username: string;
};
export class CognitoError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'CognitoError';
  }
}

// The existing pool uses usernames, with no email alias. Use a normalized
// email as the username for new users, leaving legacy planner handles alone.
export function loginId(raw: string) {
  const value = raw.trim();
  return value.includes('@') ? value.toLowerCase() : value;
}

type Registration = {
  UserConfirmed: boolean;
  CodeDeliveryDetails?: { Destination?: string };
};

export function createAuth(cfg: AuthConfig) {
  const region = cfg.poolId.split('_')[0];
  let tokens: Tokens | null = null,
    expires = 0,
    refreshing: Promise<Identity | null> | null = null,
    generation = 0;
  async function request<T>(op: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const r = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/x-amz-json-1.0',
        'X-Amz-Target': `AWSCognitoIdentityProviderService.${op}`,
      },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok)
      throw new CognitoError(
        String(d.__type || d.code || r.headers.get('x-amzn-errortype') || 'UnknownError')
          .split('#')
          .pop()!
          .split(':')[0],
        d.message || d.Message || 'Could not reach the account service.',
      );
    return d as T;
  }
  // Restore only from an accepted Cognito response. Never deserialize a browser
  // flag, user ID or cached JWT to decide who is signed in.
  const sessionKey = `shaadios:refresh:v1:${cfg.poolId}:${cfg.clientId}`;
  let expired: (() => void) | undefined;
  function savedRefresh(): string | null {
    try {
      return sessionStorage.getItem(sessionKey);
    } catch {
      return null;
    }
  }
  function remember(value?: string) {
    try {
      if (value) sessionStorage.setItem(sessionKey, value);
      else sessionStorage.removeItem(sessionKey);
    } catch {
      // Storage blocked by the browser. In-memory sign-in still works.
    }
  }
  function logout() {
    generation++;
    tokens = null;
    expires = 0;
    refreshing = null;
    remember();
  }
  function onExpired(listener: () => void) {
    expired = listener;
    return () => { if (expired === listener) expired = undefined; };
  }
  function accept(t: Tokens, previousRefresh?: string): Identity {
    const encoded = t.AccessToken?.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
    if (!encoded || !Number.isFinite(t.ExpiresIn)) throw new Error('Invalid sign-in response.');
    const bytes = Uint8Array.from(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')), c => c.charCodeAt(0));
    const p = JSON.parse(new TextDecoder().decode(bytes));
    if (!p || typeof p.sub !== 'string' || !p.sub) throw new Error('Missing account identity.');
    tokens = { AccessToken: t.AccessToken, ExpiresIn: t.ExpiresIn, RefreshToken: t.RefreshToken || previousRefresh };
    expires = Date.now() + t.ExpiresIn * 1000;
    remember(tokens.RefreshToken);
    return { sub: p.sub, username: typeof p.username === 'string' && p.username ? p.username : p.sub };
  }
  async function login(username: string, password: string) {
    const g = ++generation;
    refreshing = null;
    const d = await request<AuthReply>('InitiateAuth', {
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: cfg.clientId,
      AuthParameters: { USERNAME: loginId(username), PASSWORD: password },
    });
    if (g !== generation) throw new Error('Sign-in cancelled.');
    if (!d.AuthenticationResult)
      throw new Error(
        `Account requires ${d.ChallengeName || 'an additional challenge'}. Ask the administrator to set a permanent password. Extra challenges are not supported in this version.`,
      );
    return accept(d.AuthenticationResult);
  }
  function refresh(token: string): Promise<Identity | null> {
    if (refreshing) return refreshing;
    const g = generation;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    refreshing = request<AuthReply>('InitiateAuth', {
      AuthFlow: 'REFRESH_TOKEN_AUTH',
      ClientId: cfg.clientId,
      AuthParameters: { REFRESH_TOKEN: token },
    }, controller.signal)
      .then(d => {
        if (g !== generation) return null;
        if (!d.AuthenticationResult) throw new Error('Invalid session response.');
        // A normal refresh issues a new access token and omits the refresh token.
        return accept(d.AuthenticationResult, token);
      })
      .catch(e => {
        if (g !== generation) return null;
        if (e instanceof CognitoError && [
          'NotAuthorizedException', 'UserNotFoundException', 'UserNotConfirmedException', 'PasswordResetRequiredException',
        ].includes(e.code)) {
          logout();
          expired?.();
          return null;
        }
        // Offline, server errors and throttling are retryable. Keep the token.
        throw e;
      })
      .finally(() => {
        clearTimeout(timer);
        if (g === generation) refreshing = null;
      });
    return refreshing;
  }
  function hasSession() {
    return Boolean(cfg.poolId && cfg.clientId && savedRefresh());
  }
  async function restore(): Promise<Identity | null> {
    const token = savedRefresh();
    return token && cfg.poolId && cfg.clientId ? refresh(token) : null;
  }
  async function accessToken(): Promise<string> {
    if (!tokens) throw new Error('Sign in required');
    if (Date.now() < expires - 60000) return tokens.AccessToken;
    if (!tokens.RefreshToken) {
      logout();
      expired?.();
      throw new Error('Session expired. Sign in again.');
    }
    const identity = await refresh(tokens.RefreshToken);
    if (!identity || !tokens) throw new Error('Session expired. Sign in again.');
    return tokens.AccessToken;
  }
  function account(username: string) {
    return { ClientId: cfg.clientId, Username: loginId(username) };
  }
  async function signUp(email: string, password: string) {
    const name = loginId(email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(name) || name.length > 128) {
      throw new Error('Enter a valid email address of up to 128 characters.');
    }
    return request<Registration>('SignUp', {
      ...account(name),
      Password: password,
      UserAttributes: [{ Name: 'email', Value: name }],
    });
  }
  async function confirm(username: string, code: string) {
    return request('ConfirmSignUp', {
      ...account(username),
      ConfirmationCode: code.trim(),
      ForceAliasCreation: false,
    });
  }
  function resend(username: string) {
    return request('ResendConfirmationCode', account(username));
  }
  function forgot(username: string) {
    return request('ForgotPassword', account(username));
  }
  function reset(username: string, code: string, password: string) {
    return request('ConfirmForgotPassword', {
      ...account(username),
      ConfirmationCode: code.trim(),
      Password: password,
    });
  }
  return { login, accessToken, logout, hasSession, restore, onExpired, signUp, confirm, resend, forgot, reset };
}
