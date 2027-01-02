import { claims } from './claims';
import { equipment } from './equipment';
import { factory } from './factory';
import type { Starter } from './kit';
import { marketing } from './marketing';
import { retail } from './retail';
import { safety } from './safety';
import { shipping } from './shipping';
import { survey } from './survey';

export type { Starter, StarterTable } from './kit';
export { csvOf } from './kit';

/** Data contoh karangan untuk mencoba prompt dan alat analisis, satu per bidang. */
export const STARTERS: Starter[] = [retail, marketing, factory, equipment, shipping, safety, claims, survey];

export const starterById = (id: string | null | undefined): Starter | undefined => STARTERS.find((s) => s.id === id);
