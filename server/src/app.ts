import { handleAssistantRequest, handleAssistantStatus, type AssistantEnv } from '../../src/assistant/server/handler';
import { arrowStream } from './arrowOut';
import { emailOf, goodEmail, goodName, goodPassword, hashPassword, newPassword, Patience, samePassword, SESSION_HOURS, type Accounts, type Person, type Reads } from './accounts';
import { Comments, type Comment } from './comments';
import { Company, CompanyError, type Pending } from './company';
import { DatabaseError, type Database, type ReadRequest } from './databases/types';
import { isWish, type Mailer } from './mailer';
import { addressOf } from './messages';
import { QueryLimitError } from './native';
import { goodId, idFor, messageOf, ReportError, type Reports } from './reports';
import { isLive, isSchedule, nextRun, type Schedule } from './schedule';
import type { Settings } from './settings';

/**
 * Semua alamat `/api`. Fungsinya menerima `Request` dan mengembalikan `Response` baku, sehingga dapat diuji tanpa membuka
 * porta. Setiap alamat memeriksa hak orangnya sendiri; layar hanya menyembunyikan tombol yang tidak dapat dipakai.
 */
export interface Context {
  settings: Settings;
  accounts: Accounts;
  reports: Reports;
  databases: Record<string, Database>;
  assistant?: AssistantEnv;
  /** Hanya bila server emailnya diatur. */
  mailer?: Mailer;
  /** Dipanggil saat jadwal sebuah laporan berubah. */
  scheduled?: () => void;
  /** Dipanggil saat seorang pembaca menulis komentar. */
  commented?: (report: string, comment: Comment, writer: string) => void;
}

class Refused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

async function bodyOf<T>(request: Request): Promise<T> {
  // Halaman lain tidak dapat mengirim JSON ke sini tanpa izin browser, jadi jenis isi ini sekaligus menolak permintaan palsu.
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) throw new Refused(415, 'badRequest');
  try {
    const value: unknown = await request.json();
    if (typeof value === 'object' && value !== null) return value as T;
  } catch {
    // Dijawab di bawah.
  }
  throw new Refused(400, 'badRequest');
}

const cookies = (request: Request): Record<string, string> => Object.fromEntries((request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=') as [string, string]).filter(([k, v]) => k && v));

interface Me {
  person: Person;
  admin: boolean;
  edits: boolean;
  reads: Reads;
}

type Handler = (request: Request, me: Me, part: Record<string, string>, url: URL) => Promise<Response> | Response;
type Need = 'anyone' | 'editor' | 'admin';

export function createApp(ctx: Context): (request: Request, from?: string) => Promise<Response> {
  const { settings, accounts, reports } = ctx;
  const secure = addressOf(settings).startsWith('https://');
  const patience = new Patience();
  const comments = new Comments(settings.store);
  const company = settings.company ? new Company(settings.company) : null;
  const back = `${addressOf(settings)}/api/company/back`;

  const cookie = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
  const signedIn = (person: Person) => cookie('nusabi', accounts.session(person), SESSION_HOURS * 3600);

  const roleOf = (me: Me, id: string): string | null => accounts.roleIn(me.person, id);
  const readable = (me: Me, id: string): string => {
    const role = roleOf(me, id);
    // Laporan yang tidak dibagikan dijawab sama seperti laporan yang tidak ada.
    if (!role) throw new Refused(404, 'notFound');
    reports.info(id);
    return role;
  };
  const view = (me: Me) => ({ name: me.person.name, title: me.person.title, admin: me.admin, edits: me.edits, change: !!me.person.change, company: me.person.password === null, mail: ctx.mailer ? { address: emailOf(me.person) } : null });
  const shown = ({ by, role: _role, ...c }: Comment, me: Me) => ({ ...c, name: accounts.find(by)?.title ?? by, mayRemove: me.edits || by === me.person.name });
  const databaseOf = (id: string): Database => {
    if (!Object.hasOwn(ctx.databases, id)) throw new Refused(404, 'noConnection');
    return ctx.databases[id]!;
  };

  const listed = async (me: Me) =>
    Promise.all(
      reports
        .list()
        .filter((r) => roleOf(me, r.id))
        .map(async (r) => {
          const [current, runs] = await Promise.all([reports.current(r.id), reports.runs(r.id)]);
          const last = runs[0];
          const role = roleOf(me, r.id)!;
          return {
            id: r.id,
            title: r.title,
            at: current?.at ?? null,
            running: reports.isRunning(r.id),
            role: role === '*' ? null : (current?.roles?.[role] ?? role),
            rules: last?.rules ?? null,
            mail: !!(await ctx.mailer?.wish(r.id, me.person.name)),
            ...(me.edits ? { schedule: r.schedule, live: r.live ?? null, next: r.schedule ? nextRun(r.schedule, new Date(), settings.timezone).toISOString() : null, last: last ? { state: last.state, problems: last.problems.length, at: last.started } : null } : {}),
          };
        }),
    );

  const routes: Array<[method: string, path: RegExp, need: Need, handler: Handler]> = [
    ['GET', /^\/api\/me$/, 'anyone', (_, me) => json(view(me))],
    [
      'POST',
      /^\/api\/password$/,
      'anyone',
      async (request, me) => {
        const b = await bodyOf<{ old?: string; next?: string }>(request);
        if (!me.person.password || !(await samePassword(String(b.old ?? ''), me.person.password))) throw new Refused(403, 'wrong');
        if (!goodPassword(b.next)) throw new Refused(400, 'short');
        const person = await accounts.put(me.person.name, { password: await hashPassword(b.next), change: false });
        return json(view({ ...me, person }), 200, { 'set-cookie': signedIn(person) });
      },
    ],

    // ------------------------------------------------------------ Membaca laporan
    ['GET', /^\/api\/reports$/, 'anyone', async (_, me) => json(await listed(me))],
    [
      'GET',
      /^\/api\/reports\/(?<id>[^/]+)$/,
      'anyone',
      async (_, me, { id }) => {
        const opened = await reports.opened(id!, readable(me, id!));
        await reports.noteOpened(id!, me.person.name);
        return json(opened);
      },
    ],
    // Ditanyakan terus oleh halaman yang terbuka, supaya angkanya berganti sendiri begitu datanya baru.
    [
      'GET',
      /^\/api\/reports\/(?<id>[^/]+)\/now$/,
      'anyone',
      async (_, me, { id }) => {
        const role = readable(me, id!);
        return json({ ...(await reports.watch(id!)), comments: await comments.mark(id!, me.person.name, role) });
      },
    ],
    [
      'POST',
      /^\/api\/reports\/(?<id>[^/]+)\/query$/,
      'anyone',
      async (request, me, { id }) => {
        const role = readable(me, id!);
        const { sql } = await bodyOf<{ sql?: string }>(request);
        if (typeof sql !== 'string' || sql.length > 500_000) throw new Refused(400, 'badRequest');
        const { result, run } = await reports.ask(id!, role, sql);
        return json(result, 200, { 'x-nusabi-data': run });
      },
    ],

    // ------------------------------------------------------------ Komentar
    [
      'GET',
      /^\/api\/reports\/(?<id>[^/]+)\/comments$/,
      'anyone',
      async (_, me, { id }) => json((await comments.list(id!, me.person.name, readable(me, id!))).map((c) => shown(c, me))),
    ],
    [
      'POST',
      /^\/api\/reports\/(?<id>[^/]+)\/comments$/,
      'anyone',
      async (request, me, { id }) => {
        const role = readable(me, id!);
        const b = await bodyOf<Partial<Record<keyof Comment, unknown>>>(request);
        const text = typeof b.text === 'string' ? b.text.trim() : '';
        const short = (v: unknown, most = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, most) : null);
        const page = short(b.page);
        if (!text || text.length > 2000 || !page) throw new Refused(400, 'badRequest');
        const made = await comments.add(id!, { page, visual: short(b.visual), about: short(b.about) ?? page, seen: short(b.seen), data: (await reports.current(id!))?.at ?? null, text, by: me.person.name, role, everybody: b.everybody === true });
        if (!made) throw new Refused(409, 'manyComments');
        ctx.commented?.(id!, made, me.person.title);
        return json(shown(made, me), 201);
      },
    ],
    [
      'DELETE',
      /^\/api\/reports\/(?<id>[^/]+)\/comments\/(?<comment>[\w-]+)$/,
      'anyone',
      async (_, me, { id, comment }) => {
        readable(me, id!);
        if (!(await comments.remove(id!, comment!, (c) => me.edits || c.by === me.person.name))) throw new Refused(404, 'notFound');
        return json({ ok: true });
      },
    ],

    // ------------------------------------------------------------ Laporan lewat email, selalu untuk diri sendiri
    [
      'GET',
      /^\/api\/reports\/(?<id>[^/]+)\/mail$/,
      'anyone',
      async (_, me, { id }) => {
        const { file } = await reports.opened(id!, readable(me, id!));
        // Angka di kartu laporan ditawarkan lebih dulu; penggeser dan yang disembunyikan tidak ditawarkan.
        const cards = new Set(file.report.pages.flatMap((p) => p.visuals.filter((v) => v.type === 'card' || v.type === 'kpi').flatMap((v) => Object.values(v.fields).flatMap((w) => w.flatMap((f) => (f.kind === 'measure' ? [f.measureId] : []))))));
        const figures = file.model.measures.filter((m) => !m.hidden && !m.parameter).sort((a, b) => Number(cards.has(b.id)) - Number(cards.has(a.id)));
        return json({
          wish: (await mailer().wish(id!, me.person.name)) ?? null,
          pages: file.report.pages.map((p) => ({ id: p.id, name: p.name })),
          figures: figures.map((m) => ({ id: m.id, name: m.name, percent: m.format?.kind === 'percent' })),
        });
      },
    ],
    [
      'PUT',
      /^\/api\/reports\/(?<id>[^/]+)\/mail$/,
      'anyone',
      async (request, me, { id }) => {
        readable(me, id!);
        const { wish, now } = await bodyOf<{ wish?: unknown; now?: boolean }>(request);
        if (!emailOf(me.person)) throw new Refused(400, 'noEmail');
        if (wish !== null && !isWish(wish)) throw new Refused(400, 'badRequest');
        if (now && wish) {
          // Contoh email dikirim apa adanya, juga bila angkanya belum melewati batas.
          if (!(await mailer().sendTo(me.person, id!, wish, true).catch((e: unknown) => Promise.reject(new Refused(502, 'mail', { message: messageOf(e) }))))) throw new ReportError('noData');
        } else await mailer().setWish(id!, me.person.name, wish);
        return json({ ok: true });
      },
    ],

    // ------------------------------------------------------------ Menyusun dan memperbarui laporan
    ['GET', /^\/api\/reports\/(?<id>[^/]+)\/source$/, 'editor', async (_, __, { id }, url) => new Response(await reports.source(id!, url.searchParams.get('version') ?? undefined), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })],
    [
      'POST',
      /^\/api\/reports$/,
      'editor',
      async (request, me, _, url) => {
        const title = (url.searchParams.get('title') ?? '').trim().slice(0, 120);
        const wanted = url.searchParams.get('id');
        const schedule = JSON.parse(url.searchParams.get('schedule') ?? 'null') as unknown;
        const live = JSON.parse(url.searchParams.get('live') ?? 'null') as unknown;
        if (!title || (wanted && !goodId(wanted)) || (schedule !== null && !isSchedule(schedule)) || (live !== null && !isLive(live)) || !(request.headers.get('content-type') ?? '').includes('application/json')) throw new Refused(400, 'badRequest');
        const id = wanted ?? idFor(title, (x) => reports.list().some((r) => r.id === x));
        if (wanted) reports.info(wanted);
        const info = await reports.publish(id, title, schedule as Schedule | null, await request.text(), me.person.name, live);
        ctx.scheduled?.();
        void reports.refresh(id, me.person.name).catch(() => undefined);
        return json(info, 201);
      },
    ],
    [
      'POST',
      /^\/api\/reports\/(?<id>[^/]+)\/refresh$/,
      'editor',
      async (request, me, { id }) => json(await reports.refresh(id!, me.person.name, (await bodyOf<{ all?: boolean }>(request)).all === true)),
    ],
    [
      'GET',
      /^\/api\/reports\/(?<id>[^/]+)\/runs$/,
      'editor',
      async (_, __, { id }) => {
        const info = reports.info(id!);
        return json({ title: info.title, schedule: info.schedule, live: info.live ?? null, partly: await reports.partly(id!), running: reports.isRunning(id!), runs: (await reports.runs(id!)).slice(0, 30), versions: await reports.versions(id!), usage: (await reports.usage())[id!] ?? null });
      },
    ],
    [
      'DELETE',
      /^\/api\/reports\/(?<id>[^/]+)$/,
      'editor',
      async (_, __, { id }) => {
        await reports.remove(id!);
        await accounts.forgetReport(id!);
        ctx.scheduled?.();
        return json({ ok: true });
      },
    ],

    // ------------------------------------------------------------ Database
    ['GET', /^\/api\/databases$/, 'editor', () => json(Object.entries(settings.databases).map(([id, d]) => ({ id, title: d.title ?? id, type: d.type, partly: ctx.databases[id]?.partly ?? false })))],
    ['GET', /^\/api\/databases\/(?<id>[^/]+)\/tables$/, 'editor', async (_, __, { id }) => json(await databaseOf(id!).tables())],
    [
      'POST',
      /^\/api\/databases\/(?<id>[^/]+)\/read$/,
      'editor',
      async (request, _, { id }) => {
        const b = await bodyOf<ReadRequest>(request);
        const limit = b.limit === undefined ? undefined : Math.max(1, Math.floor(Number(b.limit)) || 1);
        const source = await databaseOf(id!).read({ ...(b.sql ? { sql: String(b.sql) } : { table: b.table }), limit });
        return new Response(arrowStream(source), { headers: { 'content-type': 'application/vnd.apache.arrow.stream', 'cache-control': 'no-store' } });
      },
    ],

    // ------------------------------------------------------------ Orang dan hak baca
    ['GET', /^\/api\/people$/, 'editor', async (_, me) => json({ people: accounts.list().map((p) => ({ ...p, rights: accounts.rights(accounts.find(p.name)!) })), reports: await listed(me), roles: await reports.roles(), company: settings.company?.name ?? null, mail: !!ctx.mailer })],
    [
      'PUT',
      /^\/api\/people\/(?<name>[^/]+)$/,
      'admin',
      async (request, _, { name }) => {
        const b = await bodyOf<{ title?: string; email?: string; admin?: boolean; edits?: boolean; reads?: Reads; company?: boolean }>(request);
        if (!goodName(name)) throw new Refused(400, 'badName');
        const old = accounts.find(name);
        if (b.email && !goodEmail(b.email)) throw new Refused(400, 'badEmail');
        if (b.reads && !Object.entries(b.reads).every(([id, role]) => goodId(id) && typeof role === 'string')) throw new Refused(400, 'badRequest');
        const admin = b.admin ?? old?.admin ?? false;
        if (old?.admin && !admin) lastAdmin(name);
        const once = !old && !b.company ? newPassword() : null;
        await accounts.put(name, {
          title: String(b.title ?? old?.title ?? name).trim().slice(0, 120) || name,
          admin,
          edits: b.edits ?? old?.edits ?? false,
          ...(b.email === undefined ? {} : { email: b.email }),
          ...(b.reads ? { reads: b.reads } : {}),
          ...(once ? { password: await hashPassword(once), change: true } : {}),
        });
        return json({ once });
      },
    ],
    [
      'POST',
      /^\/api\/people\/(?<name>[^/]+)\/password$/,
      'admin',
      async (_, __, { name }) => {
        if (!accounts.find(name!)) throw new Refused(404, 'notFound');
        const once = newPassword();
        await accounts.put(name!, { password: await hashPassword(once), change: true });
        return json({ once });
      },
    ],
    [
      'DELETE',
      /^\/api\/people\/(?<name>[^/]+)$/,
      'admin',
      async (_, __, { name }) => {
        if (!accounts.find(name!)) throw new Refused(404, 'notFound');
        lastAdmin(name!);
        await accounts.remove(name!);
        return json({ ok: true });
      },
    ],
    // Hak baca sebuah laporan, diatur saat menerbitkannya. Penyusun hanya dapat membagikan laporan, bukan mengubah hak lain.
    [
      'PUT',
      /^\/api\/reports\/(?<id>[^/]+)\/readers$/,
      'editor',
      async (request, _, { id }) => {
        reports.info(id!);
        const wanted = await bodyOf<Record<string, string | null>>(request);
        for (const [name, role] of Object.entries(wanted)) {
          const person = accounts.find(name);
          if (!person || (role !== null && typeof role !== 'string')) throw new Refused(400, 'badRequest');
          const { [id!]: _gone, ...rest } = person.reads;
          await accounts.put(name, { reads: role === null ? rest : { ...rest, [id!]: role } });
        }
        return json({ ok: true });
      },
    ],

    // ------------------------------------------------------------ Asisten (memakai kunci di server, bila ada)
    ['GET', /^\/api\/asisten$/, 'editor', () => handleAssistantStatus(ctx.assistant ?? {})],
    ['POST', /^\/api\/asisten$/, 'editor', (request) => handleAssistantRequest(request, ctx.assistant ?? {})],
  ];

  function mailer(): Mailer {
    if (!ctx.mailer) throw new Refused(404, 'notFound');
    return ctx.mailer;
  }

  function lastAdmin(name: string): void {
    if (accounts.find(name)?.admin && accounts.list().filter((p) => p.admin).length === 1) throw new Refused(409, 'lastAdmin');
  }

  async function signIn(request: Request, from: string): Promise<Response> {
    const b = await bodyOf<{ name?: string; password?: string }>(request);
    const name = String(b.name ?? '').trim().toLowerCase();
    // Dihitung per nama dan per komputer asal, sehingga orang lain tidak dapat mengunci akun seseorang.
    const key = `${name}|${from}`;
    const wait = Math.max(patience.wait(key), patience.wait(from));
    if (wait) throw new Refused(429, 'wait', { seconds: wait });
    const person = await accounts.check(name, String(b.password ?? ''));
    if (!person) {
      patience.failed(key);
      // Satu komputer yang mencoba banyak nama juga harus menunggu, tetapi baru sesudah lebih banyak kesalahan.
      if (patience.wait(key) > 0) patience.failed(from);
      throw new Refused(401, 'wrong');
    }
    patience.passed(key);
    return json(view({ person, ...accounts.rights(person) }), 200, { 'set-cookie': signedIn(person) });
  }

  async function companyBack(request: Request, url: URL): Promise<Response> {
    const away = (to: string, ...set: string[]) => {
      const headers = new Headers({ location: to, 'cache-control': 'no-store' });
      for (const c of [cookie('nusabi_pending', '', 0), ...set]) headers.append('set-cookie', c);
      return new Response(null, { status: 303, headers });
    };
    try {
      const pending = accounts.unseal<Pending>(cookies(request).nusabi_pending);
      const { email, name, groups } = await company!.finish(url.searchParams, pending, back);
      const person = await accounts.signedInWithCompany(email, name, groups);
      return away(/^\/(?!\/)/.test(pending!.back) ? pending!.back : '/', signedIn(person));
    } catch (e) {
      return away(`/?problem=${encodeURIComponent(e instanceof CompanyError ? e.message : messageOf(e))}`);
    }
  }

  const answer = async (request: Request, from: string): Promise<Response> => {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/api/health') return json({ ok: true });
    if (path === '/publish.json') return json({ server: { title: settings.title, lang: settings.language, company: settings.company?.name ?? null, look: !!settings.look } });
    if (request.method !== 'GET' && request.headers.get('origin') && new URL(request.headers.get('origin')!).host !== (request.headers.get('host') ?? url.host)) throw new Refused(403, 'otherSite');
    if (path === '/api/sign-in' && request.method === 'POST') return signIn(request, from);
    if (path === '/api/sign-out' && request.method === 'POST') return json({ ok: true }, 200, { 'set-cookie': cookie('nusabi', '', 0) });
    if (company && path === '/api/company/start') {
      // Kue percobaan masuk harus dibuat di alamat yang sama dengan alamat kembalinya.
      const home = new URL(addressOf(settings));
      if (url.host !== home.host) return new Response(null, { status: 303, headers: { location: `${home.origin}${path}${url.search}` } });
      const { address, pending } = await company.begin(back, url.searchParams.get('back') ?? '/');
      return new Response(null, { status: 303, headers: { location: address, 'cache-control': 'no-store', 'set-cookie': cookie('nusabi_pending', accounts.seal(pending), 600) } });
    }
    if (company && path === '/api/company/back') return companyBack(request, url);

    const session = accounts.who(cookies(request).nusabi);
    if (!session) throw new Refused(401, 'signIn');
    const me: Me = { person: session.person, ...accounts.rights(session.person) };
    for (const [method, pattern, need, handler] of routes) {
      const m = method === request.method ? pattern.exec(path) : null;
      if (!m) continue;
      // Dengan kata sandi sekali pakai, yang dapat dilakukan hanya menggantinya.
      if (me.person.change && path !== '/api/me' && path !== '/api/password') throw new Refused(403, 'changePassword');
      if ((need === 'editor' && !me.edits) || (need === 'admin' && !me.admin)) throw new Refused(403, 'notAllowed');
      const part = Object.fromEntries(Object.entries(m.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)]));
      const response = await handler(request, me, part, url);
      // Halaman yang dibiarkan terbuka tetap bertanya. Permintaan seperti itu tidak memperpanjang sesinya (lihat `call` di app/team.ts).
      if (session.renew && !request.headers.has('x-nusabi-idle') && !response.headers.has('set-cookie')) response.headers.append('set-cookie', signedIn(me.person));
      return response;
    }
    throw new Refused(404, 'notFound');
  };

  return async (request, from = '') => {
    try {
      return await answer(request, from);
    } catch (e) {
      if (e instanceof Refused) return json({ error: e.code, ...e.detail }, e.status);
      if (e instanceof ReportError) return json({ error: e.code }, e.code === 'badFile' ? 400 : 404);
      if (e instanceof QueryLimitError) return json({ error: e.code, limit: e.limit }, e.code === 'notSelect' ? 400 : 413);
      if (e instanceof DatabaseError) return json({ error: 'database', message: e.message }, 400);
      return json({ error: 'other', message: messageOf(e) }, 502);
    }
  };
}
