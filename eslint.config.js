import rulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  { ignores: ['dist/**', 'node_modules/**'] },
  rulesPlugin.configs['flat/recommended'],
];
