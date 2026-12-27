import type { TFunction } from '../../src/i18n';
import type { PageContent } from '../../src/output/content';
import { inkOn, type ChartTokens } from '../../src/visuals/theme';

/** Isi email sebuah laporan: angka dan kesimpulan setiap halaman, dengan tautan ke laporannya. */
export interface Letter {
  title: string;
  /** Saat datanya dibaca, dan perannya bila hanya sebagian baris. */
  notes: string[];
  /** Kalimat peringatan bila sebuah angka melewati batasnya. */
  alert?: string;
  pages: PageContent[];
  link: string;
  /** Mengapa email ini datang dan cara menghentikannya. */
  why: string;
}

const html = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const said = (v: PageContent['visuals'][number]) => v.say || v.conclusion || v.subtitle;

export function letterText(l: Letter, t: TFunction): string {
  const page = (p: PageContent) => ['', p.name, ...p.figures.map((f) => `  ${f.label}: ${f.text}`), ...p.visuals.flatMap((v) => (said(v) ? [`  ${v.title}: ${said(v)}`] : []))];
  return [l.title, ...l.notes, ...(l.alert ? ['', l.alert] : []), ...l.pages.flatMap(page), '', `${t('team.message.open')}: ${l.link}`, '', l.why].join('\n');
}

/** Tabel dan gaya di dalam setiap baris, karena banyak program email mengabaikan lembar gaya. */
export function letterHtml(l: Letter, t: TFunction, lang: string, tokens: ChartTokens, accent: string): string {
  const { textPrimary: ink, textSecondary: soft, grid } = tokens;
  const p = (text: string, style = '') => `<p style="margin:0 0 6px;${style}">${html(text)}</p>`;
  const page = (c: PageContent) => {
    const figures = c.figures.map((f) => `<tr><td style="padding:7px 0;border-bottom:1px solid ${grid}">${html(f.label)}</td><td align="right" style="padding:7px 0;border-bottom:1px solid ${grid};font-size:18px;font-weight:700;white-space:nowrap">${html(f.text)}</td></tr>`).join('');
    const visuals = c.visuals.flatMap((v) => (said(v) ? [`<h3 style="margin:16px 0 3px;font-size:15px">${html(v.title)}</h3>${p(said(v)!, `color:${soft}`)}`] : [])).join('');
    if (!figures && !visuals) return '';
    return `<h2 style="margin:30px 0 8px;font-size:19px">${html(c.name)}</h2>${figures ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:15px">${figures}</table>` : ''}${visuals}`;
  };
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${html(l.title)}</title></head>
<body style="margin:0;background:#ffffff;color:${ink};font:15px/1.5 'Segoe UI',Arial,Helvetica,sans-serif"><div style="max-width:620px;margin:0 auto;padding:26px 20px 34px">
<h1 style="margin:0 0 6px;font-size:25px;line-height:1.2">${html(l.title)}</h1>
${l.notes.map((n) => p(n, `color:${soft}`)).join('')}
${l.alert ? p(l.alert, 'margin-top:14px;font-size:18px;font-weight:700') : ''}
<p style="margin:18px 0 0"><a href="${html(l.link)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:${accent};color:${inkOn(accent)};font-weight:700;text-decoration:none">${html(t('team.message.open'))}</a></p>
${l.pages.map(page).join('\n')}
${p(l.why, `margin-top:34px;padding-top:12px;border-top:1px solid ${grid};font-size:13px;color:${soft}`)}
</div></body></html>`;
}
