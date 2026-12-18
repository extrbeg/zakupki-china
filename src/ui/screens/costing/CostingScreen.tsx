// Экран «Себестоимость» (маршрут /costing): таблица заказов с поиском (и по товару) — выбираю заказы, вижу себестоимость каждой
// позиции «В работу»; у нескольких заказов — сравнение одинаковых товаров. Расчёт печатается и сохраняется в PDF / JPEG.
// Выбор — только фильтр показа; общие затраты поставки движок делит по всем партиям (R18.1).

import { compareOrders, orderRef } from '../../../domain/numbering';
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, ErrorBanner, TextField } from '../../components';
import { COST_CATEGORIES, COST_CATEGORY_LABEL } from '../../../domain/costing';
import { useData } from '../../DataContext';
import { F, SHORT, TIP } from '../../../domain/labels';
import { AD_LABEL, AD_SHORT, AW_SHORT, adTip, awTip } from '../orders/coefLabels';
import { CURRENCY_SHORT, EMPTY, formatCoef, formatDate, formatMoney as money, formatPct, formatQty, formatQtyUnit, unitOf } from '../../format';
import type { Currency } from '../../../domain/model';
import { buildReportRows, buildRows, compareByProduct, lineTitle, pickerRows, selectionTotals, selectionWarnings, type CostingRow } from './costingLogic';
import { exportFileName, printCosting, saveAsJpeg, saveAsPdf } from './exportCosting';
import './costing.css';


/**
 * Таблица по ширине окна: шире окна — уменьшается целиком (CSS zoom, не мельче 60 %), чтобы расчёт помещался без прокрутки вбок.
 * На телефоне (≤ 700 px) строки — карточками (costing.css), масштаб не нужен.
 */
function FitToWidth({ children }: { children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const fit = () => {
      const o = outer.current;
      const i = inner.current;
      if (!o || !i) return;
      if (window.matchMedia?.('(max-width: 700px)').matches) { i.style.zoom = '1'; setZoom(1); return; }
      i.style.zoom = '1';
      const need = i.scrollWidth;
      const have = o.clientWidth;
      const next = need > have && have > 0 ? Math.max(0.6, Math.floor((have / need) * 1000) / 1000) : 1;
      i.style.zoom = String(next);
      setZoom(next);
    };
    fit();
    if (typeof ResizeObserver === 'undefined' || !outer.current) return undefined;
    const ro = new ResizeObserver(fit);
    ro.observe(outer.current);
    return () => ro.disconnect();
  });
  return <div ref={outer} className="table-scroll costing-fit"><div ref={inner} style={{ zoom }}>{children}</div></div>;
}

/** Меньше расчётного коэффициента — лучше прогноза (зелёный), больше — хуже (красный). Разница меньше 0,05 % — без цвета. */
function devClass(pct: number): string {
  if (Math.abs(pct) < 0.05) return 'costing-dev';
  return `costing-dev ${pct < 0 ? 'costing-dev--good' : 'costing-dev--bad'}`;
}

function LineDetail({ row, shipmentNumber }: { row: CostingRow; shipmentNumber: (id: string | null) => string }) {
  const c = row.cost;
  return (
    <div className="costing-detail__grid" data-testid={`line-detail-${row.line.id}`}>
      <section>
        <h3>Разбивка по категориям</h3>
        <table>
          <tbody>
            {COST_CATEGORIES.map((k) => (
              <tr key={k}><th scope="row">{COST_CATEGORY_LABEL[k]}</th><td className="costing-num">{money(c.breakdown[k])}</td></tr>
            ))}
            <tr><th scope="row">Итого</th><td className="costing-num">{money(c.total)}</td></tr>
            <tr><th scope="row">{F.costUnit} (средневзвешенная)</th><td className="costing-num">{money(c.AV)}</td></tr>
          </tbody>
        </table>
      </section>
      <section>
        <h3>Партии</h3>
        <table>
          <thead>
            <tr><th>Партия</th><th className="costing-num">Кол-во</th><th className="costing-num">Себестоимость, ₽</th><th className="costing-num">За единицу, ₽</th></tr>
          </thead>
          <tbody>
            {row.batches.map((b) => (
              <tr key={b.batchId}>
                <td>{b.virtual ? 'Неотгруженный остаток' : `Поставка ${shipmentNumber(b.shipmentId)}`}</td>
                <td className="costing-num">{formatQty(b.qty)}</td>
                <td className="costing-num">{money(b.total)}</td>
                <td className="costing-num">{money(b.unitCost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {row.batches.length === 0 ? <p className="muted small">Партий нет.</p> : null}
      </section>
    </div>
  );
}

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
  const printRef = useRef<HTMLDivElement>(null);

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
    if (!printRef.current) return;
    setExporting(kind);
    setExportError(null);
    try {
      const name = exportFileName(selectedOrders.map(orderRef), today, kind);
      if (kind === 'pdf') await saveAsPdf(printRef.current, name);
      else await saveAsJpeg(printRef.current, name);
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
        <div className="costing-print" ref={printRef} data-testid="costing-print">
          <p className="costing-print__head">
            <strong>Себестоимость</strong> · заказы: {selectedOrders.map(orderRef).join(', ')} · дата расчёта {formatDate(today)}
          </p>
          <dl className="costing-totals" data-testid="totals">
            <div><dt>Позиций в работе</dt><dd>{totals.lines}</dd></div>
            <div><dt>Себестоимость выбора, ₽</dt><dd>{money(totals.total)}</dd></div>
            <div><dt title={AD_LABEL}>Прогноз по расчётному коэффициенту себестоимости доставки, ₽</dt><dd>{money(totals.forecastRub)}</dd></div>
            {COST_CATEGORIES.filter((k) => totals.breakdown[k] !== 0).map((k) => (
              <div key={k}><dt>{COST_CATEGORY_LABEL[k]}, ₽</dt><dd>{money(totals.breakdown[k])}</dd></div>
            ))}
          </dl>

          {warnings.length > 0 ? (
            <ul className="costing-warnings" aria-label="Предупреждения">
              {warnings.map((w, i) => (
                <li key={i}>
                  {w.warning.message}
                  {w.links.map((l) => <Link key={l.to + l.label} to={l.to}>{l.label}</Link>)}
                </li>
              ))}
            </ul>
          ) : null}

          {rows.length === 0 ? (
            <p className="muted">В выбранных заказах нет позиций «В работу» — отметьте их в карточке заказа, вкладка «Сравнение цен».</p>
          ) : (
            <FitToWidth>
              <table className="table costing-table costing-table--main">
                <thead>
                  <tr>
                    <th scope="col" aria-label="Раскрыть" />
                    <th scope="col">Заказ</th><th scope="col">Поставщик</th><th scope="col">Позиция</th>
                    <th scope="col" className="costing-num">{F.qty}</th><th scope="col" className="costing-num" title={F.unitPrice}>{SHORT.unitPrice}</th>
                    <th scope="col" className="costing-num" title={`${F.priceRub}: ${TIP.priceRub.toLowerCase()}`}>{SHORT.priceRub}</th><th scope="col" className="costing-num" title={`${F.forecast}: ${TIP.forecast.toLowerCase()}`}>{SHORT.forecast}</th><th scope="col" className="costing-num costing-coef" title={adTip('прогноз цены в РФ = цена в ₽ за единицу × этот коэффициент')}>{AD_SHORT}</th>
                    <th scope="col" className="costing-num">Себестоимость, ₽</th><th scope="col" className="costing-num" title={`${F.costUnit}: ${TIP.costUnit.toLowerCase()}`}>{SHORT.costUnit}</th>
                    <th scope="col" className="costing-num costing-coef" title={awTip(TIP.coefFact.toLowerCase())}>{AW_SHORT}</th><th scope="col" className="costing-num" title={TIP.deviation}>{F.deviation}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const c = r.cost;
                    const isOpen = open.has(r.line.id);
                    const title = lineTitle(r.line);
                    return (
                      <Fragment key={r.line.id}>
                        <tr>
                          <td>
                            <button type="button" className="btn btn--small costing-toggle" aria-expanded={isOpen}
                              aria-label={`${isOpen ? 'Свернуть' : 'Раскрыть'}: ${title}`} onClick={() => setOpen(toggle(open, r.line.id))}>
                              {isOpen ? '−' : '+'}
                            </button>
                          </td>
                          <td data-label="Заказ">{orderRef(r.order)}</td>
                          <td data-label={F.supplier}>{r.supplier?.name ?? EMPTY}</td>
                          <td data-label="Позиция" className="costing-cell--name">{title}</td>
                          <td data-label={F.qty} className="costing-num">{formatQtyUnit(r.line.qty, unitOf(r.line))}</td>
                          <td data-label={SHORT.unitPrice} className="costing-num">{money(r.line.unitPrice)} {r.so?.currency ?? ''}</td>
                          <td data-label={SHORT.priceRub} className="costing-num">{money(c.Y)}</td>
                          <td data-label={SHORT.forecast} className="costing-num">{money(c.AB)}</td>
                          <td data-label={AD_SHORT} className="costing-num">{money(c.AD)}</td>
                          <td data-label="Себестоимость, ₽" className="costing-num">{money(c.total)}</td>
                          <td data-label={SHORT.costUnit} className="costing-num">{money(c.AV)}</td>
                          <td data-label={AW_SHORT} className={`costing-num${c.provisional ? ' costing-provisional' : ''}`}>
                            {money(c.AW)}
                            {c.provisional && c.AW !== null ? <span className="costing-note">предварительно</span> : null}
                          </td>
                          <td data-label={F.deviation} className="costing-num">
                            {r.deviationPct === null ? EMPTY : <span data-testid="deviation" className={devClass(r.deviationPct)}>{formatPct(r.deviationPct)}</span>}
                          </td>
                        </tr>
                        {isOpen ? (
                          <tr className="costing-detail"><td colSpan={13}><LineDetail row={r} shipmentNumber={shipmentNumber} /></td></tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </FitToWidth>
          )}

          {comparison.length > 0 ? (
            <section className="costing-compare" aria-labelledby="costing-compare-title">
              <h2 id="costing-compare-title" className="costing-compare__title">Сравнение заказов — одинаковые товары</h2>
              <div className="table-scroll">
                <table className="table costing-table costing-compare__table" aria-label="Сравнение заказов">
                  <thead>
                    <tr>
                      <th scope="col">Товар</th>
                      {selectedOrders.map((o) => <th key={o.id} scope="col">{orderRef(o)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.map((p) => (
                      <tr key={p.key}>
                        <th scope="row">{p.title}</th>
                        {selectedOrders.map((o) => {
                          const c = p.cells[o.id];
                          if (!c) return <td key={o.id} className="muted">{EMPTY}</td>;
                          return (
                            <td key={o.id} className={p.bestOrderId === o.id ? 'costing-compare__best' : undefined} data-testid={`cmp-${p.key}-${o.id}`}>
                              <div><span className="costing-note">{SHORT.costUnit}</span>{money(c.costUnit)}</div>
                              <div><span className="costing-note">{AW_SHORT}</span>{formatCoef(c.coefFact)}{c.provisional ? ' (предв.)' : ''}</div>
                              <div><span className="costing-note">{AD_SHORT}</span>{formatCoef(c.coefPlan)}</div>
                              <div><span className="costing-note">{SHORT.unitPrice}</span>{c.price} · {formatQtyUnit(c.qty, c.unit)}</div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted small">Зелёным — самая низкая себестоимость за единицу. В сравнение попадают товары, которые есть хотя бы в двух выбранных заказах (по названию).</p>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
