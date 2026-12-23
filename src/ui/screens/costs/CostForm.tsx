// Карточка затраты = счёт: общие поля (план/факт, даты, получатель, счёт, валюта, курс) и одна или несколько статей
// (привязка, тип, сумма, номер, комментарий). Каждая статья — своя запись `Cost`; статьи одного счёта связаны `invoiceId`.
// Курс подставляется сам (см. costDraft.ts), правка руками — «курс вручную».

import { useMemo, useState } from 'react';
import { F } from '../../../domain/labels';
import { pastValues } from '../../directories/records';
import type { Cost, CostStatus, CostTargetType, Currency, Dataset, ISODate, PayeeType } from '../../../domain/model';
import { newId } from '../../../domain/ids';
import { invoiceCosts } from '../../../domain/invoices';
import { costCodeTaken } from '../../../domain/numbering';
import { CostSplit } from './CostSplit';
import { useData } from '../../DataContext';
import { AddableSelect, ConfirmDelete, DateField, DirectorySelectField, ErrorBanner, FormGrid, ListSelectField, NumberField, SelectField, TextField, isBadNumber, type DirectoryEntity, type SelectOption } from '../../components';
import { CURRENCY_OPTIONS, CURRENCY_SHORT, formatMoney, formatRate, ruDate } from '../../format';
import {
  autoRate, buildCost, draftAmounts, draftFromCost, effectiveRate, newDraft, NO_RATE_TEXT, rateIsAuto,
  type AutoRate, type CostDraft, type CostErrors,
} from './costDraft';
import { articleCodes, headDiffers, newArticle, sameCost, splitDraft, type Article, type InvoiceHead } from './invoiceDraft';
import {
  PAYEE_TYPE_LABEL, PAYEE_TYPES, TARGET_TYPE_LABEL, TARGET_TYPES, costTypeOptions, targetOptions, targetSupplierOrderId,
} from './costRefs';

/** Справочник получателя по типу «Кому платим» (кроме «текстом»). */
const PAYEE_ENTITY: Record<Exclude<PayeeType, 'text'>, DirectoryEntity> = { supplier: 'suppliers', agent: 'agents', carrier: 'carriers' };

const round2 = (n: number | undefined) => (n === undefined ? undefined : Math.round(n * 100) / 100);

export interface CostFormPreset { targetType?: CostTargetType; targetId?: string }

function defaultCurrency(ds: Dataset, type: CostTargetType, id: string | undefined): Currency | undefined {
  if (!id) return undefined;
  const soId = targetSupplierOrderId(ds, type, id);
  return soId ? ds.supplierOrders.find((s) => s.id === soId)?.currency : undefined;
}

/** Подпись под курсом: откуда он взят. */
function rateNote(d: CostDraft, auto: AutoRate, today: ISODate): { text: string; warn?: boolean } {
  if (d.currency === 'RUB') return { text: 'рубли — курс 1' };
  if (d.rateMode === 'manual') return { text: 'курс вручную' };
  if (d.rateMode === 'stored' && d.status === 'fact') {
    return { text: `курс зафиксирован при сохранении${d.rateDate ? `, курс от ${ruDate(d.rateDate)}` : ''}${d.storedManual ? ' (курс вручную)' : ''}` };
  }
  if (d.status === 'fact' && !auto.date) return { text: 'укажите дату оплаты — курс подставится сам' };
  if (!auto.pick) return { text: NO_RATE_TEXT, warn: true };
  const p = auto.pick;
  const own = p.exact ? (p.source === 'manual' ? `ручной курс на ${ruDate(p.date)}` : `курс ВТБ на ${ruDate(p.date)}`) : `курс от ${ruDate(p.date)}`;
  if (d.status === 'fact') return { text: own };
  if (auto.fromSupplierCalcRate) return { text: 'план: курс расчёта поставщика в заказе (введён вручную)' };
  const basis = auto.date === today ? `план: курс на сегодня ${ruDate(auto.date)}` : `план: курс даты расчёта ${ruDate(auto.date ?? today)}`;
  return { text: p.exact ? basis : `${basis}, ${own}` };
}

export function CostForm({ cost, preset, onClose }: { cost?: Cost; preset?: CostFormPreset; onClose: () => void }) {
  const { ds, today, save, remove } = useData();
  /** Статьи счёта, как они были при открытии; новая затрата — пусто. */
  const [initial] = useState<Cost[]>(() => (cost ? invoiceCosts(ds.costs, cost) : []));
  const isNew = initial.length === 0;
  const [start] = useState(() => {
    if (cost) return { head: splitDraft(draftFromCost(cost)).head, articles: initial.map((c) => splitDraft(draftFromCost(c)).article) };
    const draft = newDraft(today, preset);
    const cur = preset ? defaultCurrency(ds, draft.targetType, draft.targetId) : undefined;
    const { head: h, article } = splitDraft(cur ? { ...draft, currency: cur } : draft);
    return { head: h, articles: [article] };
  });
  const [head, setHead] = useState<InvoiceHead>(start.head);
  const [articles, setArticles] = useState<Article[]>(start.articles);
  const [invoiceId] = useState(() => cost?.invoiceId ?? newId('inv'));
  const [currencyTouched, setCurrencyTouched] = useState(!isNew);
  const [errors, setErrors] = useState<Record<string, CostErrors>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [partial, setPartial] = useState<string | null>(null);

  const many = articles.length > 1;
  const codes = useMemo(() => articleCodes(ds, head, articles, today), [ds, head, articles, today]);
  /** Статья вместе с общими полями счёта: её курс (у плана — по своей привязке) и суммы. */
  const items = useMemo(() => articles.map((article) => {
    const d: CostDraft = { ...head, ...article, invoiceId: many ? invoiceId : undefined };
    const auto = autoRate(ds, d, today);
    const rate = effectiveRate(d, auto);
    return { article, d, auto, rate, amounts: draftAmounts(d, rate) };
  }), [articles, head, many, invoiceId, ds, today]);
  const { d, auto, rate } = items[0];
  const note = rateNote(d, auto, today);
  const ratesDiffer = items.some((x) => x.rate !== rate);
  const total = (k: 'amount' | 'amountRub') => items.reduce((s, x) => s + (Number.isFinite(x.amounts[k]) ? x.amounts[k]! : 0), 0);
  const headErrors: CostErrors = Object.assign({}, ...Object.values(errors));

  /** Смена даты оплаты или валюты: зафиксированный курс факта перестаёт действовать, ручной — остаётся. */
  const patchRateBasis = (patch: Partial<InvoiceHead>) =>
    setHead((prev) => ({ ...prev, ...patch, rateMode: prev.rateMode === 'stored' ? 'auto' : prev.rateMode }));
  /** Смена статуса или привязки: режим курса не меняется (ручной и зафиксированный держатся). */
  const patch = (p: Partial<InvoiceHead>) => setHead((prev) => ({ ...prev, ...p }));
  const patchArticle = (id: string, p: Partial<Article>) => setArticles((prev) => prev.map((a) => (a.id === id ? { ...a, ...p } : a)));

  const setTarget = (a: Article, id: string | undefined) => {
    patchArticle(a.id, { targetId: id });
    const cur = !currencyTouched && !many ? defaultCurrency(ds, a.targetType, id) : undefined;
    if (cur && cur !== head.currency) patchRateBasis({ currency: cur });
  };

  const historyDate: ISODate | null = head.status === 'fact' ? head.paymentDate ?? null : auto.date;
  const canSaveToHistory = head.currency !== 'RUB' && head.rateMode === 'manual' && typeof head.rate === 'number' && head.rate > 0
    && historyDate !== null && !auto.pick?.exact;

  const saveToHistory = async () => {
    if (!canSaveToHistory || historyDate === null || head.currency === 'RUB') return;
    setBusy(true);
    setFailure(null);
    try {
      await save('rates', { id: newId('r'), date: historyDate, currency: head.currency, rate: head.rate!, source: 'manual', loadedAt: new Date().toISOString() });
      // теперь курс на эту дату есть в истории — он и подставляется
      patch({ rateMode: 'auto' });
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    const own = new Set(articles.map((a) => a.id));
    const others = ds.costs.filter((c) => !own.has(c.id));
    const numbered = articles.map((a) => ({ id: a.id, code: codes.get(a.id) }));
    const found: Record<string, CostErrors> = {};
    const records: Cost[] = [];
    for (const x of items) {
      const code = codes.get(x.article.id);
      const { cost: record, errors: e } = buildCost({ ...x.d, code }, x.auto);
      if (code && costCodeTaken([...others, ...numbered], { id: x.article.id, code })) e.code = `Номер ${code} уже есть`;
      found[x.article.id] = e;
      if (record) records.push(record);
    }
    setErrors(found);
    if (Object.values(found).some((e) => Object.keys(e).length > 0)) return;
    setBusy(true);
    setFailure(null);
    setPartial(null);
    // записи идут по одной; id статей постоянны, поэтому повтор после сбоя дописывает остальное, а не создаёт дубли
    const removed = initial.filter((c) => !own.has(c.id) && ds.costs.some((x) => x.id === c.id));
    let done = 0;
    try {
      for (const record of records) {
        const before = ds.costs.find((c) => c.id === record.id);
        if (!before || !sameCost(before, record)) await save('costs', record);
        done++;
      }
      for (const c of removed) await remove('costs', c.id);
      onClose();
    } catch (err) {
      setFailure(err);
      if (many || removed.length > 0) setPartial(`Счёт записан не полностью: статей записано ${done} из ${records.length}. Нажмите «Сохранить» ещё раз.`);
    } finally {
      setBusy(false);
    }
  };

  const drop = async () => {
    setBusy(true);
    try {
      for (const c of initial) if (ds.costs.some((x) => x.id === c.id)) await remove('costs', c.id);
      onClose();
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy(false);
    }
  };

  const typeOptions = useMemo(() => costTypeOptions(ds), [ds]);

  return (
    <form className="ui-card" aria-label={isNew ? 'Новая затрата' : 'Затрата'} onSubmit={(ev) => { ev.preventDefault(); void submit(); }}>
      <h2 className="ui-card__title">{isNew ? 'Новая затрата' : 'Затрата'}{many ? ` — статей в счёте: ${articles.length}` : ''}</h2>
      {failure ? <ErrorBanner error={failure} /> : null}
      {partial ? <p className="rate-note rate-note--warn" role="status">{partial}</p> : null}
      {headDiffers(initial) ? (
        <p className="rate-note rate-note--warn">Общие поля у статей этого счёта в таблице различаются. Показаны поля открытой статьи; при сохранении они запишутся во все статьи.</p>
      ) : null}
      <FormGrid>
        <SelectField
          label="Статус" value={head.status}
          options={[{ value: 'fact', label: 'Факт (оплачено)' }, { value: 'plan', label: 'План' }]}
          onChange={(v) => patch({ status: (v as CostStatus | undefined) ?? 'fact' })}
          hint={head.status === 'plan' ? 'План считается по курсу даты расчёта; курс фиксируется при переводе в факт' : undefined}
        />
        <DateField label="Дата заполнения" value={head.entryDate} onChange={(v) => patch({ entryDate: v })} error={headErrors.entryDate} required />
        <DateField
          label="Дата оплаты" value={head.paymentDate} onChange={(v) => patchRateBasis({ paymentDate: v })}
          error={headErrors.paymentDate} required={head.status === 'fact'}
        />
        <SelectField
          label="Кому платим" value={head.payeeType} placeholder="—"
          options={PAYEE_TYPES.map((t) => ({ value: t, label: PAYEE_TYPE_LABEL[t] }))}
          onChange={(v) => patch({ payeeType: v as PayeeType | undefined, payeeId: undefined })}
        />
        {head.payeeType === 'text' ? (
          <TextField label="Получатель (текстом)" value={head.payeeText} onChange={(v) => patch({ payeeText: v })} suggestions={pastValues(ds.costs, 'payeeText')} />
        ) : head.payeeType ? (
          <DirectorySelectField
            key={head.payeeType} entity={PAYEE_ENTITY[head.payeeType]} label="Получатель" value={head.payeeId} placeholder="— выберите —"
            onChange={(v) => patch({ payeeId: v })}
          />
        ) : null}
        <TextField label={F.executor} value={head.executor} onChange={(v) => patch({ executor: v })} suggestions={pastValues(ds.costs, 'executor')} />
        <TextField label={F.invoiceNumber} value={head.invoiceNumber} onChange={(v) => patch({ invoiceNumber: v })} suggestions={pastValues(ds.costs, 'invoiceNumber')} />
        <DateField label="Дата счёта" value={head.invoiceDate} onChange={(v) => patch({ invoiceDate: v })} />
        <SelectField
          label="Валюта" value={head.currency}
          options={CURRENCY_OPTIONS}
          onChange={(v) => { setCurrencyTouched(true); patchRateBasis({ currency: (v as Currency | undefined) ?? 'RUB' }); }}
        />
        <div>
          <NumberField
            label="Курс" value={head.currency === 'RUB' ? 1 : isBadNumber(head.rate) ? head.rate : rate} disabled={head.currency === 'RUB'}
            onChange={(v) => patch({ rate: v, rateMode: 'manual' })} error={headErrors.rate}
          />
          <p className={`rate-note${note.warn ? ' rate-note--warn' : ''}`}>{note.text}</p>
          {ratesDiffer ? <p className="rate-note">Показан курс первой статьи: у плана курс каждой статьи — на дату расчёта её заказа</p> : null}
          {head.currency !== 'RUB' && !rateIsAuto(head) ? (
            <button type="button" className="btn btn--small" onClick={() => patch({ rateMode: 'auto' })}>Подставить курс из истории</button>
          ) : null}
          {canSaveToHistory ? (
            <button type="button" className="btn btn--small" disabled={busy} onClick={() => void saveToHistory()}>Сохранить этот курс в историю</button>
          ) : null}
        </div>
      </FormGrid>

      <h3 className="ui-card__section">{many ? 'Статьи счёта' : 'На что затрата'}</h3>
      {items.map((x, i) => (
        <ArticleFields
          key={x.article.id} index={i} many={many} article={x.article} saved={ds.costs.find((c) => c.id === x.article.id)}
          head={head} rate={x.rate} amounts={x.amounts} code={codes.get(x.article.id) ?? ''} errors={errors[x.article.id] ?? {}} typeOptions={typeOptions}
          onChange={(p) => patchArticle(x.article.id, p)} onTarget={(id) => setTarget(x.article, id)}
          onRemove={() => setArticles((prev) => prev.filter((a) => a.id !== x.article.id))}
        />
      ))}
      <button type="button" className="btn" disabled={busy} onClick={() => setArticles((prev) => [...prev, newArticle(prev[prev.length - 1])])}>Добавить статью</button>
      {many ? (
        <p className="cost-total" data-testid="invoice-total">
          Итого по счёту: {formatMoney(total('amount'))} {CURRENCY_SHORT[head.currency]}
          {head.currency !== 'RUB' && items.every((x) => x.rate !== undefined) ? ` = ${formatMoney(total('amountRub'))} ₽` : ''}
        </p>
      ) : null}

      <div className="ui-card__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}>Сохранить</button>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
        <span className="ui-card__spacer" />
        {!isNew ? (
          <ConfirmDelete question={initial.length > 1 ? `Удалить счёт целиком, статей: ${initial.length}?` : 'Удалить затрату?'} onDelete={drop} disabled={busy} />
        ) : null}
      </div>
    </form>
  );
}

interface ArticleFieldsProps {
  index: number; many: boolean; article: Article; saved?: Cost; head: InvoiceHead; rate: number | undefined;
  amounts: { amount?: number; amountRub?: number }; code: string; errors: CostErrors; typeOptions: SelectOption[];
  onChange: (p: Partial<Article>) => void; onTarget: (id: string | undefined) => void; onRemove: () => void;
}

/** Поля одной статьи: привязка, тип, сумма, номер, комментарий и разбивка по заказам. */
function ArticleFields({ index, many, article: a, saved, head, rate, amounts, code, errors, typeOptions, onChange, onTarget, onRemove }: ArticleFieldsProps) {
  const { ds } = useData();
  const objOptions = useMemo(() => targetOptions(ds, a.targetType), [ds, a.targetType]);
  const rub = head.currency === 'RUB';
  const fields = (
    <>
      <FormGrid>
        <SelectField
          label="Привязка" value={a.targetType}
          options={TARGET_TYPES.map((t) => ({ value: t, label: TARGET_TYPE_LABEL[t] }))}
          onChange={(v) => onChange({ targetType: (v as CostTargetType | undefined) ?? 'order', targetId: undefined })}
        />
        <AddableSelect
          label="Объект привязки" search value={a.targetId} options={objOptions} placeholder="— выберите —"
          onChange={onTarget} error={errors.targetId} required className="ui-card__wide"
        />
        <ListSelectField
          list="costType" label="Тип затраты" value={a.costType} options={typeOptions} placeholder="— выберите —"
          onChange={(v) => onChange({ costType: v })} error={errors.costType} required
        />
        <NumberField
          label="Сумма в валюте"
          value={a.amountSource === 'currency' ? a.amount : round2(amounts.amount)}
          onChange={(v) => onChange({ amount: v, amountSource: 'currency' })}
          error={errors.amount}
          hint={a.amountSource === 'rub' && amounts.amount !== undefined && !rub ? 'досчитана из суммы в рублях' : undefined}
        />
        {many && rub ? null : (
          <NumberField
            label="Сумма в рублях"
            value={a.amountSource === 'rub' ? a.amountRub : round2(amounts.amountRub)}
            onChange={(v) => onChange({ amountRub: v, amountSource: 'rub' })}
            hint={a.amountSource === 'currency' && amounts.amountRub !== undefined && !rub ? `= сумма × ${formatRate(rate)}` : undefined}
          />
        )}
        <TextField
          label="Номер затраты" value={a.codeTouched ? a.code ?? '' : code} error={errors.code}
          hint={a.codeTouched || many ? undefined : 'Присваивается сам по привязке: Р-ГГГГ-<заказ>-NNN или Р-ГГГГ-П<поставка>-NNN'}
          onChange={(v) => onChange({ codeTouched: true, code: v })}
        />
        <TextField label="Комментарий" value={a.comment} onChange={(v) => onChange({ comment: v })} multiline className="ui-card__full" />
      </FormGrid>
      {a.targetType === 'shipment' || a.targetType === 'declaration' ? (
        <CostSplit saved={saved} draft={{ id: a.id, entryDate: head.entryDate, targetType: a.targetType, targetId: a.targetId, costType: a.costType }} rub={amounts.amountRub} compact={many} />
      ) : null}
    </>
  );
  if (!many) return <div className="cost-article">{fields}</div>;
  return (
    <div className="cost-article cost-article--compact" role="group" aria-label={`Статья ${index + 1}`}>
      <div className="cost-article__head">
        <p className="cost-article__title">Статья {index + 1}</p>
        <button type="button" className="btn btn--small" aria-label={`Убрать статью ${index + 1}`} onClick={onRemove}>Убрать</button>
      </div>
      {fields}
    </div>
  );
}
