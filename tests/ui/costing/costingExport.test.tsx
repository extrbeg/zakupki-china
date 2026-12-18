import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DataProvider } from '../../../src/ui/DataContext';
import { LocalStore } from '../../../src/store/localStore';
import CostingScreen from '../../../src/ui/screens/costing/CostingScreen';
import { exportFileName } from '../../../src/ui/screens/costing/exportCosting';

const saved: { kind: string; name: string; el: HTMLElement }[] = [];
vi.mock('../../../src/ui/screens/costing/exportCosting', async (orig) => ({
  ...(await orig<typeof import('../../../src/ui/screens/costing/exportCosting')>()),
  saveAsPdf: vi.fn(async (el: HTMLElement, name: string) => { saved.push({ kind: 'pdf', name, el }); }),
  saveAsJpeg: vi.fn(async (el: HTMLElement, name: string) => { saved.push({ kind: 'jpg', name, el }); }),
  printCosting: vi.fn(() => { saved.push({ kind: 'print', name: '', el: document.body }); }),
}));

afterEach(cleanup);

describe('печать и сохранение расчёта', () => {
  it('имя файла: заказы и дата; лишние символы заменяются', () => {
    expect(exportFileName(['З-2026-001', '№ 12'], '2026-12-18', 'pdf')).toBe('Себестоимость_З-2026-001_№-12_2026-12-18.pdf');
    expect(exportFileName(['1', '2', '3', '4', '5', '6'], '2026-12-18', 'jpg')).toBe('Себестоимость_1_2_3_4_и-ещё-2_2026-12-18.jpg');
  });

  it('кнопки «Печать», «Сохранить PDF», «Сохранить JPEG» — снимается только блок расчёта', async () => {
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
    expect(saved[0].el.getAttribute('data-testid')).toBe('costing-print');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить JPEG' }));
    fireEvent.click(screen.getByRole('button', { name: 'Печать' }));
    await waitFor(() => expect(saved.map((s) => s.kind)).toEqual(['pdf', 'jpg', 'print']));
    expect(saved[1].name.endsWith('.jpg')).toBe(true);
  });
});
