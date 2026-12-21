import jwt from 'jsonwebtoken';

interface PlatformTokenPayload {
  sub: string;
  kind: 'platform';
  login: string;
}

export class PlatformAuth {
  constructor(private readonly secret: string) {}

  sign(login: string): string {
    const payload: PlatformTokenPayload = {
      sub: 'platform-admin',
      kind: 'platform',
      login,
    };
    return jwt.sign(payload, this.secret, { expiresIn: '7d' } as jwt.SignOptions);
  }

  verify(token: string): string | null {
    try {
      const payload = jwt.verify(token, this.secret) as PlatformTokenPayload;
      if (payload.kind !== 'platform' || payload.sub !== 'platform-admin') return null;
      if (typeof payload.login !== 'string' || !payload.login) return null;
      return payload.login;
    } catch {
      return null;
    }
  }
}
