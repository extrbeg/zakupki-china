// Экран «Себестоимость» (маршрут /costing): таблица заказов с поиском (и по товару) — выбираю заказы, вижу себестоимость каждой
// позиции «В работу»; у нескольких заказов — сравнение одинаковых товаров. Расчёт печатается и сохраняется в PDF / JPEG;
// файл всегда в развёрнутом виде, как на компьютере (CostingReport `file`).
// Выбор — только фильтр показа; общие затраты поставки движок делит по всем партиям (R18.1).

import { compareOrders, orderRef } from '../../../domain/numbering';
import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { EmptyState, ErrorBanner, TextField } from '../../components';
import { useData } from '../../DataContext';
import { F } from '../../../domain/labels';
import { CURRENCY_SHORT, EMPTY, formatDate, formatMoney as money } from '../../format';
import type { Currency } from '../../../domain/model';
import { buildReportRows, buildRows, compareByProduct, pickerRows, selectionTotals, selectionWarnings } from './costingLogic';
import { CostingReport } from './CostingReport';
import { exportFileName, printCosting, saveAsJpeg, saveAsPdf } from './exportCosting';
import './costing.css';

export default function CostingScreen() {
  const { ds, costing, store, today, status } = useData();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [writing, setWriting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<unknown>(null);

  const [exporting, setExporting] = useState<'pdf' | 'jpg' | null>(null);
  const [exportError, setExportError] = useState<unknown>(null);
  const fileRef = useRef<HTMLDivElement>(null);

  const found = useMemo(() => pickerRows(ds, query), [ds, query]);
  const orders = found.map((r) => r.order);
  const allFound = found.length > 0 && found.every((r) => selected.has(r.order.id));

  const rows = useMemo(() => buildRows(ds, costing, selected), [ds, costing, selected]);
  const totals = useMemo(() => selectionTotals(costing, rows, selected), [costing, rows, selected]);
  const warnings = useMemo(() => selectionWarnings(ds, costing, selected), [ds, costing, selected]);
  const shipmentNumber = (id: string | null) => ds.shipments.find((s) => s.id === id)?.number ?? EMPTY;
  const selectedOrders = useMemo(() => ds.orders.filter((o) => selected.has(o.id)).sort(compareOrders), [ds.orders, selected]);
  const comparison = useMemo(
    () => (selectedOrders.length >= 2 ? compareByProduct(rows, (n, cur) => `${money(n)} ${CURRENCY_SHORT[cur as Currency] ?? cur}`) : []),
    [rows, selectedOrders.length],
  );

  // Ошибку загрузки показывает оболочка (Layout) — здесь второго баннера нет.
  if (status === 'loading') return <div className="screen"><p className="muted">Загрузка…</p></div>;

  const toggle = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };

  const exportAs = async (kind: 'pdf' | 'jpg') => {
    // Лист для файла рисуется за краем окна только на время сохранения — поэтому вид не зависит от устройства.
    flushSync(() => {
      setExporting(kind);
      setExportError(null);
    });
    const sheet = fileRef.current;
    try {
      if (!sheet) throw new Error('Не удалось подготовить расчёт к сохранению');
      const name = exportFileName(selectedOrders.map(orderRef), today, kind);
      if (kind === 'pdf') await saveAsPdf(sheet, name);
      else await saveAsJpeg(sheet, name);
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(null);
    }
  };

  const write = async () => {
    setWriting(true);
    setMessage(null);
    setWriteError(null);
    try {
      await store.writeReport('Себестоимость', buildReportRows(ds, rows, selected, today));
      setMessage(store.kind === 'local'
        ? 'Записано в локальное хранилище (демо). В Google-таблицу ничего не отправлено — лист «Себестоимость» появится после входа с таблицей.'
        : 'Записано в лист «Себестоимость» таблицы.');
    } catch (e) {
      setWriteError(e);
    } finally {
      setWriting(false);
    }
  };

  const report = { rows, totals, warnings, comparison, selectedOrders, today, shipmentNumber };

  return (
    <div className="screen">
      <h1 className="screen__title">Себестоимость</h1>

      <section className="costing-picker" aria-label="Выбор заказов">
        <div className="costing-picker__head">
          <TextField label="Поиск заказа" type="search" value={query} onChange={setQuery} placeholder="Номер, название, заказчик, поставщик или товар" />
          <button type="button" className="btn btn--small" onClick={() => setSelected(new Set([...selected, ...orders.map((o) => o.id)]))} disabled={orders.length === 0}>Выбрать найденные</button>
          <button type="button" className="btn btn--small" onClick={() => setSelected(new Set())} disabled={selected.size === 0}>Сбросить выбор</button>
        </div>
        {found.length === 0 ? <p className="muted small costing-picker__count">Заказов не найдено.</p> : (
          <div className="costing-picker__scroll">
            <table className="table costing-orders" aria-label="Заказы">
              <thead>
                <tr>
                  <th scope="col" className="costing-orders__pick">
                    <input
                      type="checkbox" checked={allFound} aria-label="Выбрать все найденные заказы"
                      onChange={() => setSelected(allFound
                        ? new Set([...selected].filter((id) => !orders.some((o) => o.id === id)))
                        : new Set([...selected, ...orders.map((o) => o.id)]))}
                    />
                  </th>
                  <th scope="col">{F.orderCode}</th><th scope="col">{F.name}</th><th scope="col">{F.supplier}</th>
                  <th scope="col">{F.payer}</th><th scope="col">{F.customer}</th><th scope="col">{F.orderDate}</th><th scope="col" title="Дата декларации на товары (ГТД) — из раздела «Декларации» поставки">Дата ДТ</th>
                </tr>
              </thead>
              <tbody>
                {found.map(({ order: o, suppliers, customsDate, matched }) => (
                  <tr key={o.id} className={selected.has(o.id) ? 'is-picked' : undefined} onClick={() => setSelected(toggle(selected, o.id))}>
                    <td className="costing-orders__pick">
                      <input type="checkbox" checked={selected.has(o.id)} aria-label={`Выбрать заказ ${orderRef(o)}`} onClick={(e) => e.stopPropagation()} onChange={() => setSelected(toggle(selected, o.id))} />
                    </td>
                    <td>{orderRef(o)}</td>
                    <td>
                      {o.title ?? ''}
                      {matched.length ? <small className="costing-note" data-testid="matched">товар: {matched.join(', ')}</small> : null}
                    </td>
                    <td>{suppliers || EMPTY}</td>
                    <td>{o.payer ?? ''}</td>
                    <td>{o.customer ?? ''}</td>
                    <td>{formatDate(o.date)}</td>
                    <td>{formatDate(customsDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small costing-picker__count">Найдено: {found.length} · выбрано заказов: {selected.size}</p>
      </section>

      <div className="costing-actions">
        <button type="button" className="btn btn--primary" onClick={() => void write()} disabled={writing || rows.length === 0}>Записать в таблицу</button>
        <span className="costing-actions__group" role="group" aria-label="Печать и сохранение">
          <button type="button" className="btn" onClick={printCosting} disabled={rows.length === 0}>Печать</button>
          <button type="button" className="btn" onClick={() => void exportAs('pdf')} disabled={rows.length === 0 || exporting !== null}>{exporting === 'pdf' ? 'Сохраняю…' : 'Сохранить PDF'}</button>
          <button type="button" className="btn" onClick={() => void exportAs('jpg')} disabled={rows.length === 0 || exporting !== null}>{exporting === 'jpg' ? 'Сохраняю…' : 'Сохранить JPEG'}</button>
        </span>
        <span className="muted small">Дата расчёта: {today}</span>
      </div>
      {message ? <p className="costing-status" role="status">{message}</p> : null}
      {writeError ? <ErrorBanner error={writeError} /> : null}
      {exportError ? <ErrorBanner error={exportError} /> : null}

      {selected.size === 0 ? (
        <EmptyState title="Выберите заказы" text="Отметьте номера заказов выше — здесь появится себестоимость каждой позиции «В работу»." />
      ) : (
        <CostingReport {...report} open={open} onToggle={(id) => setOpen(toggle(open, id))} />
      )}
      {exporting ? (
        <div className="costing-file-host" aria-hidden="true"><CostingReport {...report} file rootRef={fileRef} /></div>
      ) : null}
    </div>
  );
}
