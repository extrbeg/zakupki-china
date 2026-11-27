// Упаковка товара: размеры одной упаковки (Д × Ш × В, см), вес одной упаковки (кг брутто) и сколько единиц в ней.
// Из них считаются CBM упаковки, число мест на количество (вверх до целой упаковки), CBM и вес на всё количество.
// Упаковка хранится у товара (актуальная) и у партии (своя копия на момент поставки — история не пересчитывается).

import type { Batch, Line } from './model';

export interface Pack { packLength?: number; packWidth?: number; packHeight?: number; packWeight?: number; unitsPerPack?: number }
export const PACK_KEYS = ['packLength', 'packWidth', 'packHeight', 'packWeight', 'unitsPerPack'] as const;

const pos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;

/** Только поля упаковки записи. */
export function packOf(src: Pack | undefined): Pack {
  const out: Pack = {};
  for (const k of PACK_KEYS) if (pos(src?.[k])) out[k] = src![k];
  return out;
}

/** Заполнено ли хоть одно поле упаковки. */
export const hasPack = (p: Pack | undefined): boolean => PACK_KEYS.some((k) => pos(p?.[k]));

/** Одинаковы ли две упаковки (пустое = пустое). */
export const samePack = (a: Pack | undefined, b: Pack | undefined): boolean => PACK_KEYS.every((k) => (packOf(a)[k] ?? 0) === (packOf(b)[k] ?? 0));

/** CBM одной упаковки: Д × Ш × В / 1 000 000; нет одного из размеров — undefined. */
export function packCbm(p: Pack): number | undefined {
  return pos(p.packLength) && pos(p.packWidth) && pos(p.packHeight) ? (p.packLength * p.packWidth * p.packHeight) / 1_000_000 : undefined;
}

export interface PackTotals { places?: number; cbm?: number; weight?: number }

/** Мест, CBM и вес на количество: места — кол-во / «в упаковке» вверх до целого; без «в упаковке» — ничего не считается. */
export function packTotals(p: Pack, qty: number | undefined): PackTotals {
  if (!pos(qty) || !pos(p.unitsPerPack)) return {};
  const places = Math.ceil(round(qty / p.unitsPerPack, 9));
  const one = packCbm(p);
  return {
    places,
    cbm: one === undefined ? undefined : round(places * one, 4),
    weight: pos(p.packWeight) ? round(places * p.packWeight, 3) : undefined,
  };
}

/** Размер из старого текстового поля «Размер упаковки»: «60×40×30», «60 x 40 x 30 см», «60*40*30» — числа в см. */
export function parsePackageSize(text: string | undefined): Pick<Pack, 'packLength' | 'packWidth' | 'packHeight'> | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*[xхX×*]\s*(\d+(?:[.,]\d+)?)\s*[xхX×*]\s*(\d+(?:[.,]\d+)?)\s*(см|cm)?\s*$/i.exec(text ?? '');
  if (!m) return null;
  const n = (s: string) => Number(s.replace(',', '.'));
  const [l, w, h] = [n(m[1]), n(m[2]), n(m[3])];
  return pos(l) && pos(w) && pos(h) ? { packLength: l, packWidth: w, packHeight: h } : null;
}

/** Актуальная упаковка товара: свои поля; размеров нет — из старого текста «Размер упаковки». */
export function linePack(line: Line | undefined): Pack {
  if (!line) return {};
  const own = packOf(line);
  if (pos(own.packLength) || pos(own.packWidth) || pos(own.packHeight)) return own;
  return { ...own, ...(parsePackageSize(line.packageSize) ?? {}) };
}

/** Упаковка партии: своя копия; у старых партий без неё — актуальная упаковка товара. */
export const batchPack = (batch: Batch, line: Line | undefined): Pack => (hasPack(batch) ? packOf(batch) : linePack(line));

/** Коротко для показа: «60×40×30 см · 12 кг · 10 ед./уп.» */
export function packText(p: Pack, unit = 'ед.'): string {
  const fmt = (n: number) => String(round(n, 3)).replace('.', ',');
  const parts: string[] = [];
  if (pos(p.packLength) && pos(p.packWidth) && pos(p.packHeight)) parts.push(`${fmt(p.packLength)}×${fmt(p.packWidth)}×${fmt(p.packHeight)} см`);
  if (pos(p.packWeight)) parts.push(`${fmt(p.packWeight)} кг`);
  if (pos(p.unitsPerPack)) parts.push(`${fmt(p.unitsPerPack)} ${unit}/уп.`);
  return parts.join(' · ');
}
