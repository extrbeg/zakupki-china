// Расчёт себестоимости выбранных заказов — один и тот же блок в двух видах: на экране (по ширине окна, на телефоне карточками,
// строки раскрываются кнопкой) и для файла (`file`): всегда широкая таблица, как на компьютере, все строки раскрыты.

import { Fragment, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Link } from 'react-router-dom';
import { COST_CATEGORIES, COST_CATEGORY_LABEL } from '../../../domain/costing';
import type { Order } from '../../../domain/model';
import { F, SHORT, TIP } from '../../../domain/labels';
import { orderRef } from '../../../domain/numbering';
import { AD_LABEL, AD_SHORT, AW_SHORT, adTip, awTip } from '../orders/coefLabels';
import { EMPTY, formatCoef, formatDate, formatMoney as money, formatPct, formatQty, formatQtyUnit, unitOf } from '../../format';
import { lineTitle, type compareByProduct, type CostingRow, type selectionTotals, type selectionWarnings } from './costingLogic';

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

/** Обёртка таблицы в файле: ширину задаёт сам лист (costing.css), подгонка под окно не нужна. */
function PlainTable({ children }: { children: ReactNode }) {
  return <div className="table-scroll">{children}</div>;
}

export interface CostingReportProps {
  rows: CostingRow[];
  totals: ReturnType<typeof selectionTotals>;
  warnings: ReturnType<typeof selectionWarnings>;
  comparison: ReturnType<typeof compareByProduct>;
  selectedOrders: Order[];
  today: string;
  shipmentNumber: (id: string | null) => string;
  /** Раскрытые строки на экране; в файле раскрыты все. */
  open?: ReadonlySet<string>;
  onToggle?: (lineId: string) => void;
  /** Вид для PDF и JPEG. */
  file?: boolean;
  rootRef?: Ref<HTMLDivElement>;
}

const NONE: ReadonlySet<string> = new Set();

export function CostingReport({
  rows, totals, warnings, comparison, selectedOrders, today, shipmentNumber, open = NONE, onToggle, file = false, rootRef,
}: CostingReportProps) {
  const Wrap = file ? PlainTable : FitToWidth;
  return (
    <div className={file ? 'costing-file' : 'costing-print'} ref={rootRef} data-testid={file ? 'costing-file' : 'costing-print'}>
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
        <Wrap>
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
                const isOpen = file || open.has(r.line.id);
                const title = lineTitle(r.line);
                return (
                  <Fragment key={r.line.id}>
                    <tr data-break="">
                      <td>
                        <button type="button" className="btn btn--small costing-toggle" aria-expanded={isOpen}
                          aria-label={`${isOpen ? 'Свернуть' : 'Раскрыть'}: ${title}`} onClick={() => onToggle?.(r.line.id)}>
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
        </Wrap>
      )}

      {comparison.length > 0 ? (
        <section className="costing-compare" data-break="" aria-labelledby="costing-compare-title">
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
  );
}
