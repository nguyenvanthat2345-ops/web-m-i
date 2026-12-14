import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: [
      'dist/**/*',
      'dev-dist/**/*',
      'node_modules/**/*',
      'src/**/*',
      'bridge-worker/**/*',
      'desktop-admin/**/*',
      'public/**/*',
      '.playwright-cli/**/*',
      '*.ts',
      '*.tsx',
      '*.js',
    ],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
