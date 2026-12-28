import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { CAST } from '../src/cast.js';
import { CREDITS } from '../src/photo-credits.js';

const photosDir = new URL('../src/photos/', import.meta.url);
const sources = JSON.parse(readFileSync(new URL('../scripts/photos.json', import.meta.url), 'utf8'));
const photos = readdirSync(photosDir).filter(name => name.endsWith('.webp'));

test('every local cast portrait is mapped to a real cast entry with reusable license and attribution', () => {
  for (const filename of photos) {
    const id = filename.slice(0, -5);
    assert.ok(CAST[id], `unknown cast id: ${id}`);
    assert.ok(sources[id]?.file, `missing build source: ${id}`);
    const credit = CREDITS[id];
    assert.ok(credit, `missing credit: ${id}`);
    assert.match(credit.license, /^(CC0|CC BY(-SA)? \d|Public domain|GODL-India)/);
    assert.ok(credit.by && credit.page && credit.src, `incomplete credit: ${id}`);
    const image = readFileSync(new URL(filename, photosDir));
    assert.equal(image.toString('ascii', 0, 4), 'RIFF', filename);
    assert.equal(image.toString('ascii', 8, 12), 'WEBP', filename);
  }
});

test('photo source manifest and public credits stay in sync', () => {
  assert.deepEqual(Object.keys(sources).sort(), Object.keys(CREDITS).sort());
  for (const [id, source] of Object.entries(sources)) {
    assert.ok(CAST[id], `unknown source cast id: ${id}`);
    if (source.credit) assert.deepEqual(source.credit, CREDITS[id], id);
  }
});
