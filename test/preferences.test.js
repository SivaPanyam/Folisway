import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateTheme } from '../src/preferences.js'

test('custom themes require a supported face, valid colors and readable contrast', () => {
  const theme = { paper: '#fffefa', ink: '#315b49', font: 'sans' }
  assert.deepEqual(validateTheme(theme), theme)
  assert.throws(() => validateTheme({ ...theme, ink: '#eeeeee' }), /contrast/)
  assert.throws(() => validateTheme({ ...theme, paper: ['#fffefa'] }), /valid colors/)
  assert.throws(() => validateTheme({ ...theme, font: 'unknown' }), /supported font/)
})
