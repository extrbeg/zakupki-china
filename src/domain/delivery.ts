// Расчёт доставки поставки по ставке: ставка за CBM или за 1 кг × объём (вес) каждой партии; сумма вручную — главнее ставки
// и делится между партиями по их доле объёма (веса). Доставка на единицу = доставка партии / кол-во партии.
// Пока в журнале у поставки нет затраты «Доставка», движок себестоимости берёт этот расчёт плановой доставкой (`plannedDeliveryCost`).

import { costCategory, isLocalDelivery } from './costing/costTypes';
import type { Batch, Cost, Currency, Dataset, ISODate, Shipment, ShipmentBasis } from './model';
import { deliveryBasis } from './shipmentTypes';

const pos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Валюта доставки по умолчанию. */
export const DEFAULT_DELIVERY_CURRENCY: Currency = 'USD';

/** CBM и вес партии: свои; нет — доля позиции пропорционально количеству (как в движке себестоимости). */
export function batchMeasures(ds: Pick<Dataset, 'lines'>, b: Batch): { cbm?: number; weight?: number } {
  const line = ds.lines.find((l) => l.id === b.lineId);
  const share = line && pos(line.qty) && pos(b.qty) ? b.qty / line.qty : 0;
  return {
    cbm: pos(b.cbm) ? b.cbm : line && pos(line.cbm) && share > 0 ? line.cbm * share : undefined,
    weight: pos(b.weight) ? b.weight : line && pos(line.weight) && share > 0 ? line.weight * share : undefined,
  };
}

export interface DeliveryRow { batchId: string; qty: number; measure?: number; amount: number | null; perUnit: number | null }
export interface DeliveryEstimate {
  /** manual — сумма вручную, rate — по ставке, none — ни ставки, ни суммы. */
  mode: 'manual' | 'rate' | 'none';
  basis: ShipmentBasis;
  currency: Currency;
  rate?: number;
  /** Объём (CBM) или вес (кг) всех партий поставки. */
  measureTotal: number;
  total: number | null;
  rows: DeliveryRow[];
  /** Партии без объёма (веса) — им доставка не досталась. */
  missing: string[];
}

/** Правило ставки: своё у поставки, иначе — по типу поставки. */
export const rateBasisOf = (ds: Pick<Dataset, 'shipmentTypes'>, sh: Shipment): ShipmentBasis => sh.deliveryRateBasis ?? deliveryBasis(ds, sh);

export function deliveryEstimate(ds: Pick<Dataset, 'lines' | 'batches' | 'shipmentTypes'>, sh: Shipment): DeliveryEstimate {
  const basis = rateBasisOf(ds, sh);
  const currency = sh.deliveryCurrency ?? DEFAULT_DELIVERY_CURRENCY;
  const batches = ds.batches.filter((b) => b.shipmentId === sh.id);
  const measured = batches.map((b) => ({ b, m: batchMeasures(ds, b)[basis === 'cbm' ? 'cbm' : 'weight'] }));
  const measureTotal = measured.reduce((s, x) => s + (pos(x.m) ? x.m : 0), 0);
  const missing = measured.filter((x) => !pos(x.m)).map((x) => x.b.id);
  const mode = pos(sh.deliveryCost) ? 'manual' : pos(sh.deliveryRate) ? 'rate' : 'none';
  const amountOf = (m: number | undefined): number | null => {
    if (!pos(m)) return mode === 'none' ? null : 0;
    if (mode === 'manual') return measureTotal > 0 ? (sh.deliveryCost! * m) / measureTotal : null;
    if (mode === 'rate') return sh.deliveryRate! * m;
    return null;
  };
  const rows = measured.map(({ b, m }) => {
    const amount = amountOf(m);
    return { batchId: b.id, qty: b.qty, measure: m, amount, perUnit: amount !== null && pos(b.qty) ? amount / b.qty : null };
  });
  const total = mode === 'manual' ? sh.deliveryCost! : mode === 'rate' ? sh.deliveryRate! * measureTotal : null;
  return { mode, basis, currency, rate: pos(sh.deliveryRate) ? sh.deliveryRate : undefined, measureTotal, total, rows, missing };
}

/** Есть ли у поставки в журнале затрата категории «Доставка» (план или факт); довоз от СВХ до склада не в счёт. */
export const hasJournalDelivery = (ds: Pick<Dataset, 'costs'>, shipmentId: string): boolean =>
  ds.costs.some((c) => c.targetType === 'shipment' && c.targetId === shipmentId && costCategory(c.costType) === 'delivery' && !isLocalDelivery(c.costType));

export const PLANNED_DELIVERY_PREFIX = 'est:';

/**
 * Плановая доставка поставки по её расчёту — для движка себестоимости, пока в журнале нет затраты «Доставка».
 * Не записывается в таблицу; id — `est:<поставка>`. Нет ставки и суммы — null.
 */
export function plannedDeliveryCost(ds: Pick<Dataset, 'lines' | 'batches' | 'shipmentTypes' | 'costs'>, sh: Shipment, today: ISODate): Cost | null {
  if (hasJournalDelivery(ds, sh.id)) return null;
  const e = deliveryEstimate(ds, sh);
  if (e.mode === 'none' || e.total === null || !(e.total > 0)) return null;
  return {
    id: `${PLANNED_DELIVERY_PREFIX}${sh.id}`, entryDate: today, status: 'plan', targetType: 'shipment', targetId: sh.id,
    costType: 'Доставка', currency: e.currency, amount: e.total, rateManual: false, comment: 'расчёт по ставке поставки',
  };
}
