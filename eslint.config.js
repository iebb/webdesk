import js from '@eslint/js';
import globals from 'globals';

const rules = {
  ...js.configs.recommended.rules,
  'no-empty': ['error', { allowEmptyCatch: true }],
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
  'no-control-regex': 'off',
  'no-cond-assign': ['error', 'except-parens'],
  'no-var': 'error',
  'prefer-const': ['error', { destructuring: 'all' }],
  // A file this long usually holds more than one job: split it. Translations, tests and vendored code are exempt.
  'max-lines': ['error', { max: 320, skipBlankLines: true, skipComments: true }],
  eqeqeq: ['error', 'always', { null: 'ignore' }],
};
export default [
  { ignores: ['node_modules/', 'data/', '**/vendor/', 'dev/'] },
  { files: ['**/*.js'], languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: globals.node }, rules },
  { files: ['public/**/*.js', 'plugins/*/public/**/*.js'], ignores: ['**/*.test.js'], languageOptions: { globals: { ...Object.fromEntries(Object.keys(globals.node).map((k) => [k, 'off'])), ...globals.browser } } },
  { files: ['**/i18n/*.js', '**/*.test.js'], rules: { 'max-lines': 'off' } },
];
