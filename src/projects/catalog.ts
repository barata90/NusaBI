import type { Text2 } from '../templates/types';
import facts from './facts.json';

/**
 * Proyek portofolio yang memakai NusaBI. Laporannya disalin dari situs masing-masing oleh scripts/projects/sync.mjs ke
 * public/projects/, dan angka di kartunya (`facts.json`) dihitung dari berkas yang sama. Isi laporannya berbahasa Inggris.
 */

export type ProjectSkill = 'quality' | 'warehouse' | 'statistics' | 'learning' | 'forecast' | 'finance' | 'operations' | 'people' | 'customers' | 'survey';

export const PROJECT_SKILLS: ProjectSkill[] = ['quality', 'warehouse', 'statistics', 'learning', 'forecast', 'finance', 'operations', 'people', 'customers', 'survey'];

export interface ProjectFacts {
  savedAt: string;
  bytes: number;
  tables: number;
  rows: number;
  relationships: number;
  measures: number;
  visuals: number;
  kinds: number;
  pages: string[];
}

export interface Project {
  id: string;
  /** Nama proyek; tidak diterjemahkan. */
  title: string;
  question: Text2;
  data: Text2;
  /** Perusahaan dan datanya karangan. */
  synthetic?: boolean;
  skills: ProjectSkill[];
  site: string;
  code: string;
}

const links = (id: string) => ({ site: `https://${id}.vercel.app`, code: `https://github.com/barata90/${id}` });

export const PROJECTS: Project[] = [
  {
    id: 'everyone-accounted-for',
    title: 'Everyone Accounted For',
    question: { en: 'Where did everybody in the headcount go?', id: 'Ke mana perginya setiap orang dalam hitungan pegawai?' },
    data: { en: '184 monthly files about two million real employees of the U.S. federal government.', id: '184 berkas bulanan tentang dua juta pegawai pemerintah federal Amerika Serikat, data asli.' },
    skills: ['people', 'quality', 'statistics', 'forecast'],
    ...links('everyone-accounted-for'),
  },
  {
    id: 'every-line-checked',
    title: 'Every Line Checked',
    question: { en: 'Which payments need a question?', id: 'Pembayaran mana yang perlu ditanyakan?' },
    data: { en: '3,258,830 real invoice lines of a telecom fund, each one tested, and 251,734 purchase lines of a company.', id: '3.258.830 baris tagihan asli sebuah dana telekomunikasi, diuji satu per satu, dan 251.734 baris pembelian sebuah perusahaan.' },
    skills: ['finance', 'quality', 'statistics', 'learning'],
    ...links('every-line-checked'),
  },
  {
    id: 'cause-for-alarm',
    title: 'Cause for Alarm',
    question: { en: 'Which number needs a call this morning?', id: 'Angka mana yang perlu ditelepon pagi ini?' },
    data: { en: '25 million rows from the rail network of Kuala Lumpur, checked every day.', id: '25 juta baris dari jaringan kereta Kuala Lumpur, diperiksa setiap hari.' },
    skills: ['operations', 'quality', 'forecast'],
    ...links('cause-for-alarm'),
  },
  {
    id: 'wellhead-to-boardroom',
    title: 'Wellhead to Boardroom',
    question: { en: 'What did one late order cost?', id: 'Berapa kerugian akibat satu pesanan yang terlambat?' },
    data: { en: 'From SAP-style tables to the board report: 18 tables in a star schema. The gas company and its data are invented.', id: 'Dari tabel bergaya SAP sampai laporan direksi: 18 tabel dalam star schema. Perusahaan gas dan datanya karangan.' },
    synthetic: true,
    skills: ['warehouse', 'finance', 'operations'],
    ...links('wellhead-to-boardroom'),
  },
  {
    id: 'sunday-to-thursday',
    title: 'Sunday to Thursday',
    question: { en: 'Five teams, five questions, one working week', id: 'Lima tim, lima pertanyaan, satu pekan kerja' },
    data: { en: 'Property sales and licences from the open data of Qatar, and a public email test with 64,000 shoppers.', id: 'Penjualan properti dan perizinan dari data terbuka Qatar, serta uji surel terbuka dengan 64.000 pembeli.' },
    skills: ['customers', 'statistics', 'forecast', 'learning'],
    ...links('sunday-to-thursday'),
  },
  {
    id: 'first-to-notice',
    title: 'First to Notice',
    question: { en: 'What did eleven Malaysian wallets and digital banks change, and who gains?', id: 'Apa yang diubah sebelas dompet dan bank digital Malaysia, dan siapa yang untung?' },
    data: { en: '57 dated changes and 137 campaigns, collected from public pages and app release notes.', id: '57 perubahan bertanggal dan 137 kampanye, dikumpulkan dari halaman publik dan catatan rilis aplikasi.' },
    skills: ['customers', 'finance'],
    ...links('first-to-notice'),
  },
  {
    id: 'straight-answers',
    title: 'Straight Answers',
    question: { en: 'Can you trust this online survey?', id: 'Dapatkah survei daring ini dipercaya?' },
    data: { en: '35,512 real interviews from the UAE, Saudi Arabia and Indonesia, in twelve waves.', id: '35.512 wawancara asli dari UEA, Arab Saudi, dan Indonesia, dalam dua belas gelombang.' },
    skills: ['survey', 'statistics', 'learning', 'quality'],
    ...links('straight-answers'),
  },
];

const FACTS = facts as Record<string, ProjectFacts>;

export const projectFacts = (id: string): ProjectFacts => FACTS[id]!;
export const projectById = (id: string | null | undefined): Project | undefined => PROJECTS.find((p) => p.id === id);

/** Alamat berkas statis di situs yang sama. */
export const projectReportUrl = (id: string): string => `${import.meta.env.BASE_URL}projects/${id}.nusabi.json`;
export const projectImageUrl = (id: string): string => `${import.meta.env.BASE_URL}projects/${id}.webp`;
