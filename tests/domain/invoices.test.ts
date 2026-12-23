import { describe, expect, it } from 'vitest';
import { LOCAL_DELIVERY_TYPE, computeCosting, costCategory } from '../../src/domain/costing';
import { hasJournalDelivery } from '../../src/domain/delivery';
import { invoiceCosts, invoiceInfo } from '../../src/domain/invoices';
import { emptyDataset, type Cost, type Dataset } from '../../src/domain/model';

const cost = (id: string, costType: string, amount: number, over: Partial<Cost> = {}): Cost => ({
  id, entryDate: '2026-11-01', paymentDate: '2026-11-01', status: 'fact', targetType: 'shipment', targetId: 'sh1', costType, amount,
  currency: 'RUB', rateManual: false, ...over,
});

// Поставка со ставкой 100 ₽ за CBM: 3 CBM — плановая доставка 300 ₽.
const data = (costs: Cost[]): Dataset => ({
  ...emptyDataset(),
  orders: [{ id: 'o1', number: 1, date: '2026-10-01', costsComplete: false }],
  supplierOrders: [{ id: 'so1', orderId: 'o1', seq: 1, supplierId: 's1', currency: 'RUB' }],
  lines: [
    { id: 'l1', orderId: 'o1', supplierOrderId: 'so1', seq: 1, qty: 10, unitPrice: 300, purchased: true },
    { id: 'l2', orderId: 'o1', supplierOrderId: 'so1', seq: 2, qty: 10, unitPrice: 100, purchased: true },
  ],
  shipmentTypes: [{ id: 'stp_sea', name: 'Море', basis: 'cbm' }],
  shipments: [{ id: 'sh1', number: 'П-2026-001', mode: 'sea_container', typeId: 'stp_sea', vatRate: 22, deliveryRate: 100, deliveryCurrency: 'RUB' }],
  declarations: [{ id: 'd1', shipmentId: 'sh1' }],
  batches: [
    { id: 'b1', shipmentId: 'sh1', lineId: 'l1', qty: 10, cbm: 1, weight: 500, declarationId: 'd1' },
    { id: 'b2', shipmentId: 'sh1', lineId: 'l2', qty: 10, cbm: 2, weight: 500, declarationId: 'd1' },
  ],
  costs,
});
const breakdown = (ds: Dataset, id: string) => computeCosting(ds, '2026-11-27').lines.find((l) => l.lineId === id)!.breakdown;

describe('счёт с несколькими статьями', () => {
  const invoice = { invoiceId: 'inv1' };
  const costs = [
    cost('a1', 'СВХ', 1000, invoice), cost('x', 'Прочее', 7),
    cost('a2', 'Растаможка/сборы', 4000, { ...invoice, targetType: 'declaration', targetId: 'd1' }),
    cost('a3', LOCAL_DELIVERY_TYPE, 900, invoice),
  ];

  it('статьи счёта и место каждой в нём; одиночная затрата — не счёт', () => {
    expect(invoiceCosts(costs, costs[2]).map((c) => c.id)).toEqual(['a1', 'a2', 'a3']);
    expect(invoiceCosts(costs, costs[1]).map((c) => c.id)).toEqual(['x']);
    const info = invoiceInfo(costs);
    expect(info.get('a2')).toEqual({ index: 2, count: 3, total: 5900 });
    expect(info.has('x')).toBe(false);
    expect(invoiceInfo([costs[0]]).size).toBe(0);
  });

  it('каждая статья ложится в своё поле себестоимости по своему правилу', () => {
    const ds = data(costs.filter((c) => c.id !== 'x'));
    const [l1, l2] = [breakdown(ds, 'l1'), breakdown(ds, 'l2')];
    expect([l1.shipmentOther, l2.shipmentOther]).toEqual([500, 500]);   // по весу
    expect([l1.customsFees, l2.customsFees]).toEqual([3000, 1000]);     // по таможенной стоимости
    // по CBM: довоз 900 + плановая доставка 300
    expect(l1.delivery).toBeCloseTo(400, 10);
    expect(l2.delivery).toBeCloseTo(800, 10);
  });

  it('довоз от СВХ до склада не заменяет плановую доставку; «Доставка» — заменяет', () => {
    expect(costCategory(LOCAL_DELIVERY_TYPE)).toBe('delivery');
    expect(hasJournalDelivery(data([cost('a', LOCAL_DELIVERY_TYPE, 900)]), 'sh1')).toBe(false);
    const ds = data([cost('a', LOCAL_DELIVERY_TYPE, 900), cost('b', 'Доставка', 600)]);
    expect(hasJournalDelivery(ds, 'sh1')).toBe(true);
    expect(breakdown(ds, 'l1').delivery + breakdown(ds, 'l2').delivery).toBeCloseTo(1500, 10);
  });
});
