'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {createHash} = require('node:crypto');
const path = require('node:path');
const {readLayout} = require('../../scripts/practice-waveform.cjs');
const {audioDigest} = require('../../scripts/practice-import.cjs');

function wave(padding) {
  const data = 44 + padding + padding % 2;
  const bytes = Buffer.alloc(data + 8 + 160);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('JUNK', 36);
  bytes.writeUInt32LE(padding, 40);
  bytes.write('data', data);
  bytes.writeUInt32LE(160, data + 4);
  return bytes;
}

test('WAV 头一次读取，跨越预读边界及带奇数长度元数据时仍按 RIFF 边界寻址', async () => {
  for (const padding of [0, 75, 77, 81, 4097]) {
    const bytes = wave(padding);
    const reads = [];
    const file = {
      read(buffer, offset, length, position) {
        reads.push({length, position});
        return {bytesRead: bytes.copy(buffer, offset, position, position + length)};
      },
    };
    const layout = await readLayout(file, bytes.length);
    assert.equal(layout.start, bytes.length - 160);
    assert.equal(layout.frames, 80);
    assert.equal(layout.sampleRate, 8000);
    assert.equal(reads.length, padding <= 75 ? 1 : 2);
    assert.ok(reads.every(read => read.length <= 128));
    await assert.rejects(readLayout(file, bytes.length - 1), /不完整/);
  }
});

test('音轨内容复核读取末尾，文件大小不变也能发现变化，并支持取消', async t => {
  const root = path.resolve(__dirname, '../../.local/audit/import');
  await fs.mkdir(root, {recursive: true});
  const dir = await fs.mkdtemp(path.join(root, 'audio-io-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true, maxRetries: 4}));
  const file = path.join(dir, 'track.wav');
  const bytes = Buffer.alloc(1024 * 1024 + 1);
  await fs.writeFile(file, bytes);
  const before = await audioDigest(file);
  assert.equal(before, createHash('sha256').update(bytes).digest('hex'));
  bytes[bytes.length - 1]++;
  await fs.writeFile(file, bytes);
  assert.notEqual(await audioDigest(file), before);
  await assert.rejects(audioDigest(file, AbortSignal.abort()), {name:'AbortError'});
});
