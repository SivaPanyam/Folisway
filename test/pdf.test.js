import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePdfText, reconstructPage } from '../src/pdf-geometry.js';

const run = (raw, x, y, width, height = 10, direction = 'ltr') => ({ raw, x, y, width, height, direction });

test('normalizes PDF ligatures and spacing without flattening mathematical symbols', () => {
  assert.equal(normalizePdfText('Caf\u0065\u0301\u00A0o\uFB03ce\u00ADwork x²'), 'Café officework x²');
});

test('rebuilds lines, uses relative heading size, and retains source runs', () => {
  const runs = [
    run('Research notes', 40, 20, 130, 18),
    run('A short', 40, 60, 34), run('summary', 79, 60, 41),
    run('across two lines.', 40, 73, 78),
    run('Second paragraph.', 40, 109, 87),
  ];
  const blocks = reconstructPage(runs.toReversed(), 2, 600);
  assert.deepEqual(blocks.map(({ kind, text }) => [kind, text]), [
    ['heading', 'Research notes'], ['paragraph', 'A short summary across two lines.'], ['paragraph', 'Second paragraph.'],
  ]);
  assert.deepEqual(blocks[1].source.runs, runs.slice(1, 4));
  assert.equal(blocks[1].id, 'page-2-block-2');
});

test('uses sustained gutters for reading order and respects spanning headings', () => {
  const runs = [
    run('Field observations', 40, 20, 470, 18),
    run('Left one', 40, 60, 155), run('Right one', 315, 60, 150),
    run('left two', 40, 74, 160), run('right two', 315, 74, 150),
    run('left three', 40, 88, 158), run('right three', 315, 88, 180),
    run('Summary across both columns', 40, 118, 520, 17),
  ];
  const blocks = reconstructPage(runs, 1, 600);
  assert.deepEqual(blocks.map(({ text }) => text), [
    'Field observations', 'Left one left two left three', 'Right one right two right three', 'Summary across both columns',
  ]);
});

test('preserves intentional hyphens and reconstructs soft-hyphen words', () => {
  const blocks = reconstructPage([
    run('a deter\u00AD', 40, 30, 47), run('ministic well-', 40, 44, 68), run('known system', 40, 58, 65),
  ], 1, 600);
  assert.equal(blocks[0].text, 'a deterministic well-known system');
  assert.equal(blocks[0].source.runs[0].raw, 'a deter\u00AD');
});

test('removes coincident duplicate text and orders adjacent RTL runs', () => {
  const original = run('مرحبا', 100, 20, 40, 10, 'rtl');
  const blocks = reconstructPage([original, run('بكم', 60, 20, 30, 10, 'rtl'), { ...original }], 1, 600);
  assert.equal(blocks[0].text, 'مرحبا بكم');
  assert.equal(blocks[0].source.runs.length, 2);
});

test('keeps blank and unextractable pages in the editable reading order', () => {
  const [block] = reconstructPage([run(' ', 20, 20, 5)], 3, 600);
  assert.equal(block.id, 'page-3-original');
  assert.equal(block.page, 3);
  assert.equal(block.kind, 'fallback');
});
