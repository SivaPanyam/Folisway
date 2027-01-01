import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAutosave } from '../src/autosave.ts'

for (const duration of [60_000, 600_000]) {
  test('continuous typing commits by each two-second deadline for ' + duration + ' ms', async ({ mock }) => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const commits = []
    const engine = createAutosave({ commit: blocks => commits.push({ time: Date.now(), blocks }), onState() {} })
    for (let elapsed = 0; elapsed < duration; elapsed += 100) {
      engine.queue({ id: 'block', text: String(elapsed) })
      mock.timers.tick(100)
      await Promise.resolve()
      await Promise.resolve()
    }
    assert.equal(commits.length, duration / 2000)
    assert.ok(commits.every(({ time }, index) => time === (index + 1) * 2000))
    assert.equal(commits.at(-1).blocks[0].text, String(duration - 100))
    assert.equal(engine.hasChanges(), false)
  })
}

test('idle debounce stays at 350 ms and saves across blocks in one batch', async ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const commits = []
  const engine = createAutosave({ commit: blocks => commits.push(blocks), onState() {} })
  engine.queue({ id: 'a', text: 'first' })
  mock.timers.tick(349)
  assert.equal(commits.length, 0)
  engine.queue({ id: 'b', text: 'second' })
  mock.timers.tick(350)
  await Promise.resolve()
  assert.deepEqual(commits[0].map(block => block.id), ['a', 'b'])
})

test('a deadline during a write never overlaps commits and retains queued edits', async ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  let release
  const commits = []
  const engine = createAutosave({
    commit: blocks => {
      commits.push(blocks)
      if (commits.length === 1) return new Promise(resolve => { release = resolve })
    },
    onState() {},
  })
  engine.queue({ id: 'block', text: 'before' })
  mock.timers.tick(350)
  await Promise.resolve()
  engine.queue({ id: 'block', text: 'during' })
  mock.timers.tick(2000)
  assert.equal(commits.length, 1)
  assert.deepEqual(engine.dirtyBlocks(), [{ id: 'block', text: 'during' }])
  release()
  await engine.flush()
  assert.equal(commits.length, 2)
  assert.equal(commits[1][0].text, 'during')
})

test('dirty blocks coalesce and a failed batch retains newer edits for retry', async () => {
  let rejectWrite
  const calls = []
  const engine = createAutosave({
    commit: blocks => {
      calls.push(blocks)
      if (calls.length === 1) return new Promise((_resolve, reject) => { rejectWrite = reject })
    },
    onState() {},
  })
  engine.queue({ id: 'a', text: 'first' })
  engine.queue({ id: 'a', text: 'second' })
  engine.queue({ id: 'b', text: 'other' })
  const failing = engine.flush()
  await Promise.resolve()
  engine.queue({ id: 'a', text: 'latest' })
  rejectWrite(new Error('quota'))
  await assert.rejects(failing, /quota/)
  assert.equal(engine.hasChanges(), true)
  await engine.flush()
  assert.deepEqual(calls.map(batch => batch.map(block => block.text)), [['second', 'other'], ['latest', 'other']])
  assert.equal(engine.hasChanges(), false)
})

test('a transient abort retries once and stops if the retry also fails', async ({ mock }) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  let attempts = 0
  const engine = createAutosave({
    commit() {
      attempts++
      throw new DOMException('Transaction aborted', 'AbortError')
    },
    onState() {},
  })
  engine.queue({ id: 'a' })
  await assert.rejects(engine.flush(), { name: 'AbortError' })
  mock.timers.tick(900)
  await Promise.resolve()
  await Promise.resolve()
  mock.timers.tick(10_000)
  assert.equal(attempts, 2)
  assert.equal(engine.hasChanges(), true)
})
