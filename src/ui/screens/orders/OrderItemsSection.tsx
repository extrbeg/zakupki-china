// «Товары заказа»: что нужно закупить — до поставщиков. Строка быстрого ввода внизу (Enter сохраняет), «Изменить» — форма
// товара прямо под строкой (правка названия, параметров и единицы переходит в строки поставщиков), «Вставить из Excel» —
// пачкой (товар, кол-во, ед. изм., тех. параметры). У товара — сводка предложений поставщиков; товар у поставщиков не удаляется.

import { Fragment, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { F } from '../../../domain/labels';
import { newId } from '../../../domain/ids';
import { itemByName, itemsOfOrder, nextItemSeq } from '../../../domain/orderItems';
import type { Order, OrderItem } from '../../../domain/model';
import { useData } from '../../DataContext';
import { ConfirmDelete, ErrorBanner, FormGrid, ListSelectField, NumberField, SuggestInput, TextField, isBadNumber, parseUserNumber } from '../../components';
import { listValues, pastValues } from '../../directories/records';
import { filterByQuery } from '../../../domain/search';
import { formatQtyUnit, unitOf } from '../../format';
import { compact } from './orderLogic';
import { itemDeleteBlock, itemOffersText, saveItemAndSync } from './orderItemsLogic';

const COLS = 6;

/** Строки вставки: товар, кол-во, ед. изм., тех. параметры (через табуляцию). Первая строка-заголовок пропускается. */
export function parsePastedItems(text: string): { name: string; qty?: number; unit?: string; techParams?: string; error?: string }[] {
  const rows = text.split(/\r\n|\r|\n/).map((r) => r.split('\t').map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
  return rows.map((cells, i) => {
    const [name = '', qtyText = '', unit = '', techParams = ''] = cells;
    const qty = qtyText === '' ? undefined : parseUserNumber(qtyText);
    if (i === 0 && qtyText !== '' && (qty === null || qty === undefined) && /кол|qty|кол-во|количество/i.test(qtyText)) return { name, error: 'заголовок' };
    if (!name) return { name, error: 'нет названия товара' };
    if (qty === null || (qtyText !== '' && qty === undefined)) return { name, error: `кол-во — не число: «${qtyText}»` };
    return { name, qty: qty ?? undefined, unit: unit || undefined, techParams: techParams || undefined };
  });
}

function ItemForm({ item, onClose }: { item: OrderItem; onClose: () => void }) {
  const data = useData();
  const [draft, setDraft] = useState<OrderItem>(item);
  const [error, setError] = useState<string | undefined>(undefined);
  const [saveError, setSaveError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof OrderItem>(k: K, v: OrderItem[K]) => setDraft((d) => ({ ...d, [k]: v }));

  const save = async () => {
    if (!(draft.customerName ?? '').trim()) { setError('Введите название товара'); return; }
    if (isBadNumber(draft.qty)) return;
    setBusy(true);
    setSaveError(undefined);
    try {
      await saveItemAndSync(data, compact<OrderItem>({ ...draft, customerName: draft.customerName?.trim() }));
      onClose();
    } catch (e) {
      setSaveError(e);
      setBusy(false);
    }
  };

  return (
    <form className="line-form" aria-label="Товар заказа" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {saveError !== undefined ? <ErrorBanner error={saveError} /> : null}
      <FormGrid>
        <TextField
          label={F.customerName} required value={draft.customerName} error={error}
          onChange={(v) => { setError(undefined); set('customerName', v); }}
          suggestions={pastValues(data.ds.orderItems.filter((i) => i.id !== item.id), 'customerName')}
          hint="Правка названия, тех. параметров и единицы переходит к поставщикам"
        />
        <TextField label={F.techParams} multiline value={draft.techParams} onChange={(v) => set('techParams', v)} />
        <NumberField label={F.qty} value={draft.qty} error={isBadNumber(draft.qty) ? 'Введите число' : undefined} onChange={(v) => set('qty', v)} />
        <ListSelectField list="unit" label={F.unit} value={draft.unit ?? unitOf(undefined)} onChange={(v) => set('unit', v)} />
        <TextField label={F.comment} multiline value={draft.comment} onChange={(v) => set('comment', v)} />
      </FormGrid>
      <div className="ui-card__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}>Сохранить товар</button>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
      </div>
    </form>
  );
}

function QuickItemRow({ order, onPasteTable }: { order: Order; onPasteTable: (text: string) => void }) {
  const data = useData();
  const nameRef = useRef<HTMLInputElement>(null);
  const units = listValues(data.ds, 'unit');
  const [text, setText] = useState({ name: '', qty: '', techParams: '' });
  const [unit, setUnit] = useState(unitOf(undefined));
  const [errors, setErrors] = useState<{ name?: string; qty?: string }>({});
  const [saveError, setSaveError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);
  const names = useMemo(() => [...new Set([...pastValues(data.ds.orderItems, 'customerName'), ...pastValues(data.ds.lines, 'customerName')])], [data.ds.orderItems, data.ds.lines]);
  const hits = filterByQuery(names.filter((n) => n !== text.name), (n) => n, text.name).map((n) => ({ key: n, value: n }));

  const submit = async () => {
    if (busy) return;
    const name = text.name.trim();
    const qty = text.qty.trim() === '' ? undefined : parseUserNumber(text.qty);
    const found: typeof errors = {};
    if (!name) found.name = 'Введите товар';
    else if (itemByName(data.ds, order.id, name)) found.name = 'Такой товар в заказе уже есть';
    if (qty === null || (text.qty.trim() !== '' && qty === undefined)) found.qty = 'Введите число';
    else if (qty !== undefined && qty <= 0) found.qty = 'Кол-во должно быть больше нуля';
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setSaveError(undefined);
    try {
      await data.save('orderItems', compact<OrderItem>({
        id: newId('oit'), orderId: order.id, seq: nextItemSeq(data.ds, order.id), customerName: name,
        techParams: text.techParams.trim() || undefined, qty: qty ?? undefined, unit,
      }));
      setText({ name: '', qty: '', techParams: '' });
      nameRef.current?.focus();
    } catch (e) {
      setSaveError(e);
    } finally {
      setBusy(false);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') { e.preventDefault(); void submit(); } };

  return (
    <tr className="entry-row">
      <td className="muted">{nextItemSeq(data.ds, order.id)}</td>
      <td className="cell--name">
        <SuggestInput
          inputRef={nameRef} className="input input--cell" aria-label="Новый товар заказа" placeholder="Новый товар" value={text.name}
          aria-invalid={errors.name ? true : undefined} suggestions={hits}
          onChange={(v) => setText((t) => ({ ...t, name: v }))} onPick={(s) => setText((t) => ({ ...t, name: s.value }))}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData('text');
            if (/[\t\n]/.test(pasted.trim())) { e.preventDefault(); onPasteTable(pasted); }
          }}
        />
        {errors.name ? <div className="field__error">{errors.name}</div> : null}
        <input
          className="input input--cell" aria-label="Тех. параметры нового товара" placeholder="тех. параметры" value={text.techParams}
          onChange={(e) => { const v = e.target.value; setText((t) => ({ ...t, techParams: v })); }} onKeyDown={onKeyDown}
        />
        {saveError !== undefined ? <ErrorBanner error={saveError} /> : null}
      </td>
      <td>
        <div className="entry-qty">
          <input
            className="input input--cell input--number" inputMode="decimal" aria-label="Кол-во нового товара" placeholder="кол-во" value={text.qty}
            aria-invalid={errors.qty ? true : undefined}
            onChange={(e) => { const v = e.target.value; setText((t) => ({ ...t, qty: v })); }} onKeyDown={onKeyDown}
          />
          <select className="input input--cell entry-qty__unit" aria-label="Ед. изм. нового товара" value={unit} onChange={(e) => setUnit(e.target.value)}>
            {(units.includes(unit) ? units : [unit, ...units]).map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </div>
        {errors.qty ? <div className="field__error">{errors.qty}</div> : null}
      </td>
      <td colSpan={2} />
      <td className="cell--actions">
        <button type="button" className="btn btn--small btn--primary" disabled={busy} onClick={() => void submit()}>Добавить</button>
      </td>
    </tr>
  );
}

function ItemsPastePanel({ order, initialText, onClose }: { order: Order; initialText: string; onClose: () => void }) {
  const data = useData();
  const [text, setText] = useState(initialText);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(undefined);
  const rows = useMemo(() => parsePastedItems(text), [text]);
  const good = rows.filter((r) => !r.error);
  const bad = rows.filter((r) => r.error && r.error !== 'заголовок');

  const add = async () => {
    setBusy(true);
    setSaveError(undefined);
    try {
      let seq = nextItemSeq(data.ds, order.id);
      const seen = new Map(itemsOfOrder(data.ds, order.id).map((i) => [(i.customerName ?? '').trim().toLowerCase(), i]));
      for (const r of good) {
        const key = r.name.trim().toLowerCase();
        if (seen.has(key)) continue;   // такой товар уже есть — не дублируем
        const item = compact<OrderItem>({ id: newId('oit'), orderId: order.id, seq: seq++, customerName: r.name, qty: r.qty, unit: r.unit, techParams: r.techParams });
        await data.save('orderItems', item);
        seen.set(key, item);
      }
      onClose();
    } catch (e) {
      setSaveError(e);
      setBusy(false);
    }
  };

  return (
    <div className="line-form" aria-label="Вставка товаров заказа из Excel">
      {saveError !== undefined ? <ErrorBanner error={saveError} /> : null}
      <TextField
        label="Строки из Excel" multiline value={text} onChange={setText}
        hint="Колонки по порядку: товар, кол-во, ед. изм., тех. параметры. Товары, которые уже есть в заказе, не повторяются."
      />
      <p className="small">{`Готово к добавлению: ${good.length}`}{bad.length ? ` · с ошибками: ${bad.length} (${bad.map((b) => b.error).join('; ')})` : ''}</p>
      <div className="ui-card__actions">
        <button type="button" className="btn btn--primary" disabled={busy || good.length === 0} onClick={() => void add()}>{`Добавить товары (${good.length})`}</button>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
      </div>
    </div>
  );
}

export function OrderItemsSection({ order }: { order: Order }) {
  const data = useData();
  const { ds } = data;
  const items = itemsOfOrder(ds, order.id);
  const [editing, setEditing] = useState<string | null>(null);
  const [pasting, setPasting] = useState<string | null>(null);

  return (
    <section className="ui-card" aria-labelledby="order-items-title">
      <h2 className="ui-card__title" id="order-items-title">Товары заказа</h2>
      <div className="table-scroll">
        <table className="table lines-table" aria-label="Товары заказа">
          <thead>
            <tr>
              <th scope="col">№</th>
              <th scope="col">Товар</th>
              <th scope="col" className="num">{F.qty}</th>
              <th scope="col">Предложения поставщиков</th>
              <th scope="col">{F.comment}</th>
              <th scope="col" className="cell--actions"><span className="so-lines__sr">Действия</span></th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr><td colSpan={COLS} className="muted">Товаров пока нет — впишите, что нужно закупить, в строку ниже или вставьте список из Excel. Поставщикам их потом не нужно вводить заново.</td></tr>
            ) : items.map((item) => (
              <Fragment key={item.id}>
                <tr data-testid={`order-item-${item.id}`}>
                  <td>{item.seq}</td>
                  <td className="cell--name">
                    {item.customerName || '—'}
                    {item.techParams ? <small className="small-note">{item.techParams}</small> : null}
                  </td>
                  <td className="num">{item.qty === undefined ? '—' : formatQtyUnit(item.qty, unitOf(item))}</td>
                  <td data-testid={`order-item-offers-${item.id}`}>{itemOffersText(ds, item)}</td>
                  <td>{item.comment ?? ''}</td>
                  <td className="cell--actions">
                    <span className="ship-row-actions">
                      <button
                        type="button" className="btn btn--small" aria-expanded={editing === item.id} aria-label={`Изменить товар ${item.seq}`}
                        onClick={() => setEditing(editing === item.id ? null : item.id)}
                      >{editing === item.id ? 'Свернуть' : 'Изменить'}</button>{' '}
                      <ConfirmDelete
                        small ariaLabel={`Удалить товар ${item.seq}`} blockReason={itemDeleteBlock(ds, item)}
                        onDelete={async () => { await data.remove('orderItems', item.id); }}
                      />
                    </span>
                  </td>
                </tr>
                {editing === item.id ? (
                  <tr className="line-detail"><td colSpan={COLS}><ItemForm key={item.id} item={item} onClose={() => setEditing(null)} /></td></tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <QuickItemRow order={order} onPasteTable={(t) => setPasting(t)} />
          </tfoot>
        </table>
      </div>
      {pasting === null ? (
        <div className="so-lines__actions">
          <button type="button" className="btn btn--small" onClick={() => setPasting('')}>Вставить из Excel</button>
          <span className="small muted">Enter в строке ввода сохраняет товар. Поставщику товары добавляются кнопкой «Добавить товары заказа».</span>
        </div>
      ) : (
        <ItemsPastePanel key="paste" order={order} initialText={pasting} onClose={() => setPasting(null)} />
      )}
    </section>
  );
}
