import { FINANCE_TEMPLATE } from './defs/finance';
import { INVENTORY_TEMPLATE } from './defs/inventory';
import { SALES_TEMPLATE } from './defs/sales';
import type { TemplateDef } from './types';

/** Template laporan bawaan (Sub-fase 3B), urutan tampil di galeri. */
export const TEMPLATES: TemplateDef[] = [SALES_TEMPLATE, FINANCE_TEMPLATE, INVENTORY_TEMPLATE];

export function templateById(id: string): TemplateDef | undefined {
  return TEMPLATES.find((t) => t.id === id);
}
