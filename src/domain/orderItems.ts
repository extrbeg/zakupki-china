// Товары заказа: что нужно закупить. Строка поставщика («Позиция») ссылается на товар заказа (`orderItemId`);
// название от заказчика, тех. параметры и единица у них общие — правка товара заказа переходит в строки поставщиков,
// кол-во и цена у каждого поставщика свои. Строка без товара заказа привязывается к товару с тем же названием
// (без учёта регистра) или заводит новый. Чистые функции, без React и ввода-вывода.

import { newId } from './ids';
import type { Dataset, Line, OrderItem } from './model';
import { searchKey } from './search';

/** Название товара строки поставщика: от заказчика, иначе в документах, иначе у поставщика. */
export const lineTitle = (l: Pick<Line, 'customerName' | 'docName' | 'supplierName'>): string =>
  l.customerName?.trim() || l.docName?.trim() || l.supplierName?.trim() || '';

/** Товары заказа по порядку. */
export const itemsOfOrder = (ds: Pick<Dataset, 'orderItems'>, orderId: string): OrderItem[] =>
  (ds.orderItems ?? []).filter((i) => i.orderId === orderId).sort((a, b) => a.seq - b.seq);

export const nextItemSeq = (ds: Pick<Dataset, 'orderItems'>, orderId: string): number =>
  itemsOfOrder(ds, orderId).reduce((m, i) => Math.max(m, i.seq), 0) + 1;

/** Товар заказа с таким названием (без учёта регистра и пробелов); пустое название — нет. */
export function itemByName(ds: Pick<Dataset, 'orderItems'>, orderId: string, name: string | undefined): OrderItem | undefined {
  const key = searchKey(name ?? '');
  return key ? itemsOfOrder(ds, orderId).find((i) => searchKey(i.customerName ?? '') === key) : undefined;
}

/** Строки поставщиков по товару заказа. */
export const linesOfItem = (ds: Pick<Dataset, 'lines'>, itemId: string): Line[] => ds.lines.filter((l) => l.orderItemId === itemId);

/** Новый товар заказа по строке поставщика (название, параметры, кол-во, единица). */
export function itemFromLine(line: Line, seq: number): OrderItem {
  const item: OrderItem = { id: newId('oit'), orderId: line.orderId, seq };
  const name = lineTitle(line);
  if (name) item.customerName = name;
  if (line.techParams?.trim()) item.techParams = line.techParams.trim();
  if (typeof line.qty === 'number' && line.qty > 0) item.qty = line.qty;
  if (line.unit?.trim()) item.unit = line.unit.trim();
  return item;
}

/** Строка поставщика по товару заказа: общие поля — из товара, кол-во — из товара, если не задано своё. */
export function lineFromItem(item: OrderItem, base: Pick<Line, 'id' | 'supplierOrderId' | 'seq'>): Line {
  const line: Line = {
    ...base, orderId: item.orderId, orderItemId: item.id, qty: item.qty ?? 0, unitPrice: 0, purchased: false,
  };
  if (item.customerName) line.customerName = item.customerName;
  if (item.techParams) line.techParams = item.techParams;
  if (item.unit) line.unit = item.unit;
  return line;
}

/** Строки поставщиков, у которых общие поля разошлись с товаром заказа, — уже исправленными копиями. */
export function linesToSync(ds: Pick<Dataset, 'lines'>, item: OrderItem): Line[] {
  const out: Line[] = [];
  for (const l of linesOfItem(ds, item.id)) {
    const next: Line = { ...l };
    for (const k of ['customerName', 'techParams', 'unit'] as const) {
      if (item[k]) next[k] = item[k]; else delete next[k];
    }
    if (next.customerName !== l.customerName || next.techParams !== l.techParams || next.unit !== l.unit) out.push(next);
  }
  return out;
}

/**
 * Разовая привязка (старые заказы и строки без товара заказа): строки одного заказа с одинаковым названием — один товар,
 * кол-во товара — наибольшее из их кол-в. Строка без названия — свой товар. Уже привязанные строки не трогаются.
 */
export function planOrderItems(ds: Pick<Dataset, 'orderItems' | 'lines'>): { items: OrderItem[]; links: { lineId: string; orderItemId: string }[] } {
  const known = new Set((ds.orderItems ?? []).map((i) => i.id));
  const pending = ds.lines.filter((l) => !l.orderItemId || !known.has(l.orderItemId)).sort((a, b) => a.seq - b.seq);
  const items: OrderItem[] = [];
  const links: { lineId: string; orderItemId: string }[] = [];
  const all = (): Pick<Dataset, 'orderItems'> => ({ orderItems: [...(ds.orderItems ?? []), ...items] });
  for (const line of pending) {
    let item = itemByName(all(), line.orderId, lineTitle(line));
    if (!item) {
      item = itemFromLine(line, nextItemSeq(all(), line.orderId));
      items.push(item);
    } else if (items.includes(item) && typeof line.qty === 'number' && line.qty > (item.qty ?? 0)) {
      item.qty = line.qty;
    }
    links.push({ lineId: line.id, orderItemId: item.id });
  }
  return { items, links };
}

/** Набор данных с выполненной разовой привязкой (для хранилища в браузере). */
export function withOrderItems<T extends Pick<Dataset, 'orderItems' | 'lines'>>(ds: T): T {
  const { items, links } = planOrderItems(ds);
  if (links.length === 0) return ds;
  const byLine = new Map(links.map((l) => [l.lineId, l.orderItemId]));
  return {
    ...ds,
    orderItems: [...(ds.orderItems ?? []), ...items],
    lines: ds.lines.map((l) => (byLine.has(l.id) ? { ...l, orderItemId: byLine.get(l.id) } : l)),
  };
}
