/*
 * Dijalankan sebelum aplikasinya, dan tidak bergantung pada berkas lain.
 * Bila satu berkas saja tidak sampai, browser tidak menjalankan aplikasinya dan halamannya kosong tanpa penjelasan.
 * Halamannya dimuat sekali lagi dengan sendirinya. Bila tetap gagal, tulisannya mengatakan sebabnya dan memberi tombol.
 */
(() => {
  const KEY = 'nusabi.start';
  const WORDS = {
    id: {
      again: 'Sebagian berkas belum sampai. Halaman ini dimuat sekali lagi.',
      stopped: 'Sebagian berkas belum sampai. Periksa koneksi Anda, lalu coba lagi.',
      slow: 'Jaringannya lambat. Berkasnya masih diambil.',
      button: 'Coba lagi',
    },
    en: {
      again: 'Some files did not arrive. This page loads once more.',
      stopped: 'Some files did not arrive. Check your connection, then try again.',
      slow: 'The network is slow. The files are still on their way.',
      button: 'Try again',
    },
  };
  // Urutannya sama dengan src/i18n: alamatnya, pilihan yang tersimpan, lalu bahasa halamannya.
  const chosen = () => {
    try {
      return new URLSearchParams(location.search).get('lang') ?? localStorage.getItem('nusabi.lang');
    } catch {
      return null;
    }
  };
  const words = WORDS[chosen()] ?? WORDS[document.documentElement.lang] ?? WORDS.id;
  // Tulisan pembukanya hilang begitu aplikasinya berjalan. Sesudah itu aplikasinya sendiri yang memberi tahu.
  const start = () => document.getElementById('start');

  /** Sekali semenit, supaya halamannya tidak terus dimuat ulang di jaringan yang terputus. */
  const mayReload = () => {
    try {
      const last = Number(sessionStorage.getItem(KEY) ?? 0);
      if (Date.now() - last < 60_000) return false;
      sessionStorage.setItem(KEY, String(Date.now()));
      return true;
    } catch {
      return false;
    }
  };

  const say = (text, button) => {
    const box = start();
    if (!box) return;
    box.querySelector('progress')?.remove();
    const p = box.querySelector('p') ?? box.appendChild(document.createElement('p'));
    p.textContent = text;
    if (!button || box.querySelector('button')) return;
    const b = p.parentElement.appendChild(document.createElement('button'));
    b.type = 'button';
    b.textContent = words.button;
    b.addEventListener('click', () => location.reload());
  };

  let failed = false;
  const fail = () => {
    if (failed || (document.body && !start())) return;
    failed = true;
    const show = () => {
      if (!mayReload()) return say(words.stopped, true);
      say(words.again, false);
      setTimeout(() => location.reload(), 1500);
    };
    if (document.readyState === 'loading') addEventListener('DOMContentLoaded', show, { once: true });
    else show();
  };

  addEventListener(
    'error',
    (e) => {
      const el = e.target;
      if (el instanceof HTMLScriptElement || (el instanceof HTMLLinkElement && el.rel === 'stylesheet')) fail();
    },
    true,
  );
  setTimeout(() => {
    if (!failed && start()) say(words.slow, true);
  }, 20_000);
})();
