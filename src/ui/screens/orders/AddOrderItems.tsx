// «Добавить товары заказа» у поставщика: список товаров заказа с флажками и «Отметить все»; выбранные встают в таблицу
// поставщика с названием, параметрами, кол-вом и единицей из заказа (цену вписать). Товар, который уже есть у поставщика,
// помечен; добавить его ещё раз можно (второй вариант исполнения).

import { useState } from 'react';
import { newId } from '../../../domain/ids';
import { itemsOfOrder, lineFromItem } from '../../../domain/orderItems';
import type { Order, SupplierOrder } from '../../../domain/model';
import { useData } from '../../DataContext';
import { ErrorBanner } from '../../components';
import { formatQtyUnit, unitOf } from '../../format';

export function AddOrderItems({ order, so, nextSeq, onClose }: { order: Order; so: SupplierOrder; nextSeq: number; onClose: () => void }) {
  const data = useData();
  const { ds } = data;
  const items = itemsOfOrder(ds, order.id);
  const atSupplier = new Set(ds.lines.filter((l) => l.supplierOrderId === so.id).map((l) => l.orderItemId));
  // по умолчанию отмечены товары, которых у поставщика ещё нет
  const [picked, setPicked] = useState<Set<string>>(() => new Set(items.filter((i) => !atSupplier.has(i.id)).map((i) => i.id)));
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(undefined);
  const all = items.length > 0 && items.every((i) => picked.has(i.id));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const add = async () => {
    setBusy(true);
    setSaveError(undefined);
    try {
      let seq = nextSeq;
      for (const item of items.filter((i) => picked.has(i.id))) {
        await data.save('lines', lineFromItem(item, { id: newId('ln'), supplierOrderId: so.id, seq: seq++ }));
        // записанный товар снимается с выбора — повтор после сбоя не задвоит его
        setPicked((p) => { const n = new Set(p); n.delete(item.id); return n; });
      }
      onClose();
    } catch (e) {
      setSaveError(e);
      setBusy(false);
    }
  };

  return (
    <div className="line-form" role="group" aria-label="Добавить товары заказа">
      {saveError !== undefined ? <ErrorBanner error={saveError} /> : null}
      {items.length === 0 ? (
        <p className="muted">В заказе пока нет товаров — впишите их в раздел «Товары заказа» выше или прямо поставщику строкой ввода.</p>
      ) : (
        <>
          <label className="pick-all">
            <input type="checkbox" checked={all} onChange={() => setPicked(all ? new Set() : new Set(items.map((i) => i.id)))} /> Отметить все
          </label>
          <ul className="pick-items">
            {items.map((i) => (
              <li key={i.id}>
                <label>
                  <input type="checkbox" checked={picked.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Добавить: ${i.customerName ?? `товар ${i.seq}`}`} />
                  {' '}{i.seq}. {i.customerName || '—'}
                  {i.qty !== undefined ? <span className="muted"> · {formatQtyUnit(i.qty, unitOf(i))}</span> : null}
                  {atSupplier.has(i.id) ? <span className="badge">уже есть у поставщика</span> : null}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="ui-card__actions">
        <button type="button" className="btn btn--primary" disabled={busy || picked.size === 0} onClick={() => void add()}>{`Добавить выбранные (${picked.size})`}</button>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
      </div>
    </div>
  );
}
