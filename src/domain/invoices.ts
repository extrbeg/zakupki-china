// Счёт с несколькими статьями: каждая статья — своя затрата `Cost`, статьи одного счёта связаны общим `invoiceId`.
// Счёт с одной статьёй `invoiceId` не имеет. Движок себестоимости о счетах не знает — считает каждую статью как обычную затрату.

import type { Cost } from './model';

/** Все статьи счёта этой затраты в порядке листа; затрата без `invoiceId` — только она сама. */
export const invoiceCosts = (costs: Cost[], c: Cost): Cost[] => (c.invoiceId ? costs.filter((x) => x.invoiceId === c.invoiceId) : [c]);

export interface InvoiceInfo { index: number; count: number; /** Сумма счёта в его валюте. */ total: number }

/** Место статьи в счёте — по id затраты; затраты, у которых статья одна, не входят. */
export function invoiceInfo(costs: Cost[]): Map<string, InvoiceInfo> {
  const groups = new Map<string, Cost[]>();
  for (const c of costs) if (c.invoiceId) groups.set(c.invoiceId, [...(groups.get(c.invoiceId) ?? []), c]);
  const out = new Map<string, InvoiceInfo>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const total = list.reduce((s, c) => s + (typeof c.amount === 'number' && Number.isFinite(c.amount) ? c.amount : 0), 0);
    list.forEach((c, i) => out.set(c.id, { index: i + 1, count: list.length, total }));
  }
  return out;
}
