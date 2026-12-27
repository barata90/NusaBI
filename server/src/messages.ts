import { localeOf, translate, type MessageKey, type Params } from '../../src/i18n';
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

/** Bentuk pesan yang diminta setiap layanan. */
export function bodyFor(type: 'teams' | 'slack' | 'webhook', m: Message): unknown {
  if (type === 'slack') return { text: [`*${m.title}*`, ...m.lines, `<${m.link}|${m.linkText}>`].join('\n') };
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

export async function sendMessages(settings: Settings, info: ReportInfo, run: Run, dataAt: string | null, log: (text: string) => void = console.error, post?: (mail: Mail) => Promise<void>): Promise<void> {
  const message = messageFor(settings, info, run, dataAt);
  for (const target of settings.messages) {
    if (!(target.when ?? ['problem']).includes(message.problem ? 'problem' : 'done')) continue;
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
