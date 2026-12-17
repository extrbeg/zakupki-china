import { describe, expect, it } from 'vitest';
import { itemByName, linesToSync, planOrderItems, withOrderItems } from '../../src/domain/orderItems';
import type { Line, OrderItem } from '../../src/domain/model';

const line = (id: string, orderId: string, name: string | undefined, qty: number, over: Partial<Line> = {}): Line =>
  ({ id, orderId, supplierOrderId: `so_${id}`, seq: 1, customerName: name, qty, unitPrice: 1, purchased: false, ...over });

describe('товары заказа: разовая привязка', () => {
  it('одинаковые названия одного заказа (без учёта регистра) — один товар с наибольшим кол-вом; другой заказ — свой товар', () => {
    const lines = [
      line('a', 'o1', 'Кран DN50', 100, { techParams: 'PN16', unit: 'шт' }),
      line('b', 'o1', ' кран dn50 ', 120),
      line('c', 'o1', 'Фланец', 5),
      line('d', 'o2', 'Кран DN50', 7),
    ];
    const { items, links } = planOrderItems({ orderItems: [], lines });
    expect(items.map((i) => [i.orderId, i.seq, i.customerName, i.qty])).toEqual([
      ['o1', 1, 'Кран DN50', 120], ['o1', 2, 'Фланец', 5], ['o2', 1, 'Кран DN50', 7],
    ]);
    expect(items[0]).toMatchObject({ techParams: 'PN16', unit: 'шт' });
    const byLine = Object.fromEntries(links.map((l) => [l.lineId, l.orderItemId]));
    expect(byLine.a).toBe(byLine.b);
    expect(byLine.a).not.toBe(byLine.d);
  });

  it('без названия — свой товар на строку; уже привязанные и существующие товары не трогаются', () => {
    const existing: OrderItem = { id: 'oit_1', orderId: 'o1', seq: 1, customerName: 'Кран DN50', qty: 50 };
    const lines = [
      line('a', 'o1', 'Кран DN50', 100, { orderItemId: 'oit_1' }),
      line('b', 'o1', 'кран DN50', 300),
      line('c', 'o1', undefined, 1),
      line('d', 'o1', undefined, 2),
    ];
    const { items, links } = planOrderItems({ orderItems: [existing], lines });
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.seq)).toEqual([2, 3]);
    expect(links.find((l) => l.lineId === 'b')?.orderItemId).toBe('oit_1');
    expect(links.some((l) => l.lineId === 'a')).toBe(false);
    const linked = withOrderItems({ orderItems: [existing], lines });
    expect(linked.lines.every((l) => l.orderItemId)).toBe(true);
    expect(withOrderItems(linked)).toBe(linked);
  });

  it('правка товара заказа переходит в строки поставщиков: название, параметры, единица; кол-во — нет', () => {
    const item: OrderItem = { id: 'oit_1', orderId: 'o1', seq: 1, customerName: 'Кран DN65', unit: 'компл.' };
    const lines = [line('a', 'o1', 'Кран DN50', 100, { orderItemId: 'oit_1', techParams: 'PN16' }), line('b', 'o1', 'Кран DN65', 5, { orderItemId: 'oit_1', unit: 'компл.' })];
    const synced = linesToSync({ lines }, item);
    expect(synced).toHaveLength(1);
    expect(synced[0]).toMatchObject({ id: 'a', customerName: 'Кран DN65', unit: 'компл.', qty: 100 });
    expect(synced[0].techParams).toBeUndefined();
    expect(itemByName({ orderItems: [item] }, 'o1', 'кран dn65')).toBe(item);
    expect(itemByName({ orderItems: [item] }, 'o2', 'Кран DN65')).toBeUndefined();
  });
});
