import globals from 'globals'

export default [
  { ignores: ['dist/**', 'src-tauri/**'] },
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
    files: ['src/{anchors,ink-strokes,pdf-geometry,pdf-margins,pdf-semantics}.js'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: ['./main.js', './drawing.js', './library.js'],
      }],
    },
  },
]
