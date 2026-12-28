<p><a href="SERVER.en.md"><picture><source media="(prefers-color-scheme: dark)" srcset="tab/english-off-dark.svg"><img src="tab/english-off.svg" alt="English" height="42"></picture></a><a href="SERVER.md"><picture><source media="(prefers-color-scheme: dark)" srcset="tab/indonesia-on-dark.svg"><img src="tab/indonesia-on.svg" alt="Bahasa Indonesia (halaman ini)" height="42"></picture></a></p>

# NusaBI untuk tim

NusaBI di browser cukup untuk satu orang dengan berkasnya sendiri. Sebuah kantor biasanya membutuhkan lebih dari itu: data dibaca langsung dari *database*, setiap orang masuk dengan akunnya dan hanya melihat barisnya sendiri, datanya baru setiap pagi, dan laporannya tetap cepat walaupun barisnya ratusan juta.

Folder `server/` berisi satu program yang mengerjakan semua itu. Program ini dijalankan di komputer kantor sendiri. Laporan, akun, dan datanya tidak pernah keluar dari komputer itu, dan tidak ada biaya lisensi per orang.

Laporan disusun di NusaBI yang sama. Yang bertambah hanya beberapa tombol: **Impor dari database**, **Terbitkan ke server**, **Pembaruan**, **Orang**, dan **Email**.

## Mencoba di komputer sendiri

Prasyarat: Node.js 22.13 atau lebih baru.

```bash
npm ci && npm run build
```

```bash
npm ci --prefix server && npm run build --prefix server
```

```bash
npm run example --prefix server
```

Buka http://localhost:8080. Contohnya memakai *database* SQLite berisi data NusaMart dan tiga akun:

| Nama | Kata sandi | Yang dilihat |
|---|---|---|
| `admin` | `coba-nusabi-admin` | semuanya, termasuk layar **Orang** |
| `direktur` | `coba-nusabi-direktur` | laporan penjualan, semua baris |
| `manajer` | `coba-nusabi-manajer` | laporan yang sama, hanya baris Pulau Jawa |

Contoh kedua memakai PostgreSQL dan kotak surat percobaan. Untuk yang ini cukup Docker:

```bash
docker compose -f server/example/compose.yaml up --build
```

Laporannya di http://localhost:8080 dan email yang dikirimnya di http://localhost:8025. Emailnya tidak keluar dari komputer Anda.

## Memasang untuk kantor

Semua pengaturan ada di satu berkas, `nusabi-server.json`. Nilai yang diawali `$` diambil dari variabel lingkungan, sehingga kata sandi tidak perlu ditulis di berkas.

```json
{
  "title": "Laporan kantor",
  "language": "id",
  "timezone": "Asia/Makassar",
  "store": "data",
  "port": 8080,
  "address": "https://laporan.contoh.id",
  "databases": {
    "penjualan": {
      "type": "postgres",
      "title": "Database penjualan",
      "host": "db.contoh.id",
      "database": "penjualan",
      "user": "nusabi",
      "password": "$DB_PASSWORD",
      "encrypt": true
    }
  }
}
```

Periksa sambungannya, lalu jalankan:

```bash
node server/dist/main.js check nusabi-server.json
```

```bash
node server/dist/main.js nusabi-server.json
```

Saat pertama dijalankan, program menulis nama dan kata sandi sekali pakai untuk pengelola pertama. Perintah lain: `password <nama>` membuat kata sandi baru, dan `refresh <laporan>` memperbarui satu laporan sekarang juga.

| Pengaturan | Arti |
|---|---|
| `title`, `language` | Nama di halaman masuk, dan bahasa awal (`id` atau `en`). Setiap orang dapat memilih bahasanya sendiri. |
| `store` | Folder tempat laporan, data, dan akun disimpan. |
| `host`, `port` | Bawaan `127.0.0.1` dan `8080`: hanya komputer itu sendiri yang dapat membukanya. |
| `address` | Alamat yang dibuka pembaca bila ada perantara (*reverse proxy*) di depannya, mis. `https://laporan.contoh.id`. |
| `https` | Sertifikat sendiri: `{ "certificate": "…", "key": "…" }`. |
| `timezone` | Zona waktu untuk jadwal, tanggal hari ini, dan pesan. |
| `look` | Folder berisi `look.css`, huruf, dan gambar perusahaan. Semua layar pembaca memakainya. |
| `databases` | Sambungan *database*, lihat bagian berikutnya. |
| `company` | Masuk dengan akun perusahaan, lihat bagian [Orang dan hak baca](#orang-dan-hak-baca). |
| `mail`, `messages` | Email dan pesan, lihat bagian [Email dan pesan](#email-dan-pesan). |
| `reports`, `people` | Laporan dan akun yang disimpan bersama pengaturan ini, mis. di Git. Sebuah laporan punya `title`, `file`, dan bila perlu `schedule` (`{ "at": "06:30" }` atau `{ "minutes": 60 }`) serta `live` (mengikuti sumbernya setiap 1 sampai 60 menit). Laporan diterbitkan lagi bila berkasnya berubah; akun hanya dibuat bila belum ada. |
| `limits` | `rows` (baris paling banyak per grafik, bawaan 200.000), `seconds` (lama hitungan paling lama, bawaan 60), `memory`, dan `threads`. |

Bila alamatnya dapat dibuka komputer lain, program menolak berjalan tanpa enkripsi (`https`, atau `address` yang berawalan `https://`).

## Database

| `type` | Yang perlu diisi | Diuji dengan |
|---|---|---|
| `postgres` | `host`, `database`, `user`, `password`, `encrypt`, `timezone` | PostgreSQL 17 |
| `mysql` | `host`, `database`, `user`, `password`, `encrypt` | MySQL 8.4 |
| `sqlserver` | `host`, `database`, `user`, `password`, `encrypt` | SQL Server 2022 |
| `oracle` | `host`, `database` (nama layanan), `user`, `password` | Oracle 23 |
| `sqlite`, `duckdb` | `path` | berkas sungguhan |
| `folder` | `path` ke folder Excel, CSV, Parquet, atau JSON. Berkas sejenis di sebuah subfolder menjadi satu tabel | 32 berkas contoh |
| `web` | `addresses`: nama tabel dan alamat berkasnya, mis. data terbuka pemerintah | server tiruan |
| `bigquery` | `project`, `path` (berkas kunci) atau `key`, `dataset`, `location` | emulator BigQuery dan server tiruan |
| `snowflake` | `account`, `database`, `warehouse`, `user`, `key` atau `token`, `schema`, `role` | server tiruan menurut dokumentasi resminya |
| `databricks` | `host`, `warehouse`, `catalog`, `token`, `schema` | server tiruan menurut dokumentasi resminya |

`encrypt`: `true` memeriksa sertifikat *database*, `"unchecked"` mengenkripsi tanpa memeriksanya, `false` tanpa enkripsi.

Pakai akun *database* yang hanya boleh membaca. NusaBI juga membuka setiap sambungan sebagai baca saja dan hanya meneruskan satu `SELECT`.

Di penyunting, **File → Impor dari database** menampilkan tabelnya beserta isi pertamanya. Untuk tabel besar, 100.000 baris pertama cukup untuk menyusun laporan. Sesudah diterbitkan, server membaca semua barisnya, kecuali Anda memilih [hanya hari-hari terakhir](#data-besar).

## Orang dan hak baca

Layar **Orang** mengatur siapa yang boleh membaca laporan apa. Untuk setiap laporan pilihannya tiga: tidak boleh, semua baris, atau hanya baris sebuah peran. Peran dibuat di laporannya sendiri, di **Kelola → Siapa melihat apa**.

Server menyimpan satu berkas data untuk setiap peran, berisi hanya baris yang boleh dilihat peran itu. Pertanyaan seorang pembaca dijalankan atas berkas perannya, sehingga baris orang lain tidak dapat ditemukan dengan cara apa pun, termasuk dengan menulis SQL sendiri.

**Akun perusahaan.** Microsoft Entra ID, Google, Okta, Keycloak, dan layanan lain yang memakai *OpenID Connect* dapat dipakai untuk masuk:

```json
"company": {
  "name": "Microsoft",
  "issuer": "https://login.microsoftonline.com/<tenant>/v2.0",
  "client": "<nomor aplikasi>",
  "secret": "$COMPANY_SECRET",
  "groups": {
    "<kelompok direksi>": { "reads": { "penjualan": "*" } },
    "<kelompok data>": { "edits": true }
  }
}
```

Daftarkan alamat kembali `https://laporan.contoh.id/api/company/back` di layanan akunnya. Hak sebuah kelompok berlaku untuk semua anggotanya, dan dibaca lagi setiap kali orangnya masuk. Alur masuknya diuji dengan Dex, layanan akun sungguhan yang memakai standar yang sama; Microsoft dan Google belum dicoba dengan akun kantor yang sebenarnya.

## Data baru setiap pagi

Jadwalnya dipilih saat menerbitkan: setiap hari, Senin sampai Jumat, setiap jam, atau hanya dengan tombol. Pada setiap pembaruan server:

1. membaca semua tabel dari sumbernya ke folder baru;
2. menjalankan langkah pembersihan yang sama seperti di penyunting;
3. memeriksa aturan datanya;
4. memisahkan baris setiap peran;
5. mengganti data lama sekaligus, lalu menghitung semua halaman lebih dulu supaya langsung terbuka.

Bila sebuah aturan penting dilanggar, sebuah kolom hilang, atau *database* tidak menjawab, data baru tidak dipakai. Pembaca tetap melihat data terakhir yang benar beserta tanggalnya, dan alasannya tercatat di **Pembaruan**. Layar itu juga menyimpan 20 versi terakhir laporannya.

**Mengikuti sumbernya.** Centang **Ikuti sumbernya selama ada yang membaca** saat menerbitkan, lalu pilih setiap berapa menit, paling cepat setiap menit. Selama laporannya terbuka di layar seseorang, datanya dibaca lagi dan angkanya berganti sendiri, tanpa klik. Berapa pun orang yang membaca, *database* ditanya satu kali. Bila tidak ada yang membaca, *database* tidak ditanya. Pilihan ini dapat dipakai bersama jadwal biasa.

Laporan yang tidak mengikuti sumbernya juga berganti sendiri: halaman yang dibiarkan terbuka menampilkan data baru dalam 15 detik sesudah pembaruan selesai. Halaman yang lima menit tidak disentuh tidak memperpanjang sesinya, jadi orangnya tetap harus masuk lagi sesudah 12 jam.

Pembaruan otomatis berturut-turut dengan hasil yang sama dicatat sebagai satu baris, dan hanya dikabarkan satu kali setiap hari.

## Email dan pesan

```json
"mail": { "host": "smtp.contoh.id", "user": "laporan@contoh.id", "password": "$MAIL_PASSWORD", "from": "Laporan <laporan@contoh.id>" },
"messages": [
  { "type": "teams", "address": "$TEAMS_ADDRESS", "when": ["problem"] },
  { "type": "mail", "address": "tim-data@contoh.id", "when": ["problem", "done"] }
]
```

**Email untuk pembaca.** Setiap orang memintanya sendiri lewat tombol **Email** di daftar laporan, dan hanya ke alamat di akunnya. Pilihannya: setiap hari sesudah pembaruan pertama, atau hanya bila sebuah angka melewati batas yang ia tentukan. Isinya angka dan kesimpulan setiap halaman, dihitung dari baris perannya, dengan slide PowerPoint atau lembar Excel bila diminta. Hak bacanya diperiksa lagi setiap kali. Akun perusahaan yang 60 hari tidak masuk berhenti menerima email.

**Pesan untuk yang mengurus data.** Pesan dapat dikirim ke Microsoft Teams, Slack, alamat web lain (`webhook`), atau email. Pilihan `when`: `problem` (data baru tidak dipakai, atau ada aturan yang dilanggar), `done` (semuanya baik), dan `comment` (seorang pembaca menulis komentar).

## Komentar

Tombol **Komentar** membuka panel di samping halamannya. Setiap pembaca dapat menulis tentang sebuah grafik atau tentang seluruh halaman, mis. mengapa sebuah angka berubah. Komentarnya mencatat umur data dan pilihan yang sedang aktif, jadi tetap jelas angka mana yang dibicarakan sesudah datanya berganti. Orang lain melihatnya dalam 15 detik, tanpa memuat ulang halaman.

Sebuah komentar dapat menyebut angka. Karena itu ia hanya terlihat oleh orang yang melihat baris yang sama dan oleh yang melihat semua baris. Penulisnya dapat memilih untuk memperlihatkannya kepada semua pembaca laporan itu. Komentar dapat dihapus oleh penulisnya dan oleh penyusun laporan.

## Data besar

Laporan dihitung di server. Browser hanya menerima hasilnya, jadi laporan juga terbuka cepat di ponsel.

**Hanya hari-hari terakhir.** Untuk tabel yang sangat besar, pilih **Tabel yang sangat besar** saat menerbitkan: kolom tanggalnya, dan banyaknya hari yang dibaca lagi setiap kali. Baris yang lebih lama diambil dari pembaruan sebelumnya. Yang berubah atau dihapus di hari-hari itu ikut terbaca, begitu juga baris tanpa tanggal. Perubahan di baris yang lebih lama terbaca saat semua baris dibaca lagi: otomatis seminggu sekali, bila kolom tabelnya berubah, atau dengan tombol **Baca semua baris** di layar **Pembaruan**. Berlaku untuk semua jenis *database* kecuali berkas (`duckdb`, `folder`, `web`).

Diukur di komputer dengan 2 prosesor 2,1 GHz:

| Yang diukur | Lama |
|---|---|
| Pembaruan lengkap 100 juta baris penjualan (berkas Parquet 1.036 MB), dua aturan, dan satu peran | 11,7 detik |
| Pembaruan lengkap 20 juta baris dari PostgreSQL | 55,9 detik |
| Pembaruan yang sama, hanya 35 hari terakhir (506.357 baris) | 7,0 sampai 8,2 detik |
| Satu grafik atas 100 juta baris yang belum pernah dihitung | 0,3 sampai 4,6 detik |
| Satu halaman berisi enam grafik sesudah pembaruan | 0,009 detik |
| 1.000 orang masuk, 20 sekaligus, dan membuka halaman pertama sebuah laporan kepegawaian (11 pertanyaan) | 55 detik untuk semuanya |

Yang memakai 100 juta baris dapat diulang dengan `NUSABI_PERF_ROWS=100000000 npx vitest run tests/large.test.ts` di folder `server/`. Dari *database*, lama pembaruan bergantung pada kecepatan *database* dan jaringannya.

## Keamanan

- Kata sandi disimpan sebagai hasil *scrypt*. Sesudah lima kali salah, percobaan berikutnya harus menunggu, paling lama 15 menit.
- Sesi berakhir sesudah 12 jam tanpa dipakai, dan langsung berakhir bila kata sandinya diganti atau akunnya dihapus.
- Setiap alamat memeriksa hak orangnya sendiri. Laporan yang tidak dibagikan dijawab sama seperti laporan yang tidak ada.
- Pertanyaan pembaca hanya boleh berupa satu `SELECT`, dijalankan di mesin yang tidak dapat membuka berkas lain, dengan batas baris dan waktu.
- Halaman memakai aturan keamanan browser (CSP) yang sama ketatnya dengan versi web.

## Cadangan dan pemindahan

Semua yang perlu dicadangkan ada di folder `store`. Hentikan programnya, salin foldernya, lalu jalankan lagi di mana pun. Memperbarui NusaBI: ambil kode baru, rakit, dan jalankan ulang; laporan lama tetap terbuka.

## Yang belum ada

- Server menyimpan salinan datanya sendiri, yang umurnya dapat sampai satu menit. Grafik yang bertanya langsung ke *database* pada setiap klik belum ada.
- Satu server melayani satu kantor. Pembagian kerja ke beberapa server belum ada.
- Snowflake dan Databricks belum pernah dicoba dengan akun sungguhan.

## Bagaimana ini diuji

`npm test --prefix server` menjalankan ujinya. *Database* sungguhan ikut diuji bila alamatnya diberikan lewat variabel lingkungan; di GitHub semuanya berjalan pada setiap perubahan (`.github/workflows/ci.yml`): PostgreSQL, MySQL, SQL Server, Oracle, emulator BigQuery, dan Dex. Uji browser ada di `e2e/server/`, dan contoh Docker dijalankan dari awal sampai emailnya diterima.

Mesin di server dan di browser memakai kode dan versi DuckDB yang sama. Sebuah laporan kepegawaian dengan 24 tabel dibaca dua kali, dari berkasnya dan dari PostgreSQL: ke-82 *measure* dan semua grafik di 12 halaman memberi angka yang sama, untuk semua baris maupun untuk satu peran.
