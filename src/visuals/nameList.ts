import type { TFunction } from '../i18n';

const MAX_NAMES = 5;

/** "A, B, C dan 4 lainnya". */
export function nameList(names: string[], t: TFunction, max = MAX_NAMES): string {
  if (names.length <= max) return names.join(', ');
  return t('visual.moreItems', { names: names.slice(0, max).join(', '), n: names.length - max });
}
