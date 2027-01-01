import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAutosave } from '../src/autosave.ts'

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
