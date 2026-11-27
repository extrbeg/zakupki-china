import { describe, expect, it } from 'vitest';
import { batchPack, linePack, packCbm, packText, packTotals, parsePackageSize, samePack } from '../../src/domain/packing';
import type { Batch, Line } from '../../src/domain/model';

const line = (over: Partial<Line> = {}): Line => ({ id: 'l1', orderId: 'o1', supplierOrderId: 'so1', seq: 1, qty: 95, unitPrice: 1, purchased: true, ...over });

describe('упаковка', () => {
  it('CBM упаковки = Д × Ш × В / 1 000 000; без одного размера — нет', () => {
    expect(packCbm({ packLength: 60, packWidth: 40, packHeight: 50 })).toBeCloseTo(0.12, 9);
    expect(packCbm({ packLength: 60, packWidth: 40 })).toBeUndefined();
  });

  it('места — вверх до целой упаковки; CBM и вес — на места', () => {
    const p = { packLength: 60, packWidth: 40, packHeight: 50, packWeight: 12.5, unitsPerPack: 10 };
    expect(packTotals(p, 95)).toEqual({ places: 10, cbm: 1.2, weight: 125 });
    expect(packTotals(p, 100)).toEqual({ places: 10, cbm: 1.2, weight: 125 });
    expect(packTotals({ ...p, unitsPerPack: undefined }, 95)).toEqual({});
    expect(packTotals({ unitsPerPack: 10 }, 95)).toEqual({ places: 10, cbm: undefined, weight: undefined });
  });

  it('старый текст «Размер упаковки» разбирается на три числа; непонятный — нет', () => {
    expect(parsePackageSize('60×40×30')).toEqual({ packLength: 60, packWidth: 40, packHeight: 30 });
    expect(parsePackageSize(' 60 x 40,5 X 30 см')).toEqual({ packLength: 60, packWidth: 40.5, packHeight: 30 });
    expect(parsePackageSize('60*40*30cm')).toEqual({ packLength: 60, packWidth: 40, packHeight: 30 });
    expect(parsePackageSize('коробка большая')).toBeNull();
    expect(linePack(line({ packageSize: '60x40x30', unitsPerPack: 5 }))).toEqual({ packLength: 60, packWidth: 40, packHeight: 30, unitsPerPack: 5 });
    expect(linePack(line({ packageSize: '60x40x30', packLength: 10, packWidth: 10, packHeight: 10 }))).toMatchObject({ packLength: 10 });
  });

  it('партия хранит свою копию; у старой партии без копии — упаковка товара', () => {
    const l = line({ packLength: 1, packWidth: 2, packHeight: 3 });
    const own: Batch = { id: 'b1', shipmentId: 'sh1', lineId: 'l1', qty: 5, packLength: 9, packWidth: 9, packHeight: 9 };
    const old: Batch = { id: 'b2', shipmentId: 'sh1', lineId: 'l1', qty: 5 };
    expect(batchPack(own, l)).toEqual({ packLength: 9, packWidth: 9, packHeight: 9 });
    expect(samePack(batchPack(old, l), l)).toBe(true);
    expect(packText({ packLength: 60, packWidth: 40, packHeight: 30, packWeight: 12.5, unitsPerPack: 10 }, 'м')).toBe('60×40×30 см · 12,5 кг · 10 м/уп.');
  });
});
