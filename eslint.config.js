import globals from 'globals'
import { stripTypeScriptTypes } from 'node:module'

export default [
  { ignores: ['dist/**', 'src-tauri/**'] },
  {
    files: ['src/**/*.ts'],
    processor: {
      preprocess(source) {
        return [{ text: stripTypeScriptTypes(source), filename: 'typescript.js' }]
      },
      postprocess(messages) {
        return messages.flat()
      },
    },
  },
  {
    files: ['**/*.js'],
    rules: {
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-constant-binary-expression': 'error',
      'no-undef': 'error',
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
    },
  },
  {
    files: ['src/**/*.js'],
    languageOptions: { globals: globals.browser },
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'setTimeout', message: 'Use the autosave scheduler or a browser lifecycle event.' },
        { name: 'setInterval', message: 'Use a browser lifecycle event instead of polling product state.' },
      ],
    },
  },
  {
    files: ['scripts/**/*.js', 'test/**/*.js', '*.config.js'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ['src/anchors.js', 'src/{ink-strokes,pdf-geometry,pdf-margins,pdf-semantics}.ts/*.js'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: ['./main.js', './drawing.js', './library.js'],
      }],
    },
  },
  {
    files: ['src/autosave.ts/*.js'],
    rules: { 'no-restricted-globals': 'off' },
  },
]
