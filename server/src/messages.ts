import { localeOf, translate, type MessageKey, type Params } from '../../src/i18n';
import type { Comment } from './comments';
import type { Mail } from './mailer';
import type { ReportInfo, Run } from './reports';
import { isLocal, type Settings } from './settings';

/** Pesan sesudah pembaruan: apa yang terjadi, mengapa, dan apa yang dilihat pembaca sekarang. */
export interface Message {
  title: string;
  lines: string[];
  link: string;
  linkText: string;
  problem: boolean;
}

export const addressOf = (s: Settings) => s.address ?? `${s.https ? 'https' : 'http'}://${isLocal(s.host) || s.host === '0.0.0.0' ? 'localhost' : s.host}:${s.port}`;

export function messageFor(settings: Settings, info: ReportInfo, run: Run, dataAt: string | null): Message {
  const say = (key: MessageKey, params?: Params) => translate(settings.language, key, params);
  const locale = localeOf(settings.language);
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { timeZone: settings.timezone, dateStyle: 'long', timeStyle: 'short' });
  const title = say(`team.message.${run.state}`, { title: info.title, rows: run.rows.toLocaleString(locale) });
  const lines = run.problems.slice(0, 8).map((p) => `${p.what}: ${p.text}`);
  if (run.state === 'done') {
    if (run.rules.all) lines.unshift(run.rules.ok === run.rules.all ? say('team.message.rulesFine', { n: run.rules.all }) : say('team.message.rulesNote', { ok: run.rules.ok, n: run.rules.all }));
  } else lines.push(dataAt ? say('team.message.old', { date: when(dataAt) }) : say('team.message.none'));
  return { title, lines, link: `${addressOf(settings)}/?report=${info.id}`, linkText: say('team.message.open'), problem: run.state !== 'done' || run.problems.length > 0 };
}

/** Pesan untuk yang mengurus data saat seorang pembaca menulis komentar. */
export function commentMessage(settings: Settings, info: ReportInfo, comment: Comment, writer: string): Message {
  const say = (key: MessageKey, params?: Params) => translate(settings.language, key, params);
  return { title: say('team.message.comment', { name: writer, title: info.title }), lines: [`${comment.about}: ${comment.text}`], link: `${addressOf(settings)}/?report=${info.id}#${encodeURIComponent(comment.page)}`, linkText: say('team.message.open'), problem: false };
}

/** Bentuk pesan yang diminta setiap layanan. */
export function bodyFor(type: 'teams' | 'slack' | 'webhook', m: Message): unknown {
  // Tanda kurung siku di Slack adalah perintah, mis. memanggil semua orang; yang ditulis orang lain hanya boleh menjadi teks.
  const plain = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (type === 'slack') return { text: [`*${plain(m.title)}*`, ...m.lines.map(plain), `<${m.link}|${m.linkText}>`].join('\n') };
  if (type === 'webhook') return m;
  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body: [{ type: 'TextBlock', text: m.title, weight: 'Bolder', wrap: true }, ...m.lines.map((text) => ({ type: 'TextBlock', text, wrap: true, spacing: 'Small' }))],
          actions: [{ type: 'Action.OpenUrl', title: m.linkText, url: m.link }],
        },
      },
    ],
  };
}

export function mailFor(to: string, m: Message): Mail {
  const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return { to, subject: m.title, text: [m.title, '', ...m.lines, '', `${m.linkText}: ${m.link}`].join('\n'), html: `<p><b>${html(m.title)}</b></p>${m.lines.map((l) => `<p>${html(l)}</p>`).join('')}<p><a href="${m.link}">${html(m.linkText)}</a></p>` };
}

export function sendMessages(settings: Settings, info: ReportInfo, run: Run, dataAt: string | null, log?: (text: string) => void, post?: (mail: Mail) => Promise<void>): Promise<void> {
  const message = messageFor(settings, info, run, dataAt);
  return deliver(settings, message, message.problem ? 'problem' : 'done', log, post);
}

export async function deliver(settings: Settings, message: Message, kind: 'problem' | 'done' | 'comment', log: (text: string) => void = console.error, post?: (mail: Mail) => Promise<void>): Promise<void> {
  for (const target of settings.messages) {
    if (!(target.when ?? ['problem']).includes(kind)) continue;
    try {
      if (target.type === 'mail') {
        await post?.(mailFor(target.address, message));
        continue;
      }
      const response = await fetch(target.address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(bodyFor(target.type, message)), signal: AbortSignal.timeout(20_000) });
      if (!response.ok) log(`Message to ${target.type} was refused: ${response.status}`);
    } catch (e) {
      log(`Message to ${target.type} could not be sent: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
