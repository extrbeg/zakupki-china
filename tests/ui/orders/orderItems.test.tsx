// «Товары заказа»: список в заказе, выбор у поставщика, новый товар поставщика попадает в заказ, правка переходит к поставщикам.
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Dataset } from '../../../src/domain/model';
import { baseSeed, renderAt } from './helpers';

const items: Partial<Dataset> = {
  ...baseSeed,
  orderItems: [
    { id: 'oit1', orderId: 'o12', seq: 1, customerName: 'Кран DN50', qty: 1000, unit: 'шт' },
    { id: 'oit2', orderId: 'o12', seq: 2, customerName: 'Фланец', techParams: 'PN16', qty: 40, unit: 'шт' },
  ],
  lines: [{ ...baseSeed.lines![0], orderItemId: 'oit1' }],
};
const section = () => screen.getByRole('region', { name: 'Товары заказа' });

describe('товары заказа', () => {
  it('строка ввода добавляет товар; повтор названия — ошибка; без предложений — «нет предложений»', async () => {
    const { store } = renderAt('/orders/o12', items);
    await screen.findByRole('region', { name: 'Товары заказа' });
    const s = within(section());
    expect(s.getByTestId('order-item-offers-oit1').textContent).toBe('предложений: 1 · в работе: Alpha Valve');
    expect(s.getByTestId('order-item-offers-oit2').textContent).toBe('нет предложений');
    fireEvent.change(s.getByLabelText('Новый товар заказа'), { target: { value: 'Отвод 90°' } });
    fireEvent.change(s.getByLabelText('Кол-во нового товара'), { target: { value: '12' } });
    fireEvent.change(s.getByLabelText('Ед. изм. нового товара'), { target: { value: 'компл.' } });
    fireEvent.keyDown(s.getByLabelText('Кол-во нового товара'), { key: 'Enter' });
    await waitFor(async () => expect((await store.load()).orderItems).toHaveLength(3));
    expect((await store.load()).orderItems.find((i) => i.customerName === 'Отвод 90°')).toMatchObject({ orderId: 'o12', seq: 3, qty: 12, unit: 'компл.' });
    fireEvent.change(s.getByLabelText('Новый товар заказа'), { target: { value: 'фланец' } });
    fireEvent.keyDown(s.getByLabelText('Новый товар заказа'), { key: 'Enter' });
    expect(await s.findByText('Такой товар в заказе уже есть')).toBeTruthy();
  });

  it('у поставщика «Добавить товары заказа»: отмечены те, которых у него нет; строки встают с названием, параметрами и кол-вом', async () => {
    const { store } = renderAt('/orders/o12', items);
    const b = await screen.findByRole('region', { name: 'Поставщик в заказе 12-1' });
    fireEvent.click(within(b).getByRole('button', { name: 'Добавить товары заказа' }));
    const picker = within(b).getByRole('group', { name: 'Добавить товары заказа' });
    expect((within(picker).getByLabelText('Добавить: Кран DN50') as HTMLInputElement).checked).toBe(false);
    expect(within(picker).getByText('уже есть у поставщика')).toBeTruthy();
    expect((within(picker).getByLabelText('Добавить: Фланец') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(picker).getByRole('button', { name: 'Добавить выбранные (1)' }));
    await waitFor(async () => expect((await store.load()).lines).toHaveLength(2));
    expect((await store.load()).lines.find((l) => l.orderItemId === 'oit2')).toMatchObject({
      supplierOrderId: 'so1', customerName: 'Фланец', techParams: 'PN16', qty: 40, unit: 'шт', purchased: false, seq: 2,
    });
  });

  it('новый товар строкой ввода поставщика попадает в «Товары заказа»; совпавшее название — привязывается к существующему', async () => {
    const { store } = renderAt('/orders/o12', items);
    const b = await screen.findByRole('region', { name: 'Поставщик в заказе 12-1' });
    const add = async (name: string) => {
      fireEvent.change(within(b).getByLabelText('Товар новой позиции'), { target: { value: name } });
      fireEvent.change(within(b).getByLabelText('Кол-во новой позиции'), { target: { value: '3' } });
      fireEvent.change(within(b).getByLabelText('Цена новой позиции'), { target: { value: '7' } });
      fireEvent.keyDown(within(b).getByLabelText('Цена новой позиции'), { key: 'Enter' });
    };
    await add('Тройник');
    await waitFor(async () => expect((await store.load()).orderItems).toHaveLength(3));
    const ds = await store.load();
    const tee = ds.orderItems.find((i) => i.customerName === 'Тройник')!;
    expect(tee).toMatchObject({ qty: 3, seq: 3 });
    expect(ds.lines.find((l) => l.customerName === 'Тройник')?.orderItemId).toBe(tee.id);
    await add('фланец');
    await waitFor(async () => expect((await store.load()).lines).toHaveLength(3));
    expect((await store.load()).orderItems).toHaveLength(3);
    expect((await store.load()).lines.find((l) => l.customerName === 'фланец')?.orderItemId).toBe('oit2');
  });

  it('правка товара заказа переходит в строки поставщиков; товар у поставщика не удаляется', async () => {
    const { store } = renderAt('/orders/o12', items);
    await screen.findByRole('region', { name: 'Товары заказа' });
    const s = within(section());
    fireEvent.click(s.getByRole('button', { name: 'Изменить товар 1' }));
    const form = s.getByRole('form', { name: 'Товар заказа' });
    fireEvent.change(within(form).getByLabelText(/^Название от заказчика/), { target: { value: 'Кран шаровой DN50' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Сохранить товар' }));
    await waitFor(async () => expect((await store.load()).lines.find((l) => l.id === 'ln1')?.customerName).toBe('Кран шаровой DN50'));
    expect((await store.load()).orderItems.find((i) => i.id === 'oit1')?.customerName).toBe('Кран шаровой DN50');
    fireEvent.click(s.getByRole('button', { name: 'Удалить товар 1' }));
    expect(await s.findByText('Товар есть у поставщиков 12-1 — сначала уберите его там')).toBeTruthy();
    fireEvent.click(s.getByRole('button', { name: 'Удалить товар 2' }));
    fireEvent.click(await s.findByRole('button', { name: 'Да, удалить' }));
    await waitFor(async () => expect((await store.load()).orderItems.map((i) => i.id)).toEqual(['oit1']));
  });

  it('«Сравнение цен» — строки по товарам заказа, товар без предложений — с пометкой', async () => {
    renderAt('/orders/o12?tab=compare', items);
    const table = await screen.findByRole('table', { name: /Сравнение цен/ });
    const heads = within(table).getAllByRole('rowheader').map((h) => h.textContent);
    expect(heads.slice(0, 2)).toEqual(['Кран DN50', 'Фланецнет предложений']);   // дальше — строки итогов
  });
});
