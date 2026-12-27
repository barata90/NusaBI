import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import type { CompanySettings } from './settings';

/**
 * Masuk dengan akun perusahaan lewat OpenID Connect, yang didukung Microsoft Entra ID, Google, Okta, Keycloak, dan lainnya.
 * Alurnya: orang dikirim ke halaman masuk perusahaannya, kembali dengan kode sekali pakai, lalu server menukar kode itu dengan
 * keterangan siapa orangnya. Kata sandi perusahaan tidak pernah melewati NusaBI.
 */
interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

/** Yang disimpan di kue bertanda tangan selama orangnya berada di halaman masuk perusahaan. */
export interface Pending {
  state: string;
  nonce: string;
  verifier: string;
  back: string;
  t: number;
}

export class CompanyError extends Error {}

const url64 = (b: Buffer) => b.toString('base64url');
const ALGORITHMS: Record<string, { hash: string; ec?: boolean }> = { RS256: { hash: 'sha256' }, RS384: { hash: 'sha384' }, RS512: { hash: 'sha512' }, ES256: { hash: 'sha256', ec: true }, ES384: { hash: 'sha384', ec: true } };

export class Company {
  private known: { at: number; value: Discovery } | null = null;

  constructor(readonly settings: CompanySettings) {}

  private async discovery(): Promise<Discovery> {
    if (this.known && Date.now() - this.known.at < 3_600_000) return this.known.value;
    const response = await fetch(`${this.settings.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new CompanyError(`${this.settings.name} answered with ${response.status}.`);
    this.known = { at: Date.now(), value: (await response.json()) as Discovery };
    return this.known.value;
  }

  async begin(redirect: string, back: string): Promise<{ address: string; pending: Pending }> {
    const d = await this.discovery();
    const pending: Pending = { state: url64(randomBytes(16)), nonce: url64(randomBytes(16)), verifier: url64(randomBytes(32)), back, t: Date.now() };
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: this.settings.client,
      redirect_uri: redirect,
      scope: 'openid profile email',
      state: pending.state,
      nonce: pending.nonce,
      code_challenge: createHash('sha256').update(pending.verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    return { address: `${d.authorization_endpoint}?${q.toString()}`, pending };
  }

  async finish(query: URLSearchParams, pending: Pending | null, redirect: string): Promise<{ email: string; name: string; groups: string[] }> {
    if (query.get('error')) throw new CompanyError(query.get('error_description') ?? query.get('error')!);
    const code = query.get('code');
    if (!pending || !code || query.get('state') !== pending.state || Date.now() - pending.t > 600_000) throw new CompanyError('The sign-in took too long or came from another page. Please try again.');
    const d = await this.discovery();
    const response = await fetch(d.token_endpoint, {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: this.settings.client, client_secret: this.settings.secret, code_verifier: pending.verifier }),
      signal: AbortSignal.timeout(15_000),
    });
    const answer = (await response.json().catch(() => ({}))) as { id_token?: string; error?: string; error_description?: string };
    if (!response.ok || !answer.id_token) throw new CompanyError(answer.error_description ?? answer.error ?? `${this.settings.name} answered with ${response.status}.`);
    const claims = await this.claims(answer.id_token, d);
    if (claims.nonce !== pending.nonce) throw new CompanyError('The answer does not belong to this sign-in.');
    // Hanya alamat email yang diperiksa penyedianya yang boleh menentukan siapa seseorang.
    if (claims.email_verified === false) throw new CompanyError('The email address of this account is not confirmed.');
    const email = String(claims.email ?? claims.preferred_username ?? '').toLowerCase();
    if (!email.includes('@')) throw new CompanyError('The account has no email address.');
    return { email, name: String(claims.name ?? email), groups: Array.isArray(claims.groups) ? claims.groups.map(String) : Array.isArray(claims.roles) ? claims.roles.map(String) : [] };
  }

  /** Isi keterangan, sesudah tanda tangan, penerbit, penerima, dan masa berlakunya diperiksa. */
  private async claims(token: string, d: Discovery): Promise<Record<string, unknown>> {
    const [head, body, mark] = token.split('.');
    if (!head || !body || !mark) throw new CompanyError('The answer cannot be read.');
    const header = JSON.parse(Buffer.from(head, 'base64url').toString()) as { alg: string; kid?: string };
    const algorithm = ALGORITHMS[header.alg];
    if (!algorithm) throw new CompanyError(`The signature ${header.alg} is not accepted.`);
    const keys = ((await (await fetch(d.jwks_uri, { signal: AbortSignal.timeout(15_000) })).json()) as { keys: Array<JsonWebKey & { kid?: string }> }).keys;
    const candidates = keys.filter((k) => !header.kid || k.kid === header.kid);
    const signed = candidates.some((k) => verify(algorithm.hash, Buffer.from(`${head}.${body}`), { key: createPublicKey({ key: k, format: 'jwk' }), ...(algorithm.ec ? { dsaEncoding: 'ieee-p1363' as const } : {}) }, Buffer.from(mark, 'base64url')));
    if (!signed) throw new CompanyError('The signature of the answer is not right.');
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>;
    const now = Date.now() / 1000;
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (claims.iss !== d.issuer) throw new CompanyError('The answer comes from another company account service.');
    if (!audience.includes(this.settings.client)) throw new CompanyError('The answer is meant for another program.');
    if (typeof claims.exp !== 'number' || claims.exp < now - 60) throw new CompanyError('The answer is too old.');
    return claims;
  }
}
