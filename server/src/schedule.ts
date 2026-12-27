/** Jadwal pembaruan: setiap hari (atau hari tertentu) pada sebuah jam, atau setiap sekian menit. */
export type Schedule = { at: string; days?: number[] } | { minutes: number };

export const isSchedule = (v: unknown): v is Schedule => {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as { at?: unknown; days?: unknown; minutes?: unknown };
  if (typeof s.minutes === 'number') return Number.isInteger(s.minutes) && s.minutes >= 5;
  return typeof s.at === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.at) && (s.days === undefined || (Array.isArray(s.days) && s.days.length > 0 && s.days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)));
};

/** Selama ada yang membaca, datanya dibaca lagi paling sering setiap sekian menit. */
export const isLive = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 60;

interface Local {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const cache = new Map<string, Intl.DateTimeFormat>();

/** Jam dinding di sebuah zona waktu. */
export function localTime(at: Date, timezone: string): Local {
  let f = cache.get(timezone);
  if (!f) cache.set(timezone, (f = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })));
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return { year: p.year!, month: p.month!, day: p.day!, hour: p.hour!, minute: p.minute! };
}

/** Tanggal hari ini di sebuah zona waktu, sebagai teks ISO. */
export function localDate(at: Date, timezone: string): string {
  const l = localTime(at, timezone);
  return `${l.year}-${String(l.month).padStart(2, '0')}-${String(l.day).padStart(2, '0')}`;
}

/** Saat ketika jam dinding menunjukkan waktu itu. Jam yang terlewat karena pergantian waktu musim panas maju ke jam berikutnya. */
function atLocal(l: Local, timezone: string): Date {
  const wanted = Date.UTC(l.year, l.month - 1, l.day, l.hour, l.minute);
  const missing = (at: number) => {
    const seen = localTime(new Date(at), timezone);
    return wanted - Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute);
  };
  let guess = wanted;
  for (let i = 0; i < 3; i++) guess += missing(guess);
  return new Date(guess + Math.max(0, missing(guess)));
}

export function nextRun(schedule: Schedule, after: Date, timezone: string): Date {
  if ('minutes' in schedule) return new Date(after.getTime() + schedule.minutes * 60_000);
  const [hour, minute] = schedule.at.split(':').map(Number) as [number, number];
  const today = localTime(after, timezone);
  for (let i = 0; i <= 8; i++) {
    const noon = new Date(Date.UTC(today.year, today.month - 1, today.day + i, 12));
    const weekday = ((noon.getUTCDay() + 6) % 7) + 1;
    if (schedule.days && !schedule.days.includes(weekday)) continue;
    const at = atLocal({ year: noon.getUTCFullYear(), month: noon.getUTCMonth() + 1, day: noon.getUTCDate(), hour, minute }, timezone);
    if (at > after) return at;
  }
  throw new Error('No next run found.');
}
