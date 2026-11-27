// Шапка поставки: номер (П-ГГГГ-NNN, сам), номер контейнера, тип из «Типов поставки», перевозчик, даты, ставка НДС (истории 38, 44, 97, 98),
// доставка: ставка за CBM или за 1 кг, валюта, сумма вручную (главнее ставки) — итог считается сразу по партиям поставки.

import { useState } from 'react';
import { F } from '../../../domain/labels';
import { pastValues } from '../../directories/records';
import { useNavigate } from 'react-router-dom';
import { newId } from '../../../domain/ids';
import type { Currency, Dataset, Shipment, ShipmentBasis } from '../../../domain/model';
import { useData } from '../../DataContext';
import { ConfirmDelete, DateField, DirectorySelectField, ErrorBanner, FormGrid, NumberField, SelectField, TextField } from '../../components';
import { DEFAULT_DELIVERY_CURRENCY, deliveryEstimate, hasJournalDelivery, rateBasisOf } from '../../../domain/delivery';
import { CURRENCY_LABEL, CURRENCY_OPTIONS, CURRENCY_SHORT, formatMoney, formatNumber } from '../../format';
import { pickRate } from '../../../domain/rates';
import { nextShipmentCode, shipmentCodeYear } from '../../../domain/numbering';
import { modeForType, shipmentTypesOf, TYPE_ID_BY_MODE } from '../../../domain/shipmentTypes';
import { cleanRecord } from '../../directories/records';
import { ShipmentTypeField } from '../../directories/ShipmentTypeField';
import { storeDefaultTypes } from '../../directories/shipmentTypes';
import { defaultVatRate, shipmentDeleteBlock, shipmentNumberTaken } from './shipmentLogic';

/** Поставка без типа (ещё не перенесена) — тип по прежнему `mode`, если он есть среди типов. */
function legacyTypeId(ds: Dataset, s: Shipment): string | undefined {
  const id = TYPE_ID_BY_MODE[s.mode];
  return shipmentTypesOf(ds).some((t) => t.id === id) ? id : undefined;
}

export function ShipmentForm({ shipment }: { shipment?: Shipment }) {
  const data = useData();
  const { ds } = data;
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Partial<Shipment>>(() => (shipment ? { ...shipment, typeId: shipment.typeId ?? legacyTypeId(ds, shipment) } : {
    mode: 'sea_container', typeId: TYPE_ID_BY_MODE.sea_container, vatRate: defaultVatRate(ds),
    number: nextShipmentCode(ds.shipments, shipmentCodeYear({}, data.today)),
  }));
  /** Номер новой поставки правили руками — он больше не следует за годом отправки в РФ (G28). */
  const [numberTouched, setNumberTouched] = useState(Boolean(shipment));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Shipment>(key: K, value: Shipment[K] | undefined) => setDraft((d) => ({ ...d, [key]: value }));

  // доставка — по введённому сейчас (ещё не сохранённому), чтобы итог менялся при вводе
  const preview = { ...(shipment ?? {}), ...draft, id: shipment?.id ?? '' } as Shipment;
  const rateBasis = rateBasisOf(ds, preview);
  const currency = draft.deliveryCurrency ?? DEFAULT_DELIVERY_CURRENCY;
  const deliverySummary = (() => {
    const e = deliveryEstimate(ds, preview);
    if (e.mode === 'none') return 'Ставка и сумма доставки не заданы — доставка берётся только из журнала затрат.';
    const cur = CURRENCY_SHORT[e.currency];
    const r = e.currency === 'RUB' ? 1 : pickRate(ds.rates, e.currency, data.today)?.rate;
    const rub = e.total !== null && r !== undefined ? ` ≈ ${formatMoney(e.total * r)} ₽` : '';
    const measure = `${formatNumber(e.measureTotal, e.basis === 'cbm' ? 3 : 1)} ${e.basis === 'cbm' ? 'CBM' : 'кг'}`;
    const how = e.mode === 'manual' ? `${F.deliveryTotal}: ${formatMoney(e.total)} ${cur}${rub} (вручную; на ${measure})`
      : `${F.deliveryTotal}: ${measure} × ${formatNumber(e.rate ?? 0, 2)} ${cur} = ${formatMoney(e.total)} ${cur}${rub}`;
    const missing = e.missing.length ? ` Партий без ${e.basis === 'cbm' ? 'CBM' : 'веса'}: ${e.missing.length} — им доставка не досталась.` : '';
    const inCost = shipment && hasJournalDelivery(ds, shipment.id)
      ? ' В журнале есть затрата «Доставка» — себестоимость берёт её.'
      : ' В журнале затраты «Доставка» нет — себестоимость берёт этот расчёт плановой доставкой.';
    return `${how}.${missing}${inCost}`;
  })();
  const RATE_BASIS_OPTIONS = [{ value: 'cbm', label: 'за 1 CBM' }, { value: 'weight', label: 'за 1 кг' }];

  const save = async () => {
    const id = shipment?.id ?? newId('shp');
    const found: Record<string, string> = {};
    const number = (draft.number ?? '').trim();
    if (number === '') found.number = 'Введите номер поставки';
    else if (shipmentNumberTaken(ds, { id, number })) found.number = `Поставка «${number}» уже есть`;
    if (draft.vatRate === undefined || !Number.isFinite(draft.vatRate) || draft.vatRate < 0 || draft.vatRate > 100) found.vatRate = 'НДС — от 0 до 100 %';
    for (const k of ['deliveryRate', 'deliveryCost'] as const) {
      const v = draft[k];
      if (v !== undefined && !Number.isFinite(v)) found[k] = 'Введите число';
      else if (v !== undefined && v < 0) found[k] = 'Не может быть отрицательной';
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setSaveError(undefined);
    try {
      // выбран заранее заведённый тип, а справочник ещё пуст — записать типы, чтобы ссылка легла на запись
      if (draft.typeId && !ds.shipmentTypes.some((t) => t.id === draft.typeId)) await storeDefaultTypes(ds, data.save);
      // прежний тип (mode) держится в лад с типом: по нему движок делит доставку, если тип пропадёт из справочника
      const mode = draft.typeId && draft.typeId !== shipment?.typeId ? modeForType(draft.typeId) : (draft.mode ?? 'other');
      await data.save('shipments', cleanRecord<Shipment>({ ...draft, id, number, mode } as Shipment));
      if (!shipment) navigate(`/shipments/${id}`, { replace: true });
      else setBusy(false);
    } catch (e) {
      setSaveError(e);
      setBusy(false);
    }
  };

  const removeShipment = async () => {
    if (!shipment) return;
    // Затрат нет (запрет проверен) — партии и декларации уходят вместе с поставкой.
    for (const b of ds.batches.filter((x) => x.shipmentId === shipment.id)) await data.remove('batches', b.id);
    for (const d of ds.declarations.filter((x) => x.shipmentId === shipment.id)) await data.remove('declarations', d.id);
    await data.remove('shipments', shipment.id);
    navigate('/shipments');
  };

  return (
    <form
      className="ui-card" data-testid="shipment-form" noValidate
      onSubmit={(e) => { e.preventDefault(); void save(); }}
    >
      <h2 className="ui-card__title">{shipment ? `Поставка ${shipment.number}` : 'Новая поставка'}</h2>
      {saveError !== undefined ? <ErrorBanner error={saveError} /> : null}
      <FormGrid>
        <TextField
          label="Номер поставки" required value={draft.number} error={errors.number} hint={shipment ? undefined : 'Присваивается сам: П-ГГГГ-NNN'}
          onChange={(v) => { setNumberTouched(true); set('number', v); }}
        />
        <TextField label={F.containerNo} value={draft.containerNo} onChange={(v) => set('containerNo', v)} suggestions={pastValues(ds.shipments, 'containerNo')} />
        <ShipmentTypeField value={draft.typeId} onChange={(v) => set('typeId', v)} />
        <DirectorySelectField
          entity="carriers" label="Перевозчик" value={draft.carrierId} placeholder="— не выбран —" onChange={(v) => set('carrierId', v)}
        />
        <DateField label="Отправка на консолидацию" value={draft.consolidationDate} onChange={(v) => set('consolidationDate', v)} />
        <DateField
          label="Отправка в РФ" value={draft.sentDate}
          onChange={(v) => setDraft((d) => ({
            ...d, sentDate: v,
            ...(numberTouched ? {} : { number: nextShipmentCode(ds.shipments, shipmentCodeYear({ sentDate: v }, data.today)) }),
          }))}
        />
        <DateField label="Прибытие на СВХ" value={draft.arrivalDate} onChange={(v) => set('arrivalDate', v)} />
        <NumberField label="НДС, %" value={draft.vatRate} onChange={(v) => set('vatRate', v)} error={errors.vatRate} hint="По умолчанию — из настроек" />
        <TextField label="Комментарий" multiline value={draft.comment} onChange={(v) => set('comment', v)} />
      </FormGrid>
      <h3 className="ui-card__section">Доставка</h3>
      <FormGrid>
        <NumberField label={F.deliveryRate} value={draft.deliveryRate} error={errors.deliveryRate} onChange={(v) => set('deliveryRate', v)} />
        <SelectField
          label={F.deliveryRateBasis} value={rateBasis} options={RATE_BASIS_OPTIONS}
          hint={draft.deliveryRateBasis ? undefined : 'по правилу типа поставки'}
          onChange={(v) => set('deliveryRateBasis', (v as ShipmentBasis | undefined) ?? undefined)}
        />
        <SelectField label={F.deliveryCurrency} value={currency} options={CURRENCY_OPTIONS} onChange={(v) => set('deliveryCurrency', (v as Currency | undefined) ?? undefined)} />
        <NumberField
          label={`${F.deliveryCost}, ${CURRENCY_LABEL[currency]}`} value={draft.deliveryCost} error={errors.deliveryCost}
          hint="Если заполнена — главнее ставки; делится по партиям по объёму или весу" onChange={(v) => set('deliveryCost', v)}
        />
      </FormGrid>
      {shipment ? <p className="ship-delivery-total" data-testid="delivery-summary">{deliverySummary}</p> : null}
      <div className="ui-card__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}>Сохранить поставку</button>
        <span className="ui-card__spacer" />
        {shipment ? <ConfirmDelete disabled={busy} blockReason={shipmentDeleteBlock(ds, shipment.id)} onDelete={removeShipment} /> : null}
      </div>
    </form>
  );
}
