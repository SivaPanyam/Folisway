import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parsePreferences, validateTheme } from '../src/preferences.ts'

test('invalid stored preferences recover independently from valid values', () => {
  const result = parsePreferences({ theme: 'invalid', size: 23, typography: { profile: 'research', spacing: 'invalid', pageMotion: true } })
  assert.equal(result.theme, 'ivory')
  assert.equal(result.size, 23)
  assert.deepEqual(result.typography, { profile: 'research', spacing: 'normal', indent: false, pageMotion: true })
})

test('custom themes require a supported face, valid colors and readable contrast', () => {
  const theme = { paper: '#fffefa', ink: '#315b49', font: 'sans' }
  assert.deepEqual(validateTheme(theme), theme)
  assert.throws(() => validateTheme({ ...theme, ink: '#eeeeee' }), /contrast/)
  assert.throws(() => validateTheme({ ...theme, paper: ['#fffefa'] }), /valid colors/)
  assert.throws(() => validateTheme({ ...theme, font: 'unknown' }), /supported font/)
})
