import { join } from 'node:path';
import { createTransport } from 'nodemailer';
import { localeOf, translate, type TFunction } from '../../src/i18n';
import type { PageContent } from '../../src/output/content';
import { fileNameOf, sheetsOf, slideColors, slidesOf } from '../../src/output/deck';
import { pageContent, reportFigure } from '../../src/output/pageContent';
import { pptxFile } from '../../src/output/pptx';
import { xlsxFile } from '../../src/output/xlsx';
import { makeChartEnv } from '../../src/visuals/chartEnv';
import { emailOf, type Accounts, type Person } from './accounts';
import { readJson, writeJson } from './files';
import { letterHtml, letterText, type Letter } from './letter';
import { addressOf } from './messages';
import { messageOf, type Reports } from './reports';
import { localDate } from './schedule';
import { isLocal, SettingsError, type MailSettings, type Settings } from './settings';

/**
 * Laporan lewat email. Setiap orang memintanya sendiri, dan hanya ke alamat di akunnya. Hak bacanya diperiksa lagi setiap kali
 * sebuah email disusun, dan isinya dihitung dari baris perannya, sama seperti saat laporannya dibuka.
 */
export interface Wish {
  attach: 'none' | 'pptx' | 'xlsx';
  /** Satu halaman; tanpa ini, seluruh laporan. */
  page?: string;
  /** Hanya dikirim bila angka ini melewati batasnya. */
  only?: { measure: string; than: 'above' | 'below'; value: number };
  /** Hari terakhir emailnya dikirim. */
  last?: string;
}

export const isWish = (v: unknown): v is Wish => {
  if (typeof v !== 'object' || v === null) return false;
  const w = v as Partial<Wish>;
  return ['none', 'pptx', 'xlsx'].includes(w.attach!) && (w.page === undefined || typeof w.page === 'string') && (w.only === undefined || (typeof w.only?.measure === 'string' && ['above', 'below'].includes(w.only.than) && Number.isFinite(w.only.value)));
};

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
  files?: Array<{ name: string; type: string; content: Uint8Array }>;
}

/** Akun perusahaan yang lama tidak masuk mungkin sudah pindah atau keluar, dan kelompoknya baru dibaca lagi saat ia masuk. */
const COMPANY_DAYS = 60;

export function transportFor(s: MailSettings) {
  const port = s.port ?? 587;
  const secure = port === 465;
  const open = s.withoutEncryption === true;
  if (open && s.password && !isLocal(s.host)) throw new SettingsError('mail: a password is never sent without encryption. Remove "withoutEncryption", or use a mail server that needs no password.');
  return createTransport({ host: s.host, port, secure, requireTLS: !secure && !open, ignoreTLS: open, ...(s.user ? { auth: { user: s.user, pass: s.password ?? '' } } : {}), connectionTimeout: 15_000, socketTimeout: 60_000 });
}

export class Mailer {
  private readonly transport;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly say: TFunction;
  private readonly locale: string;

  constructor(
    private readonly settings: Settings & { mail: MailSettings },
    private readonly reports: Reports,
    private readonly accounts: Accounts,
    private readonly log: (text: string) => void = console.error,
  ) {
    this.transport = transportFor(settings.mail);
    this.say = (key, params) => translate(settings.language, key, params);
    this.locale = localeOf(settings.language);
  }

  /** Satu pekerjaan sekaligus, sehingga daftar permintaan tidak pernah ditulis dari dua tempat bersamaan. */
  private inLine<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private path = (id: string) => join(this.settings.store, 'reports', id, 'mail.json');
  private wishes = (id: string) => readJson<Record<string, Wish>>(this.path(id), {});
  wish = async (id: string, name: string): Promise<Wish | null> => (await this.wishes(id))[name] ?? null;

  setWish = (id: string, name: string, wish: Wish | null): Promise<void> =>
    this.inLine(async () => {
      const { [name]: old, ...rest } = await this.wishes(id);
      // Permintaan yang diubah pada hari yang sama tidak mengirim email kedua; batas angka yang baru dinilai dari awal.
      const last = old && JSON.stringify(old.only) === JSON.stringify(wish?.only) ? old.last : undefined;
      await writeJson(this.path(id), wish ? { ...rest, [name]: { attach: wish.attach, ...(wish.page ? { page: wish.page } : {}), ...(wish.only ? { only: wish.only } : {}), ...(last ? { last } : {}) } } : rest);
    });

  async send(mail: Mail): Promise<void> {
    await this.transport.sendMail({ from: this.settings.mail.from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, attachments: (mail.files ?? []).map((f) => ({ filename: f.name, contentType: f.type, content: Buffer.from(f.content) })) });
  }

  /** Email sesudah pembaruan: paling banyak satu setiap hari untuk setiap orang dan laporan. */
  afterUpdate = (id: string, now = new Date()): Promise<number> =>
    this.inLine(async () => {
      const today = localDate(now, this.settings.timezone);
      const wishes = await this.wishes(id);
      const left: Record<string, Wish> = {};
      let sent = 0;
      for (const [name, wish] of Object.entries(wishes)) {
        const person = this.accounts.find(name);
        // Orang yang sudah dihapus atau tidak boleh membaca lagi keluar dari daftar.
        if (!person || !this.accounts.roleIn(person, id)) continue;
        left[name] = wish;
        if (wish.last === today || (person.password === null && now.getTime() - Date.parse(person.seen ?? '') > COMPANY_DAYS * 86_400_000)) continue;
        try {
          if (await this.sendTo(person, id, wish)) {
            left[name] = { ...wish, last: today };
            sent++;
          }
        } catch (e) {
          this.log(`The mail about ${id} to ${name} could not be sent: ${messageOf(e)}`);
        }
      }
      if (JSON.stringify(left) !== JSON.stringify(wishes)) await writeJson(this.path(id), left);
      return sent;
    });

  /** Menyusun dan mengirim satu email; false bila angkanya belum melewati batas. */
  async sendTo(person: Person, id: string, wish: Wish, always = false): Promise<boolean> {
    const to = emailOf(person);
    const role = this.accounts.roleIn(person, id);
    const report = role && to ? await this.reports.contentFor(id, role) : null;
    if (!report || !to || !role) return false;
    const { file, source } = report;
    const { say, locale } = this;
    const env = makeChartEnv(say, locale, 'light', file.report.theme.paletteId);
    let alert: string | undefined;
    if (wish.only) {
      const { measure, than, value } = wish.only;
      const figure = await reportFigure(source, measure, env);
      const passed = figure?.value != null && (than === 'above' ? figure.value > value : figure.value < value);
      if (!passed && !always) return false;
      const format = file.model.measures.find((m) => m.id === measure)?.format;
      const limit = env.valueText({ dataType: 'decimal', format } as Parameters<typeof env.valueText>[0], value);
      // Bila keduanya tampak sama setelah disingkat, angkanya ditulis lengkap.
      const full = (n: number) => (format?.kind === 'percent' ? n.toLocaleString(locale, { style: 'percent', maximumFractionDigits: 4 }) : n.toLocaleString(locale, { maximumFractionDigits: 4 }));
      const near = figure?.value != null && figure.text === limit;
      if (figure) alert = say(passed ? `team.letter.${than}` : 'team.letter.within', { figure: figure.name, value: near ? full(figure.value!) : figure.text, limit: near ? full(value) : limit });
    }
    const wanted = file.report.pages.filter((p) => !wish.page || p.id === wish.page);
    const chosen = wanted.length ? wanted : file.report.pages;
    const pages: PageContent[] = [];
    for (const page of chosen) pages.push(await pageContent(source, page, env));
    const { title } = this.reports.info(id);
    const read = (o: Intl.DateTimeFormatOptions) => new Date(report.at).toLocaleString(locale, { timeZone: this.settings.timezone, dateStyle: 'long', ...o });
    const current = await this.reports.current(id);
    const home = addressOf(this.settings);
    const letter: Letter = {
      title,
      notes: [say('team.home.data', { date: read({ timeStyle: 'short' }) }), ...(role === '*' ? [] : [say('team.home.role', { role: current?.roles[role] ?? role })])],
      ...(alert ? { alert } : {}),
      pages,
      link: `${home}/?report=${encodeURIComponent(id)}`,
      why: say('team.letter.why', { address: home }),
    };
    const files: Mail['files'] = [];
    const name = fileNameOf(title);
    if (wish.attach === 'xlsx') files.push({ name: `${name}.xlsx`, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', content: xlsxFile(pages.flatMap((p) => sheetsOf(p, say))) });
    if (wish.attach === 'pptx') files.push({ name: `${name}.pptx`, type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', content: pptxFile({ title, subtitle: letter.notes.join('. '), slides: pages.flatMap((p) => slidesOf(p, locale, say)), colors: slideColors(file.report.pages, env.palette), ink: env.tokens.textPrimary, cover: '#EEF3F1', font: 'Calibri' }) });
    const [lead] = slideColors(file.report.pages, env.palette);
    await this.send({ to, subject: alert ? `${title}: ${alert}` : say('team.letter.subject', { title, date: read({}) }), text: letterText(letter, say), html: letterHtml(letter, say, this.settings.language, env.tokens, lead!), files });
    return true;
  }

  close = (): Promise<void> => this.queue.then(() => this.transport.close());
}
