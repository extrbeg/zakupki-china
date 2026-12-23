import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DataProvider } from '../../../src/ui/DataContext';
import { LocalStore } from '../../../src/store/localStore';
import type { Cost, Dataset, EntityName } from '../../../src/domain/model';
import CostsScreen from '../../../src/ui/screens/costs/CostsScreen';
import { pickByValue } from '../components/suggest';

let counter = 0;
class FlakyStore extends LocalStore {
  writes = 0;
  /** Номер записи, на которой один раз случится сбой. */
  failAt = 0;
  private tick() { if (++this.writes === this.failAt) throw new Error('сбой связи'); }
  async insert<E extends EntityName>(entity: E, record: Dataset[E][number]) { this.tick(); return super.insert(entity, record); }
  async update<E extends EntityName>(entity: E, record: Dataset[E][number]) { this.tick(); return super.update(entity, record); }
}

const seed: Partial<Dataset> = {
  rates: [{ id: 'r1', date: '2026-10-24', currency: 'USD', rate: 80, source: 'vtb' }],
  orders: [{ id: 'o12', number: 12, date: '2026-09-01', costsComplete: false }],
  shipments: [{ id: 'sh1', number: 'П-2026-005', mode: 'sea_container', vatRate: 22 }],
  declarations: [{ id: 'd1', shipmentId: 'sh1', number: 'ДТ-1' }],
};
const cost = (over: Partial<Cost> & Pick<Cost, 'id' | 'costType' | 'amount'>): Cost => ({
  entryDate: '2026-10-20', paymentDate: '2026-10-24', status: 'fact', targetType: 'shipment', targetId: 'sh1', currency: 'RUB', rate: 1,
  rateDate: '2026-10-24', rateManual: false, amountRub: over.amount, ...over,
});
const invoice: Cost[] = [
  cost({ id: 'c1', code: 'Р-2026-П005-001', costType: 'СВХ', amount: 100, invoiceId: 'inv1', invoiceNumber: '77', comment: 'первая' }),
  cost({ id: 'c2', code: 'Р-2026-П005-002', costType: 'Брокер', amount: 200, invoiceId: 'inv1', invoiceNumber: '77', comment: 'вторая' }),
  cost({ id: 'c3', code: 'Р-2026-П005-003', costType: 'Прочее', amount: 300, invoiceId: 'inv1', invoiceNumber: '77', comment: 'третья' }),
];

function show(costs: Cost[] = [], path = '/costs') {
  const store = new FlakyStore(`zk:t:invoice${++counter}`, { ...seed, costs });
  render(
    <MemoryRouter initialEntries={[path]}>
      <DataProvider store={store} today="2026-10-25"><CostsScreen /></DataProvider>
    </MemoryRouter>,
  );
  return store;
}
const form = () => within(screen.getByRole('form'));
const article = (n: number) => within(form().getByRole('group', { name: `Статья ${n}` }));
type Scope = Pick<ReturnType<typeof within>, 'getByLabelText'>;
const set = (scope: Scope, label: RegExp, value: string) => {
  const el = scope.getByLabelText(label);
  fireEvent.change(el, { target: { value } });
  fireEvent.blur(el);
};
const click = (name: string) => fireEvent.click(form().getByRole('button', { name }));
const stored = async (store: LocalStore) => (await store.load()).costs;

/** Счёт на поставку: СВХ 1000, растаможка на декларацию 5000, довоз 3000. */
async function fillThree() {
  await screen.findByRole('form');
  set(form(), /^Дата оплаты/, '2026-10-24');
  set(form(), /^Номер счёта/, '77');
  set(form(), /^Тип затраты/, 'СВХ');
  set(form(), /^Сумма в валюте/, '1000');
  click('Добавить статью');
  set(article(2), /^Привязка/, 'declaration');
  pickByValue(article(2).getByLabelText(/^Объект привязки/) as HTMLInputElement, 'd1');
  set(article(2), /^Тип затраты/, 'Растаможка/сборы');
  set(article(2), /^Сумма в валюте/, '5000');
  click('Добавить статью');
  pickByValue(article(3).getByLabelText(/^Объект привязки/) as HTMLInputElement, 'd1');
  set(article(3), /^Тип затраты/, 'Доставка от СВХ до склада');
  set(article(3), /^Сумма в валюте/, '3000');
}

describe('счёт с несколькими статьями', () => {
  it('новый счёт: общие поля — во всех статьях, у каждой свои привязка, тип, сумма и номер', async () => {
    const store = show([], '/costs?add=shipment:sh1');
    await fillThree();
    expect(screen.getByTestId('invoice-total').textContent?.replace(/\s/g, ' ')).toBe('Итого по счёту: 9 000,00 ₽');
    click('Сохранить');
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
    const costs = await stored(store);
    expect(costs.map((c) => [c.code, c.targetType, c.costType, c.amount, c.amountRub])).toEqual([
      ['Р-2026-П005-001', 'shipment', 'СВХ', 1000, 1000],
      ['Р-2026-П005-002', 'declaration', 'Растаможка/сборы', 5000, 5000],
      ['Р-2026-П005-003', 'declaration', 'Доставка от СВХ до склада', 3000, 3000],
    ]);
    for (const c of costs) expect(c).toMatchObject({ invoiceNumber: '77', paymentDate: '2026-10-24', status: 'fact' });
    expect(costs[0].invoiceId).toBeTruthy();
    expect(new Set(costs.map((c) => c.invoiceId)).size).toBe(1);
    expect(screen.getByText(/статья 2 из 3 · весь счёт/).textContent?.replace(/\s/g, ' ')).toBe('статья 2 из 3 · весь счёт 9 000,00 ₽');
  });

  it('одна статья — обычная затрата без связки', async () => {
    const store = show([], '/costs?add=shipment:sh1');
    await screen.findByRole('form');
    set(form(), /^Дата оплаты/, '2026-10-24');
    set(form(), /^Тип затраты/, 'СВХ');
    set(form(), /^Сумма в валюте/, '10');
    click('Сохранить');
    await waitFor(async () => expect(await stored(store)).toHaveLength(1));
    expect((await stored(store))[0].invoiceId).toBeUndefined();
  });

  it('ошибка — у своей статьи, ничего не записано', async () => {
    const store = show([], '/costs?add=shipment:sh1');
    await fillThree();
    set(article(2), /^Сумма в валюте/, '');
    click('Сохранить');
    expect(await article(2).findByText('Введите сумму в валюте или в рублях')).toBeTruthy();
    expect(article(1).queryByText('Введите сумму в валюте или в рублях')).toBeNull();
    expect(await stored(store)).toHaveLength(0);
  });

  it('сбой посреди записи: повтор дописывает остальные статьи без дублей и с теми же номерами', async () => {
    const store = show([], '/costs?add=shipment:sh1');
    await fillThree();
    store.failAt = 2;
    click('Сохранить');
    expect(await screen.findByText(/статей записано 1 из 3/)).toBeTruthy();
    expect(await stored(store)).toHaveLength(1);
    click('Сохранить');
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
    expect((await stored(store)).map((c) => c.code)).toEqual(['Р-2026-П005-001', 'Р-2026-П005-002', 'Р-2026-П005-003']);
    expect(store.writes).toBe(4);
  });

  it('щелчок по любой статье открывает весь счёт; общее поле меняется у всех, убранная статья удаляется', async () => {
    const store = show(invoice);
    fireEvent.click((await screen.findByText('вторая')).closest('tr')!);
    expect(form().getAllByRole('group', { name: /^Статья/ })).toHaveLength(3);
    set(form(), /^Номер счёта/, '78');
    click('Убрать статью 2');
    click('Сохранить');
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
    expect((await stored(store)).map((c) => [c.id, c.code, c.invoiceNumber, c.invoiceId])).toEqual([
      ['c1', 'Р-2026-П005-001', '78', 'inv1'], ['c3', 'Р-2026-П005-003', '78', 'inv1'],
    ]);
  });

  it('осталась одна статья — связка снимается', async () => {
    const store = show(invoice);
    fireEvent.click((await screen.findByText('первая')).closest('tr')!);
    click('Убрать статью 3');
    click('Убрать статью 2');
    click('Сохранить');
    await waitFor(async () => expect(await stored(store)).toHaveLength(1));
    expect((await stored(store))[0].invoiceId ?? '').toBe('');
  });

  it('к внесённой затрате добавляется статья; неизменившиеся статьи не перезаписываются', async () => {
    const single = cost({ id: 'c0', code: 'Р-2026-П005-001', costType: 'СВХ', amount: 100, comment: 'одна' });
    const store = show([single]);
    fireEvent.click((await screen.findByText('одна')).closest('tr')!);
    click('Добавить статью');
    set(article(2), /^Тип затраты/, 'Брокер');
    set(article(2), /^Сумма в валюте/, '50');
    click('Сохранить');
    await waitFor(async () => expect(await stored(store)).toHaveLength(2));
    const [a, b] = await stored(store);
    expect(a).toMatchObject({ id: 'c0', code: 'Р-2026-П005-001', amount: 100 });
    expect(b).toMatchObject({ code: 'Р-2026-П005-002', targetId: 'sh1', amount: 50, invoiceId: a.invoiceId });

    await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
    store.writes = 0;
    fireEvent.click(screen.getByText('одна').closest('tr')!);
    set(article(2), /^Сумма в валюте/, '60');
    click('Сохранить');
    await waitFor(async () => expect((await stored(store))[1].amount).toBe(60));
    expect(store.writes).toBe(1);
  });

  it('валютный счёт: один курс на все статьи, рубли у каждой свои', async () => {
    const store = show([], '/costs?add=shipment:sh1');
    await fillThree();
    set(form(), /^Валюта/, 'USD');
    expect(screen.getByTestId('invoice-total').textContent?.replace(/\s/g, ' ')).toBe('Итого по счёту: 9 000,00 USD = 720 000,00 ₽');
    set(article(1), /^Сумма в рублях/, '800');
    click('Сохранить');
    await waitFor(async () => expect(await stored(store)).toHaveLength(3));
    expect((await stored(store)).map((c) => [c.rate, c.amount, c.amountRub])).toEqual([[80, 10, 800], [80, 5000, 400000], [80, 3000, 240000]]);
  });

  it('«Удалить» спрашивает про весь счёт и удаляет все статьи; чужие затраты остаются', async () => {
    const store = show([...invoice, cost({ id: 'z', costType: 'СВХ', amount: 1, comment: 'другая' })]);
    fireEvent.click((await screen.findByText('вторая')).closest('tr')!);
    click('Удалить');
    expect(form().getByText('Удалить счёт целиком, статей: 3?')).toBeTruthy();
    click('Да, удалить');
    await waitFor(async () => expect((await stored(store)).map((c) => c.id)).toEqual(['z']));
  });

  it('общие поля статей разошлись в таблице — предупреждение', async () => {
    show([invoice[0], { ...invoice[1], paymentDate: '2026-10-23' }]);
    fireEvent.click((await screen.findByText('первая')).closest('tr')!);
    expect(form().getByText(/Общие поля у статей этого счёта в таблице различаются/)).toBeTruthy();
  });
});
