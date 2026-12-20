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
    refreshing: Promise<string> | null = null,
    generation = 0;
  async function request<T>(op: string, body: unknown): Promise<T> {
    const r = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
      method: 'POST',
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
  function store(t: Tokens) {
    tokens = { ...t, RefreshToken: t.RefreshToken ?? tokens?.RefreshToken };
    expires = Date.now() + t.ExpiresIn * 1000;
  }
  function identity(): Identity {
    if (!tokens) throw new Error('Sign in required');
    const encoded = tokens.AccessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const p = JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')));
    return { sub: p.sub, username: p.username || p.sub };
  }
  async function login(username: string, password: string) {
    const d = await request<AuthReply>('InitiateAuth', {
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: cfg.clientId,
      AuthParameters: { USERNAME: loginId(username), PASSWORD: password },
    });
    if (!d.AuthenticationResult)
      throw new Error(
        `Account requires ${d.ChallengeName || 'an additional challenge'}. Ask the administrator to set a permanent password; MFA/challenge flows are not supported in this MVP.`,
      );
    store(d.AuthenticationResult);
    return identity();
  }
  async function accessToken(): Promise<string> {
    if (!tokens) throw new Error('Sign in required');
    if (Date.now() < expires - 60000) return tokens.AccessToken;
    if (!tokens.RefreshToken) throw new Error('Session expired. Sign in again.');
    if (!refreshing) {
      const g = generation;
      refreshing = request<AuthReply>('InitiateAuth', {
        AuthFlow: 'REFRESH_TOKEN_AUTH',
        ClientId: cfg.clientId,
        AuthParameters: { REFRESH_TOKEN: tokens.RefreshToken },
      })
        .then((d) => {
          if (g !== generation) throw new Error('Session ended');
          if (!d.AuthenticationResult) throw new Error('Session expired. Sign in again.');
          store(d.AuthenticationResult);
          return d.AuthenticationResult.AccessToken;
        })
        .finally(() => {
          if (g === generation) refreshing = null;
        });
    }
    return refreshing;
  }
  function logout() {
    generation++;
    tokens = null;
    expires = 0;
    refreshing = null;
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
  return { login, accessToken, logout, signUp, confirm, resend, forgot, reset };
}
