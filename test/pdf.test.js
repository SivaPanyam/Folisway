import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePdfText, reconstructPage } from '../src/pdf-geometry.js';
import { markRepeatedMargins } from '../src/pdf-margins.js';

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

test('finishes both prose columns before visiting a separated equation or table band', () => {
  const body = Array.from({ length: 10 }, (_, index) => [
    run(`Left ${index + 1}`, 40, 64 + index * 15, 165),
    run(`Right ${index + 1}`, 326, 64 + index * 15, 160),
  ]).flat();
  const equation = run('Equation below the columns', 42, 290, 125);
  const equationPage = reconstructPage([...body, equation], 1, 600);
  assert.deepEqual(equationPage.map(({ text }) => text), [
    Array.from({ length: 10 }, (_, index) => `Left ${index + 1}`).join(' '),
    Array.from({ length: 10 }, (_, index) => `Right ${index + 1}`).join(' '),
    equation.raw,
  ]);

  const table = Array.from({ length: 5 }, (_, row) => [
    run(`Station ${row + 1}`, 44, 280 + row * 20, 47),
    run(`Elevation ${row + 1}`, 220, 280 + row * 20, 72),
    run(`Samples ${row + 1}`, 393, 280 + row * 20, 59),
  ]).flat();
  const tablePage = reconstructPage([...body, ...table], 2, 600);
  assert.deepEqual(tablePage.slice(2).map(({ text }) => text), Array.from({ length: 5 }, (_, row) => `Station ${row + 1} Elevation ${row + 1} Samples ${row + 1}`));
  assert.deepEqual(tablePage.slice(2).flatMap(({ source }) => source.runs), table);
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

function reconstructFixture(pages, layout) {
  const pageProperties = Array.from({ length: pages }, (_, index) => ({ page: index + 1, width: 600, height: 780 + index * 20 }));
  const blocks = pageProperties.flatMap(({ page, width, height }) => reconstructPage(layout(page, height), page, width));
  return { blocks, marked: markRepeatedMargins(blocks, pageProperties) };
}

test('marks stable running titles and sequential page numbers without changing the source blocks', () => {
  const { blocks, marked } = reconstructFixture(5, (page, height) => [
    run(page === 3 ? 'FIELD   NOTES' : 'Field notes', 40, 36, 90),
    run('Repeated body text', 40, 410, 300),
    run(`Page ${page + 7} of 99`, 515, height - 27, 65),
  ]);
  assert.deepEqual(marked.map(({ id, text, source }) => ({ id, text, source })), blocks.map(({ id, text, source }) => ({ id, text, source })));
  for (const block of marked) {
    if (block.text === 'Repeated body text') assert.equal(block.repeatedMargin, undefined);
    else if (block.text.startsWith('Page')) assert.deepEqual(block.repeatedMargin, { kind: 'footer', match: 'page-number', occurrences: 5 });
    else assert.deepEqual(block.repeatedMargin, { kind: 'header', match: 'text', occurrences: 5 });
  }
});

test('identifies alternating running titles and Roman front-matter numbering', () => {
  const roman = ['ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix'];
  const { marked } = reconstructFixture(8, (page, height) => [
    run(page % 2 ? 'Field guide' : 'Regional chapters', page % 2 ? 40 : 435, 32, 120),
    run(`A separate passage on page ${page}`, 40, 400, 300),
    run(roman[page - 1], 280, height - 30, 35),
  ]);
  assert.equal(marked.filter((block) => block.repeatedMargin?.kind === 'header').length, 8);
  for (const block of marked.filter((block) => block.repeatedMargin?.kind === 'footer')) {
    assert.deepEqual(block.repeatedMargin, { kind: 'footer', match: 'page-number', occurrences: 8 });
  }
  assert.equal(marked.filter((block) => block.repeatedMargin?.kind === 'footer').length, 8);
});

test('leaves sparse pages and position-inconsistent matching margin text visible', () => {
  const { marked } = reconstructFixture(4, (page) => [
    run('Same words', 45, 11 + page * 19, 90, 8),
    run('Independent body paragraph', 50, 400, 200),
  ]);
  assert.equal(marked.some((block) => block.repeatedMargin), false);
  const sparse = reconstructFixture(8, () => [run('Only writing on the page', 40, 40, 190)]);
  assert.equal(sparse.marked.some((block) => block.repeatedMargin), false);
  const two = reconstructFixture(2, () => [run('Short appendix', 80, 20, 60), run('Body', 80, 220, 60)]);
  assert.strictEqual(two.marked, two.blocks);
});
