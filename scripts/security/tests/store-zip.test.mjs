// @ts-check
// readStoreZip must refuse archives whose local headers disagree with the central directory: other unzip tools read the
// local header, so a mismatch would let the signed bytes and the installed bytes differ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { readStoreZip } from '../lib.mjs';

/** Same layout as apps/composer-gui/src/zip.ts createZip, for one entry. @param {string} path @param {string} text */
function storeZip(path, text) {
  const name = Buffer.from(path, 'utf8'); const data = Buffer.from(text, 'utf8'); const crc = crc32(data);
  const local = Buffer.alloc(30 + name.length + data.length);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8);
  local.writeUInt16LE(0, 10); local.writeUInt16LE(33, 12); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
  name.copy(local, 30); data.copy(local, 30 + name.length);
  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(0, 10); central.writeUInt16LE(0, 12); central.writeUInt16LE(33, 14); central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42); name.copy(central, 46);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(local.length, 16);
  return { bytes: Buffer.concat([local, central, end]), centralAt: local.length };
}
const zip = () => storeZip('a.json', '{"ok":1}');
/** @param {(b: Buffer, centralAt: number) => void} change */
const tampered = change => { const { bytes, centralAt } = zip(); change(bytes, centralAt); return new Uint8Array(bytes); };

test('a well-formed store-only archive is read', () => {
  const files = readStoreZip(new Uint8Array(zip().bytes));
  assert.equal(new TextDecoder().decode(files.get('a.json')), '{"ok":1}');
});

test('local header must match the central directory field by field', () => {
  const cases = /** @type {[string, (b: Buffer) => void][]} */ ([
    ['name', b => { b[30] = 'b'.charCodeAt(0); }],
    ['flags', b => b.writeUInt16LE(0, 6)],
    ['method', b => b.writeUInt16LE(8, 8)],
    ['crc', b => b.writeUInt32LE(0, 14)],
    ['compressed size', b => b.writeUInt32LE(3, 18)],
    ['uncompressed size', b => b.writeUInt32LE(3, 22)],
    ['name length', b => b.writeUInt16LE(5, 26)],
  ]);
  for (const [field, change] of cases) {
    assert.throws(() => readStoreZip(tampered(change)), /檔頭與中央目錄不一致/, field);
  }
});

test('flags other than UTF-8 names, and differing sizes, are refused in the central directory', () => {
  assert.throws(() => readStoreZip(tampered((b, c) => { b.writeUInt16LE(0x0808, 6); b.writeUInt16LE(0x0808, c + 8); })), /不支援的旗標/);
  assert.throws(() => readStoreZip(tampered((b, c) => b.writeUInt32LE(99, c + 24))), /大小紀錄不一致/);
});

test('entry data may not reach into the central directory or past the file', () => {
  // Local extra length pushes the data start into the central directory while every recorded field still agrees.
  assert.throws(() => readStoreZip(tampered(b => b.writeUInt16LE(20, 28))), /超出檔案範圍/);
  // Local header offset pointing into the central directory.
  assert.throws(() => readStoreZip(tampered((b, c) => b.writeUInt32LE(c, c + 42))), /檔頭損毀/);
  // Central name length running past the end of the archive.
  assert.throws(() => readStoreZip(tampered((b, c) => b.writeUInt16LE(0xffff, c + 28))), /中央目錄項目損毀/);
});
