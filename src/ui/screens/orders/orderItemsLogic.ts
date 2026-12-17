// Связь строк поставщиков с товарами заказа на экране заказа: новая строка поставщика привязывается к товару заказа
// с тем же названием или заводит новый товар заказа; правка названия, тех. параметров и единицы товара заказа
// переходит во все его строки поставщиков. Сводка предложений по товару.

import { itemByName, itemFromLine, lineTitle, linesOfItem, linesToSync, nextItemSeq } from '../../../domain/orderItems';
import type { Dataset, Line, OrderItem } from '../../../domain/model';
import type { DataApi } from '../../DataContext';
import { supplierOrderCode } from './orderLogic';

type Data = Pick<DataApi, 'ds' | 'save'>;

/**
 * Привязка строк одной пачки (строка ввода, вставка из Excel): `link(line)` возвращает строку с `orderItemId`,
 * новый товар заказа записывается сразу. Товары, заведённые этой же пачкой, учитываются — одинаковые названия не задваиваются.
 */
export function lineLinker(data: Data) {
  const created: OrderItem[] = [];
  const pool = (): Pick<Dataset, 'orderItems'> => ({ orderItems: [...data.ds.orderItems, ...created] });
  return async (line: Line): Promise<Line> => {
    if (line.orderItemId && pool().orderItems.some((i) => i.id === line.orderItemId)) return line;
    const found = itemByName(pool(), line.orderId, lineTitle(line));
    if (found) return { ...line, orderItemId: found.id };
    const item = itemFromLine(line, nextItemSeq(pool(), line.orderId));
    await data.save('orderItems', item);
    created.push(item);
    return { ...line, orderItemId: item.id };
  };
}

/** Записать товар заказа и перенести его общие поля в строки поставщиков. */
export async function saveItemAndSync(data: Data, item: OrderItem): Promise<void> {
  await data.save('orderItems', item);
  for (const l of linesToSync(data.ds, item)) await data.save('lines', l);
}

/**
 * Строку поставщика правили в полной форме: общие поля (название, тех. параметры, единица) уходят в её товар заказа
 * и в другие строки этого товара. Строка без товара — привязывается. Возвращает строку для записи.
 */
export async function syncLineToItem(data: Data, line: Line): Promise<Line> {
  const item = data.ds.orderItems.find((i) => i.id === line.orderItemId);
  if (!item) return lineLinker(data)(line);
  const next: OrderItem = { ...item };
  const name = lineTitle(line);
  if (name) next.customerName = name;
  for (const k of ['techParams', 'unit'] as const) {
    const v = line[k]?.trim();
    if (v) next[k] = v; else delete next[k];
  }
  if (next.customerName !== item.customerName || next.techParams !== item.techParams || next.unit !== item.unit) {
    await data.save('orderItems', next);
    for (const l of linesToSync(data.ds, next)) if (l.id !== line.id) await data.save('lines', l);
  }
  return line;
}

/** Сводка по товару заказа: сколько предложений и чьи строки «В работе». */
export function itemOffersText(ds: Dataset, item: OrderItem): string {
  const lines = linesOfItem(ds, item.id);
  if (lines.length === 0) return 'нет предложений';
  const order = ds.orders.find((o) => o.id === item.orderId);
  const inWork = lines.filter((l) => l.purchased).map((l) => {
    const so = ds.supplierOrders.find((s) => s.id === l.supplierOrderId);
    const name = ds.suppliers.find((s) => s.id === so?.supplierId)?.name;
    return name || (order && so ? supplierOrderCode(order, so) : '?');
  });
  return `предложений: ${lines.length}${inWork.length ? ` · в работе: ${[...new Set(inWork)].join(', ')}` : ''}`;
}

/** Почему товар заказа нельзя удалить: он есть у поставщиков. */
export function itemDeleteBlock(ds: Dataset, item: OrderItem): string | null {
  const lines = linesOfItem(ds, item.id);
  if (lines.length === 0) return null;
  const order = ds.orders.find((o) => o.id === item.orderId);
  const codes = [...new Set(lines.map((l) => {
    const so = ds.supplierOrders.find((s) => s.id === l.supplierOrderId);
    return order && so ? supplierOrderCode(order, so) : '?';
  }))];
  return `Товар есть у поставщиков ${codes.join(', ')} — сначала уберите его там`;
}
