import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DataProvider } from '../../../src/ui/DataContext';
import { LocalStore } from '../../../src/store/localStore';
import CostingScreen from '../../../src/ui/screens/costing/CostingScreen';
import { exportFileName, pageSlices, snapshotRatio } from '../../../src/ui/screens/costing/exportCosting';

const saved: { kind: string; name: string; el: HTMLElement; details: number }[] = [];
vi.mock('../../../src/ui/screens/costing/exportCosting', async (orig) => ({
  ...(await orig<typeof import('../../../src/ui/screens/costing/exportCosting')>()),
  saveAsPdf: vi.fn(async (el: HTMLElement, name: string) => { saved.push({ kind: 'pdf', name, el, details: el.querySelectorAll('.costing-detail').length }); }),
  saveAsJpeg: vi.fn(async (el: HTMLElement, name: string) => { saved.push({ kind: 'jpg', name, el, details: el.querySelectorAll('.costing-detail').length }); }),
  printCosting: vi.fn(() => { saved.push({ kind: 'print', name: '', el: document.body, details: 0 }); }),
}));

afterEach(cleanup);

describe('печать и сохранение расчёта', () => {
  it('имя файла: заказы и дата; лишние символы заменяются', () => {
    expect(exportFileName(['З-2026-001', '№ 12'], '2026-12-18', 'pdf')).toBe('Себестоимость_З-2026-001_№-12_2026-12-18.pdf');
    expect(exportFileName(['1', '2', '3', '4', '5', '6'], '2026-12-18', 'jpg')).toBe('Себестоимость_1_2_3_4_и-ещё-2_2026-12-18.jpg');
  });

  it('кнопки «Печать», «Сохранить PDF», «Сохранить JPEG» — снимается развёрнутый лист, а не вид экрана', async () => {
    const store = new LocalStore('zk:t:costing-export', {
      orders: [{ id: 'o1', number: 1, code: 'З-2026-001', date: '2026-09-01', costsComplete: false }],
      supplierOrders: [{ id: 'so1', orderId: 'o1', seq: 1, supplierId: 's1', currency: 'RUB' }],
      lines: [{ id: 'l1', orderId: 'o1', supplierOrderId: 'so1', seq: 1, customerName: 'Кран', qty: 10, unitPrice: 5, purchased: true }],
    });
    render(<MemoryRouter><DataProvider store={store} today="2026-12-18"><CostingScreen /></DataProvider></MemoryRouter>);
    expect((await screen.findByRole('button', { name: 'Сохранить PDF' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /З-2026-001/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить PDF' }));
    await waitFor(() => expect(saved.map((s) => s.kind)).toEqual(['pdf']));
    expect(saved[0].name).toBe('Себестоимость_З-2026-001_2026-12-18.pdf');
    expect(saved[0].el.getAttribute('data-testid')).toBe('costing-file');
    // на экране строка свёрнута, в файле табличка затрат и партий раскрыта; карточек телефона (.costing-fit) в листе нет
    expect(screen.getByRole('button', { name: /Раскрыть: Кран/ })).toBeTruthy();
    expect(saved[0].details).toBe(1);
    expect(saved[0].el.textContent).toContain('Разбивка по категориям');
    expect(saved[0].el.querySelector('.costing-fit')).toBeNull();
    // после сохранения лист убран, экран прежний
    await waitFor(() => expect(screen.queryByTestId('costing-file')).toBeNull());
    expect(screen.queryByText('Разбивка по категориям')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить JPEG' }));
    fireEvent.click(screen.getByRole('button', { name: 'Печать' }));
    await waitFor(() => expect(saved.map((s) => s.kind)).toEqual(['pdf', 'jpg', 'print']));
    expect(saved[1].name.endsWith('.jpg')).toBe(true);
  });

  it('PDF режется перед позицией, а не посреди её таблички', () => {
    expect(pageSlices(500, 1000, [100, 300])).toEqual([[0, 500]]);
    expect(pageSlices(2100, 1000, [200, 500, 800, 1100, 1400, 1700])).toEqual([[0, 800], [800, 1700], [1700, 2100]]);
  });

  it('позиция выше страницы режется между строками, без строк — по высоте страницы', () => {
    expect(pageSlices(1800, 1000, [100], [100, 600, 950, 1300])).toEqual([[0, 950], [950, 1800]]);
    expect(pageSlices(2500, 1000, [])).toEqual([[0, 1000], [1000, 2000], [2000, 2500]]);
  });

  it('чёткость: обычный расчёт — вдвое, длинный — в пределах холста телефона', () => {
    expect(snapshotRatio(1400, 900)).toBe(2);
    const r = snapshotRatio(1400, 12000);
    expect(1400 * 12000 * r * r).toBeLessThanOrEqual(16_000_001);
  });
});
