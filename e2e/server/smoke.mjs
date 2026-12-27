/** Memeriksa server yang sedang berjalan: masuk sebagai dua orang dan membandingkan baris yang mereka terima. */
const base = process.argv[2] ?? 'http://localhost:8080';

async function visitor(name) {
  const response = await fetch(`${base}/api/sign-in`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, password: `coba-nusabi-${name}` }) });
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  const cookie = response.headers.getSetCookie()[0].split(';')[0];
  const call = async (path, init = {}) => (await fetch(base + path, { ...init, headers: { cookie, 'content-type': 'application/json' } })).json();
  return { reports: () => call('/api/reports'), ask: async (sql) => (await call('/api/reports/penjualan/query', { method: 'POST', body: JSON.stringify({ sql }) })).rows };
}

const lead = await visitor('direktur');
let reports = [];
for (let i = 0; i < 60; i++) {
  reports = await lead.reports();
  if (reports[0]?.at) break;
  await new Promise((r) => setTimeout(r, 1000));
}
if (!reports[0]?.at) throw new Error('Laporan tidak pernah mendapat data.');
const sql = 'SELECT count(*), count(DISTINCT id_toko) FROM tbl_penjualan';
const [all, own] = [await lead.ask(sql), await (await visitor('manajer')).ask(sql)];
console.log({ rules: reports[0].rules, all, own });
if (all[0][0] !== 6211 || own[0][0] >= all[0][0] || own[0][0] === 0) throw new Error('Barisnya tidak sesuai harapan.');
