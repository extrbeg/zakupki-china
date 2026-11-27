import { describe, expect, it } from 'vitest';
import { computeCosting } from '../../src/domain/costing';
import { deliveryEstimate, plannedDeliveryCost } from '../../src/domain/delivery';
import { emptyDataset, type Cost, type Dataset, type Shipment } from '../../src/domain/model';

// Две позиции по 100 шт; партия 1 — 2 CBM, 300 кг, партия 2 — 1 CBM, 700 кг. Всё в рублях — курс не нужен.
function data(sh: Partial<Shipment>, costs: Cost[] = []): Dataset {
  return {
    ...emptyDataset(),
    orders: [{ id: 'o1', number: 1, date: '2026-11-01', costsComplete: false }],
    supplierOrders: [{ id: 'so1', orderId: 'o1', seq: 1, supplierId: 's1', currency: 'RUB' }],
    lines: [
      { id: 'l1', orderId: 'o1', supplierOrderId: 'so1', seq: 1, qty: 100, unitPrice: 10, purchased: true },
      { id: 'l2', orderId: 'o1', supplierOrderId: 'so1', seq: 2, qty: 100, unitPrice: 10, purchased: true },
    ],
    shipmentTypes: [{ id: 'stp_sea', name: 'Море, контейнер', basis: 'cbm' }],
    shipments: [{ id: 'sh1', number: 'П-2026-001', mode: 'sea_container', typeId: 'stp_sea', vatRate: 22, deliveryCurrency: 'RUB', ...sh }],
    batches: [
      { id: 'b1', shipmentId: 'sh1', lineId: 'l1', qty: 100, cbm: 2, weight: 300 },
      { id: 'b2', shipmentId: 'sh1', lineId: 'l2', qty: 100, cbm: 1, weight: 700 },
    ],
    costs,
  };
}
const fact = (amount: number): Cost => ({ id: 'c1', entryDate: '2026-11-01', paymentDate: '2026-11-01', status: 'fact', targetType: 'shipment', targetId: 'sh1', costType: 'Доставка', amount, currency: 'RUB', rateManual: false });

describe('доставка поставки по ставке', () => {
  it('ставка за CBM: на партию — ставка × CBM партии, на единицу — / кол-во; итог — ставка × общий CBM', () => {
    const ds = data({ deliveryRate: 150 });
    const e = deliveryEstimate(ds, ds.shipments[0]);
    expect(e).toMatchObject({ mode: 'rate', basis: 'cbm', measureTotal: 3, total: 450 });
    expect(e.rows.map((r) => [r.amount, r.perUnit])).toEqual([[300, 3], [150, 1.5]]);
  });

  it('ставка за 1 кг: по весу партий, даже если тип поставки делит по объёму', () => {
    const ds = data({ deliveryRate: 2, deliveryRateBasis: 'weight' });
    const e = deliveryEstimate(ds, ds.shipments[0]);
    expect(e).toMatchObject({ basis: 'weight', measureTotal: 1000, total: 2000 });
    expect(e.rows.map((r) => r.amount)).toEqual([600, 1400]);
  });

  it('сумма вручную главнее ставки и делится по доле объёма', () => {
    const ds = data({ deliveryRate: 150, deliveryCost: 900 });
    const e = deliveryEstimate(ds, ds.shipments[0]);
    expect(e).toMatchObject({ mode: 'manual', total: 900 });
    expect(e.rows.map((r) => r.amount)).toEqual([600, 300]);
  });

  it('нет ставки и суммы — расчёта нет', () => {
    const ds = data({});
    expect(deliveryEstimate(ds, ds.shipments[0]).mode).toBe('none');
    expect(plannedDeliveryCost(ds, ds.shipments[0], '2026-11-27')).toBeNull();
  });
});

describe('себестоимость: плановая доставка до факта', () => {
  const deliveryOf = (ds: Dataset, lineId: string) => computeCosting(ds, '2026-11-27').lines.find((l) => l.lineId === lineId)!.breakdown.delivery;

  it('без затраты «Доставка» в журнале — себестоимость берёт расчёт по ставке, по правилу ставки', () => {
    const ds = data({ deliveryRate: 2, deliveryRateBasis: 'weight' });
    expect(deliveryOf(ds, 'l1')).toBeCloseTo(600, 6);
    expect(deliveryOf(ds, 'l2')).toBeCloseTo(1400, 6);
    expect(computeCosting(ds, '2026-11-27').costsRub.find((c) => c.costId === 'est:sh1')?.rub).toBeCloseTo(2000, 6);
  });

  it('затрата «Доставка» в журнале заменяет расчёт', () => {
    const ds = data({ deliveryRate: 2, deliveryRateBasis: 'weight' }, [fact(3000)]);
    expect(deliveryOf(ds, 'l1') + deliveryOf(ds, 'l2')).toBeCloseTo(3000, 6);
    expect(computeCosting(ds, '2026-11-27').costsRub.some((c) => c.costId.startsWith('est:'))).toBe(false);
  });
});
