/**
 * Pengganti `createIsValidFunction` milik `apache-arrow` (berkas `builder/valid.mjs`) yang tidak
 * memakai `new Function`. Aslinya menyusun badan fungsi `switch` sebagai teks lalu mengompilasinya
 * dengan `new Function`, yang ditolak CSP produksi tanpa `'unsafe-eval'` (temuan T01). Semua builder
 * Arrow (termasuk `vectorFromArray`) memanggil fungsi ini, sehingga build mengganti modul aslinya
 * dengan modul ini (plugin `nusabi:arrow-tanpa-eval` di vite.config.ts).
 *
 * Semantik sama dengan aslinya: nilai dianggap kosong bila sama persis (`===`, seperti `case` pada
 * `switch`) dengan salah satu `nullValues`, atau bila NaN dan daftar memuat NaN.
 */
export function createIsValidFunction<T = unknown>(nullValues?: ReadonlyArray<unknown>): (value: T | null | undefined) => boolean {
  if (!nullValues || nullValues.length <= 0) {
    return function isValid() {
      return true;
    };
  }
  const values = nullValues.filter((x) => x === x);
  const checkNaN = values.length !== nullValues.length;
  if (values.length === 2 && values[0] === null && values[1] === undefined && !checkNaN) {
    // Bentuk bawaan builder (`[null, undefined]`), jalur tercepat.
    return function isValid(x) {
      return x !== null && x !== undefined;
    };
  }
  return function isValid(x) {
    if (checkNaN && x !== x) return false;
    for (let i = 0; i < values.length; i++) if (x === values[i]) return false;
    return true;
  };
}
