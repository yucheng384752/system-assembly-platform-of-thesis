// D217: kit.contract.json and manifest.json had no schema. A typo in the contract was only found when the
// assembled system refused to start on site; manifest.json was never checked at all. These tests catch both
// in the repository, and keep the Kit id rule in kit.schema.json equal to the release gate's rule.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { schemas } from '../../../libs/ui-runtime/schema';

const repository = path.resolve(__dirname, '../../..');
const kitsDir = path.join(repository, 'kits');
const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
const errorsOf = (kind: keyof typeof schemas, value: unknown) => (schemas[kind](value) ? [] : schemas[kind].errors ?? []);

const kitFolders = readdirSync(kitsDir, { withFileTypes: true })
  .filter(e => e.isDirectory() && existsSync(path.join(kitsDir, e.name, 'kit.contract.json'))).map(e => e.name).sort();

describe('every Kit in the repository', () => {
  it('has Kits to check, so the loops below cannot pass by finding nothing', () => {
    expect(kitFolders.length).toBeGreaterThanOrEqual(13);
    expect(kitFolders).toContain('platform-core-kit');
  });

  it.each(kitFolders)('%s: kit.contract.json matches the schema and names its own folder', kit => {
    const contract = readJson(path.join(kitsDir, kit, 'kit.contract.json'));
    expect(errorsOf('kitContract', contract)).toEqual([]);
    // The self-check refuses a contract that names another Kit; finding it here is cheaper than on site.
    expect(contract.kit).toBe(kit);
  });

  it.each(kitFolders)('%s: manifest.json matches the schema, names its own folder and points to scripts that exist', kit => {
    const manifest = readJson(path.join(kitsDir, kit, 'manifest.json'));
    expect(errorsOf('kitInstallManifest', manifest)).toEqual([]);
    expect(manifest.kit).toBe(kit);
    for (const script of Object.values(manifest.scripts as Record<string, string>)) expect(existsSync(path.join(kitsDir, kit, script)), script).toBe(true);
  });

  it('the suite manifest and the Kits added by the overlay follow the same id rule as the release gate', () => {
    const suite = readJson(path.join(kitsDir, 'form-analysis.kit-manifest.json'));
    const overlay = readJson(path.join(repository, 'config/kits/overlay.json'));
    expect(errorsOf('kit', suite)).toEqual([]);
    expect(errorsOf('kit', { ...suite, kits: overlay.add })).toEqual([]);
  });
});

const contract = {
  kit: 'inspection-kit',
  provides: { api: [{ capability: 'inspection.list', method: 'GET', path: '/api/inspections' }], db: ['db.inspections.read', { capability: 'db.inspections.write' }] },
  consumes: { api: [], db: ['db.tenants.read'] },
  entryPoints: [{ key: 'inspection.read', label: '查看檢驗紀錄', access: 'read', defaultRoles: ['admin', 'audit'], routes: [{ capability: 'inspection.list', method: 'GET', path: '/api/inspections/{id}' }] }],
  adminRoutes: [{ method: 'DELETE', path: '/api/inspections/{id}' }],
};
type Contract = typeof contract & Record<string, unknown>;
const contractWith = (mutate: (c: Contract) => void) => { const c = structuredClone(contract) as Contract; mutate(c); return schemas.kitContract(c); };

describe('kit.contract.json schema', () => {
  it('accepts a complete contract, with database capabilities written either as a name or as {capability}', () => {
    expect(errorsOf('kitContract', contract)).toEqual([]);
  });

  it('rejects a Kit id without the -kit suffix, because the release gate would refuse the package later', () => {
    expect(contractWith(c => { c.kit = 'inspection'; })).toBe(false);
  });

  it('rejects a misspelled field, because the self-check would read it as "no entry points" and leave every route admin-only', () => {
    expect(contractWith(c => { c.entrypoints = c.entryPoints; delete (c as Partial<Contract>).entryPoints; })).toBe(false);
    expect(contractWith(c => { Object.assign(c.provides, { apis: [] }); })).toBe(false);
  });

  it('rejects an entry point that grants nothing or grants it to nobody', () => {
    expect(contractWith(c => { c.entryPoints[0].routes = []; })).toBe(false);
    expect(contractWith(c => { c.entryPoints[0].defaultRoles = []; })).toBe(false);
    expect(contractWith(c => { c.entryPoints[0].access = 'admin'; })).toBe(false);
  });

  it('rejects keys and roles the permission directory would refuse, so assembly does not fail on a contract that looked valid', () => {
    expect(contractWith(c => { c.entryPoints[0].key = 'inspection-read'; })).toBe(false);
    expect(contractWith(c => { c.entryPoints[0].defaultRoles = ['Admin']; })).toBe(false);
  });

  it('rejects a route the router could never match: lower-case method or a path without the leading slash', () => {
    expect(contractWith(c => { c.entryPoints[0].routes[0].method = 'get'; })).toBe(false);
    expect(contractWith(c => { c.adminRoutes[0].path = 'api/inspections'; })).toBe(false);
    expect(contractWith(c => { c.provides.api[0] = { capability: 'inspection.list', method: 'GET' } as never; })).toBe(false);
  });

  it('requires consumes to list both kinds, so a missing dependency is a visible empty list and not a forgotten key', () => {
    expect(contractWith(c => { delete (c.consumes as Partial<typeof c.consumes>).db; })).toBe(false);
  });
});

const manifest = { kit: 'inspection-kit', displayName: '檢驗紀錄', installOrder: 45, requires: ['python'], runtimeEnv: ['INSPECTION_LIMIT'], scripts: { windows: 'install.ps1', linux: 'install.sh' } };
type Manifest = typeof manifest & Record<string, unknown>;
const manifestWith = (mutate: (m: Manifest) => void) => { const m = structuredClone(manifest) as Manifest; mutate(m); return schemas.kitInstallManifest(m); };

describe('manifest.json schema', () => {
  it('accepts a complete manifest', () => {
    expect(errorsOf('kitInstallManifest', manifest)).toEqual([]);
  });

  it('rejects a value in runtimeEnv, because the file is copied into every package and a secret must never be written there', () => {
    expect(manifestWith(m => { m.runtimeEnv = ['INSPECTION_TOKEN=abc123']; })).toBe(false);
    expect(manifestWith(m => { m.runtimeEnv = ['inspection_limit']; })).toBe(false);
  });

  it('rejects swapped install scripts, because Windows would be told to run a shell script', () => {
    expect(manifestWith(m => { m.scripts = { windows: 'install.sh', linux: 'install.ps1' }; })).toBe(false);
    expect(manifestWith(m => { m.scripts.linux = '../other-kit/install.sh'; })).toBe(false);
  });

  it('rejects a missing or non-numeric install order and a Kit id without the suffix', () => {
    expect(manifestWith(m => { delete (m as Partial<Manifest>).installOrder; })).toBe(false);
    expect(manifestWith(m => { (m as Record<string, unknown>).installOrder = '45'; })).toBe(false);
    expect(manifestWith(m => { m.kit = 'inspection'; })).toBe(false);
  });
});

describe('kit.schema.json Kit id', () => {
  it('rejects an id without the -kit suffix, matching the release gate (D217)', () => {
    const entry = { id: 'inspection', displayName: '檢驗', category: 'quality', businessCapability: '檢驗紀錄', dependencies: [] };
    expect(schemas.kit({ manifestVersion: '0.1.0', name: 'mock', kits: [entry] })).toBe(false);
    expect(schemas.kit({ manifestVersion: '0.1.0', name: 'mock', kits: [{ ...entry, id: 'inspection-kit' }] })).toBe(true);
  });
});
