import { useEffect, useRef, useState, type FormEvent } from 'react';
import { closeComments, removeComment, useCommentStore, writeComment, type Comment } from '../../app/comments';
import { teamErrorText, useTeamStore } from '../../app/team';
import { confirmAction, toast } from '../../app/uiStore';
import { useLocale, useT } from '../../i18n';
import type { Page, VisualConfig } from '../../report/types';
import { Icon } from '../common/Icon';

const frameOf = (id: string) => document.querySelector<HTMLElement>(`[data-visual-id="${CSS.escape(id)}"]`);
/** Judul seperti yang terbaca di layar, juga bila judulnya dibuat otomatis. */
const titleOf = (v: VisualConfig) => frameOf(v.id)?.getAttribute('aria-label') || v.title || v.type;

/** Komentar tentang halaman ini, di samping grafiknya. Setiap komentar mencatat umur data dan pilihan yang dilihat penulisnya. */
export function Comments({ page, here, seen }: { page: Page; here: Comment[]; seen: string | null }) {
  const t = useT();
  const locale = useLocale();
  const visual = useCommentStore((s) => s.visual);
  const reading = useTeamStore((s) => s.reading)!;
  const [text, setText] = useState('');
  const [everybody, setEverybody] = useState(false);
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // Dibuka dari sebuah grafik: isiannya langsung tentang grafik itu.
  useEffect(() => box.current?.focus({ preventScroll: true }), [visual]);
  // Urutannya seperti percakapan: yang terbaru di bawah, dekat isiannya.
  useEffect(() => {
    // Bukan scrollTo: di Chrome baru fungsi itu mengembalikan janji, dan React akan menganggapnya fungsi pembersih.
    if (panel.current) panel.current.scrollTop = panel.current.scrollHeight;
  }, [here.length]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && closeComments();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const about = page.visuals.find((v) => v.id === visual) ?? null;
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await writeComment(reading.id, { page: page.id, visual: about?.id ?? null, about: about ? titleOf(about) : page.name, seen, text: text.trim(), everybody });
      setText('');
    } catch (x) {
      toast('error', teamErrorText(x, t));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (c: Comment) => {
    if (!(await confirmAction(t('comment.removeAsk', { name: c.name }), true))) return;
    await removeComment(reading.id, c.id).catch((x: unknown) => toast('error', teamErrorText(x, t)));
  };
  const show = (c: Comment) => {
    const frame = c.visual && frameOf(c.visual);
    if (!frame) return;
    frame.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    frame.focus({ preventScroll: true });
  };
  return (
    <aside ref={panel} className="reader-comments" aria-labelledby="comments-title" data-testid="comments">
      <div className="reader-comments-head">
        <h2 id="comments-title">{t('comment.title')}</h2>
        <button type="button" className="icon-btn" onClick={closeComments} aria-label={t('common.close')}>
          <Icon name="x" size={18} />
        </button>
      </div>
      {here.length === 0 && <p className="reader-comments-none">{t('comment.none')}</p>}
      <ul aria-live="polite">
        {here.map((c) => (
          <li key={c.id}>
            {c.visual && page.visuals.some((v) => v.id === c.visual) ? (
              <button type="button" className="reader-comments-about" onClick={() => show(c)}>
                {c.about}
              </button>
            ) : (
              <b>{c.visual ? c.about : t('comment.page')}</b>
            )}
            <p>{c.text}</p>
            <small>
              {[`${c.name}, ${when(c.at)}`, c.seen && t('comment.seen', { what: c.seen }), c.data && t('comment.data', { date: when(c.data) })].filter(Boolean).join('; ')}
            </small>
            {c.mayRemove && (
              <button type="button" className="reader-comments-remove" onClick={() => void remove(c)} aria-label={`${t('comment.remove')}: ${c.name}`}>
                {t('comment.remove')}
              </button>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => void save(e)}>
        <label>
          {t('comment.about')}
          <select value={about?.id ?? ''} onChange={(e) => useCommentStore.setState({ visual: e.target.value || null })}>
            <option value="">{t('comment.page')}</option>
            {page.visuals.filter((v) => v.type !== 'slicer' && v.type !== 'parameter').map((v) => (
              <option key={v.id} value={v.id}>
                {titleOf(v)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('comment.text')}
          <textarea ref={box} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} rows={3} required />
        </label>
        {reading.split && (
          <div className="reader-comments-check">
            <label>
              <input type="checkbox" checked={everybody} onChange={(e) => setEverybody(e.target.checked)} aria-describedby="everybody-hint" />
              {t('comment.everybody')}
            </label>
            <small id="everybody-hint">{t('comment.everybodyHint')}</small>
          </div>
        )}
        <button type="submit" className="team-button main" disabled={busy || !text.trim()}>
          {t('comment.save')}
        </button>
      </form>
    </aside>
  );
}
