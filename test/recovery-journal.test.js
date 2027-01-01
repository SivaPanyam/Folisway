import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clearRecovery, readRecovery, recoveryDisposition, writeRecovery } from '../src/recovery-journal.ts'

const draft = { documentId: 'first', revision: 3, token: 'write-a', blocks: [{ id: 'one', kind: 'paragraph', text: 'Draft' }], annotations: [] }

function memoryStorage() {
  const values = new Map()
  return {
    get length() { return values.size },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
}

test('durable recovery survives reopening and clears only its own editor slot', () => {
  const storage = memoryStorage()
  writeRecovery(storage, 'tab-a', draft)
  writeRecovery(storage, 'tab-b', { ...draft, revision: 4 })
  assert.deepEqual(readRecovery(storage, 'first')[0], { slot: 'tab-a', entry: draft })
  clearRecovery(storage, 'tab-a')
  assert.deepEqual(readRecovery(storage, 'first').map(item => item.slot), ['tab-b'])
})

test('a matching transaction receipt distinguishes an interrupted cleanup from conflicts', () => {
  assert.equal(recoveryDisposition(draft, 3), 'apply')
  assert.equal(recoveryDisposition(draft, 4, 'write-a'), 'apply')
  assert.equal(recoveryDisposition(draft, 4, 'other-write'), 'copy')
  assert.equal(recoveryDisposition(draft, 5, 'write-a'), 'copy')
})

test('invalid journals are ignored and quota errors reach the caller', () => {
  const storage = memoryStorage()
  storage.setItem('folisway.recovery.v1:invalid', '{')
  assert.deepEqual(readRecovery(storage), [])
  storage.setItem = () => { throw new DOMException('Storage quota', 'QuotaExceededError') }
  assert.throws(() => writeRecovery(storage, 'tab-a', draft), { name: 'QuotaExceededError' })
})
