import { describe, expect, it } from 'vitest';
import { checkProjectDetails, emptyProjectDetails, exportProjectDetails, isEmptyProjectDetails, materialTypeId, orphanNodeIds, parseProjectDetails, upgradeProjectDetails, type ProjectDetails } from './projectDetails';

const details = (patch: Partial<ProjectDetails> = {}): ProjectDetails => ({
  ...emptyProjectDetails,
  materials: [{ key: 'ingot', name: '原料錫錠', dimension: 'mass', baseUnit: 'kg' }, { key: 'bar', name: '錫棒', dimension: 'mass', baseUnit: 'kg' }],
  nodes: {
    n1: { kind: 'pick', location: 'wh.raw', material: 'ingot' },
    n2: { kind: 'sink', direction: 'stock-in', location: 'wh.fg', material: 'bar' },
  },
  ...patch,
});
const codes = (raw: unknown) => checkProjectDetails(raw).map(i => i.code);

describe('專案細項檔：物料型別與節點的物料流設定', () => {
  it('完整的細項與空檔案通過；型別識別碼固定為 lot.<key>', () => {
    expect(checkProjectDetails(details())).toEqual([]);
    expect(checkProjectDetails(emptyProjectDetails)).toEqual([]);
    expect(materialTypeId('ingot')).toBe('lot.ingot');
  });

  it('物料型別：中文識別碼、缺名稱、重複識別碼都被指出', () => {
    const bad = (m: object[]) => codes(details({ materials: m as never, nodes: {} }));
    expect(bad([{ key: '錫錠', name: 'x', dimension: 'mass', baseUnit: 'kg' }])).toEqual(['material-key']);
    expect(bad([{ key: 'a', name: ' ', dimension: 'mass', baseUnit: 'kg' }])).toContain('material-name');
    const duplicate = bad([{ key: 'ingot', name: 'a', dimension: 'mass', baseUnit: 'kg' }, { key: 'ingot', name: 'b', dimension: 'mass', baseUnit: 'kg' }]);
    expect(duplicate).toContain('material-duplicate');
  });

  it('單位必須屬於所選量綱：以公斤計的物料不能寫成公升，也不接受未知單位', () => {
    const bad = (dimension: string, baseUnit: string) => codes(details({ materials: [{ key: 'a', name: 'a', dimension, baseUnit } as never], nodes: {} }));
    expect(bad('mass', 'L')).toEqual(['material-unit']);
    expect(bad('mass', 'furlong')).toEqual(['material-unit']);
    expect(bad('temperature', 'K')).toEqual(['material-dimension']); // not something a lot is made of
    expect(bad('count', 'pcs')).toEqual([]);
  });

  it('領料與入庫出庫節點都要有倉位代碼與存在的物料型別', () => {
    const nodes = (n: object) => codes(details({ nodes: { n1: n } as never }));
    expect(nodes({ kind: 'pick', location: 'wh.raw', material: 'ghost' })).toEqual(['behavior-material']);
    expect(nodes({ kind: 'pick', location: '原料倉', material: 'ingot' })).toEqual(['behavior-location']);
    expect(nodes({ kind: 'pick', location: '', material: 'ingot' })).toEqual(['behavior-location']);
  });

  it('入庫出庫節點沒有選方向就不成立：不預設成入庫', () => {
    const nodes = (n: object) => codes(details({ nodes: { n1: n } as never }));
    expect(nodes({ kind: 'sink', location: 'wh.fg', material: 'bar' })).toEqual(['behavior-direction']);
    expect(nodes({ kind: 'sink', direction: 'toString', location: 'wh.fg', material: 'bar' })).toEqual(['behavior-direction']);
    for (const direction of ['stock-in', 'ship-customer', 'ship-external']) {
      expect(nodes({ kind: 'sink', direction, location: 'x1', material: 'bar' })).toEqual([]);
    }
  });

  it('未知類別、結構不對都回報錯誤而不是丟出例外；錯誤帶節點識別碼', () => {
    const issues = checkProjectDetails(details({ nodes: { n7: { kind: 'transform' } as never } }));
    expect(issues).toEqual([expect.objectContaining({ code: 'behavior-kind', nodeId: 'n7' })]);
    for (const raw of [null, [], {}, { ...emptyProjectDetails, version: 3 }, { ...emptyProjectDetails, materials: {} }, { ...emptyProjectDetails, nodes: { a: 5 } }]) {
      expect(checkProjectDetails(raw).length, JSON.stringify(raw)).toBeGreaterThan(0);
    }
  });
});

describe('專案細項檔的輸出與載入', () => {
  it('輸出再載入得到相同內容；載入含 BOM 的檔案也可以', () => {
    const text = exportProjectDetails(details());
    expect(parseProjectDetails(text)).toEqual({ ok: true, details: details() });
    expect(parseProjectDetails('﻿' + text).ok).toBe(true);
    expect(exportProjectDetails(details())).toBe(text); // the same session always writes the same bytes
  });
  it('有問題的檔案整份拒絕並說明原因，不是只載入一部分', () => {
    const bad = JSON.stringify({ ...details(), nodes: { n1: { kind: 'pick', location: '倉', material: 'ghost' } } });
    const result = parseProjectDetails(bad);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors).toHaveLength(2);
    expect(parseProjectDetails('{oops')).toEqual({ ok: false, errors: ['專案細項檔必須是有效的 JSON。'] });
  });
  it('空的細項不需要放進交付包；指向已不在流程裡的節點會被列出', () => {
    expect(isEmptyProjectDetails(emptyProjectDetails)).toBe(true);
    expect(isEmptyProjectDetails(details())).toBe(false);
    expect(orphanNodeIds(details(), new Set(['n1']))).toEqual(['n2']);
  });

  describe('第 2 版：加工操作與可重工對照表（D249）', () => {
    const v2 = (patch: Partial<ProjectDetails> = {}) => details({
      operations: [{ key: 'cast', name: '澆鑄' }, { key: 'draw', name: '拉伸' }],
      rework: [{ material: 'bar', operation: 'cast', reworkable: true }],
      ...patch,
    });

    it('第 1 版的檔案載入後是加工操作與對照表都空的第 2 版，其餘內容原樣保留', () => {
      const v1 = { format: 'composer-project-details', version: 1, materials: details().materials, nodes: details().nodes };
      expect(checkProjectDetails(v1)).toEqual([]);
      const parsed = parseProjectDetails(JSON.stringify(v1));
      expect(parsed.ok && parsed.details).toEqual({ ...v1, version: 2, operations: [], rework: [] });
      expect(upgradeProjectDetails(v1 as never).version).toBe(2);
    });

    it('加工節點要選存在的加工操作與物料型別；操作識別碼重複被指出', () => {
      const node = (operation: string, material = 'bar') => codes(v2({ nodes: { n1: { kind: 'process', material, operation } } }));
      expect(node('cast')).toEqual([]);
      expect(node('')).toEqual(['behavior-operation']);
      expect(node('ghost')).toEqual(['behavior-operation']);
      expect(node('cast', 'ghost')).toEqual(['behavior-material']);
      expect(codes(v2({ operations: [{ key: 'cast', name: 'a' }, { key: 'cast', name: 'b' }], rework: [] }))).toContain('operation-duplicate');
    });

    it('可重工對照表要明確標示可或不可，不採預設；同一格不能宣告兩次，物料與操作要存在', () => {
      const table = (rework: unknown[]) => codes(v2({ rework: rework as never }));
      expect(table([{ material: 'bar', operation: 'draw', reworkable: false }])).toEqual([]);
      expect(table([{ material: 'bar', operation: 'draw' }])).toEqual(['rework-value']);
      expect(table([{ material: 'bar', operation: 'draw', reworkable: 'no' }])).toEqual(['rework-value']);
      expect(table([{ material: 'ghost', operation: 'draw', reworkable: true }])).toEqual(['rework-material']);
      expect(table([{ material: 'bar', operation: 'ghost', reworkable: true }])).toEqual(['rework-operation']);
      expect(table([{ material: 'bar', operation: 'draw', reworkable: true }, { material: 'bar', operation: 'draw', reworkable: false }])).toEqual(['rework-duplicate']);
    });

    it('入庫方向多了回鍋與報廢；第 2 版以上的未知版本仍被拒絕', () => {
      const sink = (direction: string) => codes(v2({ nodes: { n1: { kind: 'sink', direction, location: 'wh.rework', material: 'bar' } as never } }));
      expect(sink('rework')).toEqual([]);
      expect(sink('scrap')).toEqual([]);
      expect(sink('burn')).toEqual(['behavior-direction']);
      expect(codes({ ...v2(), version: 3 })).toEqual(['details-version']);
    });

    it('第 1 版的檔案若帶了第 2 版才有的內容，要指出版本不符，不是悄悄覆蓋成空', () => {
      const base = { format: 'composer-project-details', version: 1, materials: details().materials, nodes: details().nodes };
      expect(codes({ ...base, operations: [{ key: 'cast', name: '澆鑄' }] })).toEqual(['details-version']);
      expect(codes({ ...base, rework: [] })).toEqual(['details-version']);
      expect(codes({ ...base, nodes: { n2: { kind: 'sink', direction: 'rework', location: 'wh.rw', material: 'bar' } } })).toEqual(['details-version']);
      expect(codes({ ...base, nodes: { n2: { kind: 'process', material: 'bar', operation: 'cast' } } })).toEqual(['details-version']);
    });

    it('對照表的訊息用物料與加工的名稱', () => {
      const [message] = checkProjectDetails(v2({ rework: [{ material: 'bar', operation: 'ghost', reworkable: true }] })).map(i => i.message);
      expect(message).toContain('「錫棒」'.replace('錫棒', '錫棒')); // the material is shown by its name
      expect(message).not.toContain('（bar');
    });
  });
});
