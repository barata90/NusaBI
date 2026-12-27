import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { readJson, writeJson, writeText } from './files';
import { readFile } from 'node:fs/promises';
import type { CompanySettings } from './settings';

/**
 * Akun pembaca. Kata sandi hanya disimpan sebagai hasil scrypt; kue sesi berisi nama dan waktu, ditandatangani dengan kunci
 * yang tidak pernah meninggalkan server. Mengganti kata sandi atau menghapus akun langsung mengakhiri semua sesinya.
 */

/** Laporan yang boleh dibaca dan perannya; `*` berarti semua baris. */
export type Reads = Record<string, string>;

export interface Person {
  /** Nama untuk masuk, huruf kecil; untuk akun perusahaan: alamat email. */
  name: string;
  title: string;
  /** Alamat untuk laporan lewat email; akun perusahaan memakai alamat di namanya. */
  email?: string;
  /** null: masuk dengan akun perusahaan. */
  password: string | null;
  admin: boolean;
  edits: boolean;
  reads: Reads;
  /** Kelompok di perusahaan pada saat terakhir masuk. */
  groups?: string[];
  /** Kata sandi sekali pakai yang harus diganti saat pertama masuk. */
  change?: boolean;
  /** Bertambah setiap kali sesi lama harus berakhir. */
  stamp: number;
  seen: string | null;
}

/** Yang dikirim ke layar pengelolaan: tanpa kata sandi. */
export type PersonView = Omit<Person, 'password' | 'stamp'> & { company: boolean };

const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const derive = (password: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) => scrypt(password.normalize('NFKC'), salt, 32, COST, (e, key) => (e ? reject(e) : resolve(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64url')}$${(await derive(password, salt)).toString('base64url')}`;
}

export async function samePassword(password: string, stored: string): Promise<boolean> {
  const [, salt, key] = stored.split('$');
  return timingSafeEqual(await derive(password, Buffer.from(salt!, 'base64url')), Buffer.from(key!, 'base64url'));
}

/** Kata sandi yang mudah dibacakan: tanpa huruf yang mirip. */
export function newPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const pick = () => Array.from(randomBytes(4), (b) => letters[b % letters.length]).join('');
  return `${pick()}-${pick()}-${pick()}`;
}

export const goodPassword = (password: unknown): password is string => typeof password === 'string' && password.length >= 10 && password.length <= 200;
export const goodEmail = (email: unknown): email is string => typeof email === 'string' && email.length <= 200 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email);
export const emailOf = (p: Pick<Person, 'name' | 'email'>): string | null => p.email || (goodEmail(p.name) ? p.name : null);
export const goodName = (name: unknown): name is string => typeof name === 'string' && /^[a-z0-9][a-z0-9._@+-]{1,99}$/.test(name);

const HOUR = 3_600_000;
export const SESSION_HOURS = 12;

export class Accounts {
  private constructor(
    private readonly folder: string,
    private readonly secret: Buffer,
    private people: Person[],
    private readonly nobody: string,
    private readonly company: CompanySettings | undefined,
  ) {}

  static async open(folder: string, company?: CompanySettings): Promise<Accounts> {
    let secret: string;
    try {
      secret = await readFile(join(folder, 'secret'), 'utf8');
    } catch {
      secret = randomBytes(32).toString('base64url');
      await writeText(join(folder, 'secret'), secret);
    }
    const people = await readJson<Person[]>(join(folder, 'people.json'), []);
    return new Accounts(folder, Buffer.from(secret, 'base64url'), people, await hashPassword(randomBytes(16).toString('hex')), company);
  }

  private save = () => writeJson(join(this.folder, 'people.json'), this.people);

  find = (name: string): Person | null => this.people.find((p) => p.name === name) ?? null;
  get count(): number {
    return this.people.length;
  }

  list(): PersonView[] {
    return this.people.map(({ password, stamp: _stamp, ...p }) => ({ ...p, company: password === null }));
  }

  async put(name: string, patch: Partial<Pick<Person, 'title' | 'admin' | 'edits' | 'reads' | 'password' | 'change' | 'groups' | 'email'>>): Promise<Person> {
    const old = this.find(name);
    const next: Person = { name, title: name, password: null, admin: false, edits: false, reads: {}, stamp: Date.now(), seen: null, ...old, ...patch };
    if (patch.password !== undefined && old) next.stamp = old.stamp + 1;
    this.people = old ? this.people.map((p) => (p.name === name ? next : p)) : [...this.people, next];
    await this.save();
    return next;
  }

  async remove(name: string): Promise<void> {
    this.people = this.people.filter((p) => p.name !== name);
    await this.save();
  }

  /** Laporan yang dihapus tidak meninggalkan hak baca. */
  async forgetReport(id: string): Promise<void> {
    this.people = this.people.map((p) => ({ ...p, reads: Object.fromEntries(Object.entries(p.reads).filter(([k]) => k !== id)) }));
    await this.save();
  }

  /** Lama hitungannya sama untuk nama yang ada dan yang tidak ada, sehingga nama tidak dapat ditebak dari waktunya. */
  async check(name: string, password: string): Promise<Person | null> {
    const person = this.find(name);
    const same = await samePassword(password, person?.password ?? this.nobody);
    if (!same || !person?.password) return null;
    person.seen = new Date().toISOString();
    await this.save();
    return person;
  }

  async signedInWithCompany(email: string, title: string, groups: string[]): Promise<Person> {
    await this.put(email, { title, groups });
    const person = this.find(email)!;
    person.seen = new Date().toISOString();
    await this.save();
    return person;
  }

  /** Hak seseorang: miliknya sendiri, ditambah hak kelompoknya di perusahaan. */
  rights(person: Person): { admin: boolean; edits: boolean; reads: Reads } {
    const groups = (person.groups ?? []).flatMap((g) => this.company?.groups?.[g] ?? []);
    const admin = person.admin || groups.some((g) => g.admin);
    const reads: Reads = {};
    for (const g of groups) Object.assign(reads, g.reads);
    // Semua baris menang atas satu peran bila seseorang ada di dua kelompok.
    for (const g of groups) for (const [report, role] of Object.entries(g.reads ?? {})) if (role === '*') reads[report] = '*';
    return { admin, edits: admin || person.edits || groups.some((g) => g.edits), reads: { ...reads, ...person.reads } };
  }

  /** Peran seseorang di sebuah laporan: `*` semua baris, null bila tidak boleh membaca. Penyusun laporan boleh membaca semuanya. */
  roleIn(person: Person, report: string): string | null {
    const { edits, reads } = this.rights(person);
    return edits ? '*' : (reads[report] ?? null);
  }

  // -------------------------------------------------------------- Kue sesi

  private sign = (text: string) => createHmac('sha256', this.secret).update(text).digest('base64url');

  /** Teks bertanda tangan yang hanya dapat dibuat server ini. */
  seal(value: object): string {
    const body = Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${body}.${this.sign(body)}`;
  }

  unseal<T>(text: string | undefined): T | null {
    const [body, mark] = (text ?? '').split('.');
    if (!body || !mark) return null;
    const [a, b] = [Buffer.from(mark), Buffer.from(this.sign(body))];
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return JSON.parse(Buffer.from(body, 'base64url').toString()) as T;
  }

  session = (person: Person, now = Date.now()): string => this.seal({ n: person.name, t: now, s: person.stamp });

  /** Orang di balik sebuah kue; `renew` bila kuenya sudah lebih dari satu jam. */
  who(cookie: string | undefined, now = Date.now()): { person: Person; renew: boolean } | null {
    const s = this.unseal<{ n: string; t: number; s: number }>(cookie);
    if (!s?.n || now - s.t > SESSION_HOURS * HOUR) return null;
    const person = this.find(s.n);
    return person && person.stamp === s.s ? { person, renew: now - s.t > HOUR } : null;
  }
}

/** Sesudah lima kali salah, setiap percobaan berikutnya harus menunggu dua kali lebih lama, paling lama 15 menit. */
export class Patience {
  private readonly seen = new Map<string, { fails: number; until: number }>();

  /** Detik yang masih harus ditunggu. */
  wait(key: string, now = Date.now()): number {
    return Math.max(0, Math.ceil(((this.seen.get(key)?.until ?? 0) - now) / 1000));
  }
  failed(key: string, now = Date.now()): void {
    const fails = (this.seen.get(key)?.fails ?? 0) + 1;
    this.seen.set(key, { fails, until: fails < 5 ? 0 : now + Math.min(900, 15 * 2 ** (fails - 5)) * 1000 });
    if (this.seen.size > 10_000) this.seen.delete(this.seen.keys().next().value!);
  }
  passed(key: string): void {
    this.seen.delete(key);
  }
}
