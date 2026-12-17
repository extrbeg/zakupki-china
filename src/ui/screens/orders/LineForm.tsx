// Полная форма позиции («Подробнее» у строки): все поля истории 11, единица измерения, свой расчётный коэффициент с подсказкой и «как у поставщика»,
// живой прогноз цены в РФ по действующему коэффициенту; ошибки у полей, введённое не теряется.
// «Название от заказчика» подсказывается из прошлых позиций (история 93): выбор подставляет в пустые поля HS-код, пошлину, упаковку,
// название у поставщика, вес и CBM на единицу × кол-во; вес и CBM, подставленные так, пересчитываются при смене кол-ва, пока их не правили.
// Как и в строке быстрого ввода, то же делает точно набранное название прошлого товара; ручная правка названия снимает пересчёт по прежнему товару.

import { useRef, useState } from 'react';
import { pastValues } from '../../directories/records';
import { plannedTypeIdOf } from '../../../domain/shipmentTypes';
import { suggestCoef } from '../../../domain/costing';
import { newId } from '../../../domain/ids';
import { lineFigures } from '../../../domain/lineFigures';
import { exactProductHint, productFill, type ProductHint } from '../../../domain/productHints';
import type { Line, Order, SupplierOrder } from '../../../domain/model';
import type { RatePick } from '../../../domain/rates';
import { validateLine } from '../../../domain/validation';
import { useData } from '../../DataContext';
import { CheckboxField, ConfirmDelete, ErrorBanner, Field, FormGrid, ListSelectField, NumberField, TextField, isBadNumber } from '../../components';
import { F } from '../../../domain/labels';
import { formatCoef, formatMoney, formatNumber, unitOf } from '../../format';
import { PACK_KEYS, linePack, packCbm, packOf, packTotals } from '../../../domain/packing';
import { compact, lineDeleteBlock, suggestionBasis, suggestionText, supplierOrderCode } from './orderLogic';
import { ProductNameInput, fillNote, useProductHints } from './ProductNameInput';
import { syncLineToItem } from './orderItemsLogic';

type NumKey = 'qty' | 'unitPrice' | 'dutyRate' | 'cbm' | 'weight' | 'places' | 'coef' | PackKey;
type PackKey = (typeof PACK_KEYS)[number];
const NUM_KEYS: NumKey[] = ['qty', 'unitPrice', 'dutyRate', 'cbm', 'weight', 'places', 'coef', ...PACK_KEYS];
type TotalKey = 'cbm' | 'weight' | 'places';
const TOTAL_KEYS: TotalKey[] = ['cbm', 'weight', 'places'];
type TextKey = 'customerName' | 'techParams' | 'docName' | 'supplierName' | 'unit' | 'hsCode' | 'packaging' | 'packageSize' | 'comment';

/** Числа — как отдаёт NumberField: пусто — undefined, не число — NaN. */
interface Draft { nums: Record<NumKey, number | undefined>; texts: Record<TextKey, string>; purchased: boolean }

const parseDraft = (d: Draft): { values: Partial<Record<NumKey, number | undefined>>; errors: Record<string, string> } => {
  const values: Partial<Record<NumKey, number | undefined>> = {};
  const errors: Record<string, string> = {};
  for (const k of NUM_KEYS) {
    const n = d.nums[k];
    if (isBadNumber(n)) errors[k] = 'Введите число';
    else values[k] = n;
  }
  return { values, errors };
};

export function LineForm({ order, so, line, nextSeq, rate, onClose }: {
  order: Order; so: SupplierOrder; line?: Line; nextSeq: number; rate: RatePick | null; onClose: () => void;
}) {
  const data = useData();
  const { ds, costing } = data;
  const [draft, setDraft] = useState<Draft>(() => ({
    nums: { ...Object.fromEntries(NUM_KEYS.map((k) => [k, line?.[k]])), ...linePack(line) } as Record<NumKey, number | undefined>,
    texts: {
      customerName: line?.customerName ?? '', techParams: line?.techParams ?? '', docName: line?.docName ?? '', supplierName: line?.supplierName ?? '', unit: unitOf(line),
      hsCode: line?.hsCode ?? '', packaging: line?.packaging ?? '', packageSize: line?.packageSize ?? '', comment: line?.comment ?? '',
    },
    purchased: line?.purchased ?? false,   // новая позиция — запрос цены, не в работе
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);

  const hints = useProductHints(line?.id);
  /** Подсказка, из которой подставлены вес и CBM, и какие из них ещё не правили руками — их пересчитывает смена кол-ва. */
  const auto = useRef<{ hint: ProductHint; keys: Set<'weight' | 'cbm'> } | null>(null);

  /** Итоги CBM, вес, места, вписанные руками: главнее расчёта по упаковке; стёрли — снова по упаковке. */
  const [ownTotals, setOwnTotals] = useState<Record<TotalKey, boolean>>(() => {
    const calc = packTotals(linePack(line), line?.qty);
    return Object.fromEntries(TOTAL_KEYS.map((k) => [k, line?.[k] !== undefined && calc[k] !== line?.[k]])) as Record<TotalKey, boolean>;
  });
  const setNum = (key: NumKey, v: number | undefined) => setDraft((d) => {
    if (key === 'cbm' || key === 'weight' || key === 'places') setOwnTotals((o) => ({ ...o, [key]: v !== undefined }));
    const nums = { ...d.nums, [key]: v };
    if (key === 'weight' || key === 'cbm') auto.current?.keys.delete(key);
    if (key === 'qty' && auto.current) {
      const fill = productFill(auto.current.hint, typeof v === 'number' && !Number.isNaN(v) ? v : undefined);
      for (const k of auto.current.keys) nums[k] = fill[k];
    }
    return { ...d, nums };
  });
  const num = (key: NumKey, label: string, extra?: { hint?: string; value?: number }) => (
    <NumberField label={label} value={extra && 'value' in extra ? extra.value : draft.nums[key]} error={errors[key]} hint={extra?.hint} onChange={(v) => setNum(key, v)} />
  );
  // итоги по упаковке на всё количество позиции
  const okNum = (n: number | undefined) => (typeof n === 'number' && !Number.isNaN(n) ? n : undefined);
  const pack = packOf(Object.fromEntries(PACK_KEYS.map((k) => [k, okNum(draft.nums[k])])));
  const byPack = packTotals(pack, okNum(draft.nums.qty));
  const totalShown = (k: TotalKey) => (ownTotals[k] ? draft.nums[k] : byPack[k] ?? draft.nums[k]);
  const totalHint = (k: TotalKey) => (!ownTotals[k] && byPack[k] !== undefined ? 'посчитано по упаковке' : ownTotals[k] && byPack[k] !== undefined ? 'своё значение; сотрите — посчитается по упаковке' : undefined);

  /** Выбор товара из подсказки (или точно набранное название — `typed`): подставляет только пустые поля. */
  const pickHint = (hint: ProductHint, typed?: string) => setDraft((d) => {
    const qty = typeof d.nums.qty === 'number' && !Number.isNaN(d.nums.qty) ? d.nums.qty : undefined;
    const fill = productFill(hint, qty);
    const texts = { ...d.texts, customerName: typed ?? hint.name };
    for (const k of ['hsCode', 'packaging', 'packageSize', 'supplierName'] as const) {
      if (!texts[k].trim() && fill[k] !== undefined) texts[k] = fill[k] as string;
    }
    const nums = { ...d.nums };
    if (nums.dutyRate === undefined && fill.dutyRate !== undefined) nums.dutyRate = fill.dutyRate;
    const keys = new Set<'weight' | 'cbm'>();
    if (nums.weight === undefined && hint.weightPerUnit !== undefined) { keys.add('weight'); nums.weight = fill.weight; }
    if (nums.cbm === undefined && hint.cbmPerUnit !== undefined) { keys.add('cbm'); nums.cbm = fill.cbm; }
    auto.current = keys.size ? { hint, keys } : null;
    return { ...d, texts, nums };
  });
  const text = (key: TextKey, label: string, multiline = false) => (
    <TextField
      label={label} multiline={multiline} value={draft.texts[key]} onChange={(v) => setDraft((d) => ({ ...d, texts: { ...d.texts, [key]: v } }))}
      suggestions={pastValues(ds.lines.filter((l) => l.id !== line?.id), key)}
    />
  );

  const suggestion = suggestCoef(ds, costing, so.supplierId, plannedTypeIdOf(so));
  const basis = suggestionBasis(suggestion);

  // живой прогноз по введённым числам
  const live = parseDraft(draft).values;
  const preview = (() => {
    if (typeof live.qty !== 'number' || typeof live.unitPrice !== 'number') return null;
    const f = lineFigures({ qty: live.qty, unitPrice: live.unitPrice, coef: live.coef } as Line, rate, so);
    if (f.Y === null) return 'Нет курса на дату расчёта — прогноз не посчитан';
    const u = draft.texts.unit || unitOf(undefined);
    return `${F.priceRub}: ${formatMoney(f.Y)} ₽/${u}${f.AB === null ? '' : `; ${F.forecast.toLowerCase()}: ${formatMoney(f.AB)} ₽/${u}`}`;
  })();

  const save = async () => {
    const { values, errors: parseErrors } = parseDraft(draft);
    const found = { ...validateLine({ ...values } as Partial<Line>), ...parseErrors };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setSaveError(undefined);
    try {
      const { nums: _n, ...rest } = draft; void _n;
      const record = compact<Line>({
        ...line,
        id: line?.id ?? newId('ln'), orderId: order.id, supplierOrderId: so.id, seq: line?.seq ?? nextSeq,
        ...rest.texts, ...values, cbm: totalShown('cbm'), weight: totalShown('weight'), places: totalShown('places'), purchased: draft.purchased,
      } as Line);
      // общие поля товара (название, параметры, единица) — в товар заказа и другие его строки; новой строке — товар заказа
      await data.save('lines', await syncLineToItem(data, record));
      onClose();
    } catch (e) {
      setSaveError(e);
      setBusy(false);
    }
  };

  const enHint = data.store.kind === 'local' ? 'перевод появится в Google-таблице' : '';
  return (
    <form className="line-form" aria-label="Позиция" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
      <h4 style={{ margin: '0 0 8px' }}>{line ? `Позиция ${supplierOrderCode(order, so)}-${line.seq}` : 'Новая позиция'}</h4>
      {saveError !== undefined ? <ErrorBanner error={saveError} /> : null}
      <FormGrid>
        <Field label={F.customerName} hint={fillNote(exactProductHint(hints, draft.texts.customerName)) || 'Начните вводить — подскажем товар из прошлых позиций'}>
          {({ id, describedBy }) => (
            <ProductNameInput
              id={id} aria-describedby={describedBy} hints={hints} value={draft.texts.customerName}
              onChange={(v) => {
                auto.current = null;   // название правят руками — вес и CBM больше не пересчитываются по прежнему товару
                const exact = exactProductHint(hints, v);
                if (exact) pickHint(exact, v);
                else setDraft((d) => ({ ...d, texts: { ...d.texts, customerName: v } }));
              }}
              onPickHint={pickHint}
            />
          )}
        </Field>
        {text('techParams', F.techParams, true)}
        {text('docName', F.docName)}
        {text('supplierName', F.supplierName)}
        <TextField label="Name EN (авто)" value={line?.customerNameEn ?? ''} onChange={() => undefined} disabled placeholder={enHint} />
        <TextField label="Tech EN (авто)" value={line?.techParamsEn ?? ''} onChange={() => undefined} disabled placeholder={enHint} />
        {num('qty', F.qty)}
        <ListSelectField list="unit" label={F.unit} value={draft.texts.unit} onChange={(v) => setDraft((d) => ({ ...d, texts: { ...d.texts, unit: v ?? '' } }))} />
        {num('unitPrice', F.unitPrice, { hint: `в валюте поставщика (${so.currency}) за 1 ${draft.texts.unit || unitOf(undefined)}` })}
        <CheckboxField label={F.purchased} checked={draft.purchased} onChange={(c) => setDraft((d) => ({ ...d, purchased: c }))} />
        {text('hsCode', F.hsCode)}
        {num('dutyRate', F.dutyRate)}
        {text('packaging', F.packaging)}
        {text('packageSize', F.packageSize)}
        {num('packLength', F.packLength)}
        {num('packWidth', F.packWidth)}
        {num('packHeight', F.packHeight)}
        {num('packWeight', F.packWeight, { hint: 'брутто, одной упаковки' })}
        {num('unitsPerPack', `В упаковке, ${draft.texts.unit || unitOf(undefined)}`)}
        <Field label={F.packCbm} hint="Д × Ш × В / 1 000 000">
          {({ id }) => <span id={id} className="readonly-value" data-testid="pack-cbm">{formatNumber(packCbm(pack) ?? null, 4)}</span>}
        </Field>
        {num('cbm', F.cbmTotal, { value: totalShown('cbm'), hint: totalHint('cbm') })}
        {num('weight', F.weightTotal, { value: totalShown('weight'), hint: totalHint('weight') })}
        {num('places', F.places, { value: totalShown('places'), hint: totalHint('places') })}
        <div>
          {num('coef', F.coefPlan, {
            hint: so.coef === undefined ? 'свой у позиции; у поставщика не задан' : `свой у позиции; пусто — как у поставщика (${formatCoef(so.coef)})`,
          })}
          <div className="coef-hint muted">
            {draft.nums.coef !== undefined ? (
              <button type="button" className="btn btn--small" onClick={() => setDraft((d) => ({ ...d, nums: { ...d.nums, coef: undefined } }))}>
                как у поставщика
              </button>
            ) : null}
            {suggestion.value === null ? (
              suggestionText(suggestion)
            ) : (
              <button
                type="button" className="btn btn--small" title={`Медиана фактических коэффициентов себестоимости доставки закрытых позиций ${basis}`}
                onClick={() => setDraft((d) => ({ ...d, nums: { ...d.nums, coef: suggestion.value ?? undefined } }))}
              >
                {suggestionText(suggestion)}
              </button>
            )}
          </div>
        </div>
        {text('comment', F.comment, true)}
      </FormGrid>
      {!draft.purchased ? <p className="line-form__preview">Не в работе — позиция остаётся предложением поставщика: в себестоимость и поставки не попадает.</p> : null}
      {preview ? <p className="line-form__preview">{preview}</p> : null}
      <div className="ui-card__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}>Сохранить позицию</button>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
        {line ? (
          <>
            <span className="ui-card__spacer" />
            <ConfirmDelete
              label="Удалить позицию" blockReason={lineDeleteBlock(ds, line.id)}
              onDelete={async () => { await data.remove('lines', line.id); onClose(); }}
            />
          </>
        ) : null}
      </div>
    </form>
  );
}
