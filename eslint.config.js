// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const globals = require('globals');

module.exports = defineConfig([
    expoConfig,
    {
        ignores: ['dist/*', 'android/*', 'ios/*', '.expo/*', 'coverage/*'],
    },
    {
        // Scripts operacionais rodam no Node (process, console), não no RN.
        files: ['scripts/**/*.ts'],
        languageOptions: {
            globals: { ...globals.node },
        },
        rules: {
            // O resolver de imports do eslint não entende os exports map do
            // firebase-admin v14 (subpaths /app e /firestore). O TypeScript
            // resolve normalmente, então só os avisos do plugin são desligados.
            'import/no-unresolved': 'off',
            'import/namespace': 'off',
            'import/no-duplicates': 'off',
        },
    },
    {
        // Testes e configuração do Jest declaram os globais do runner.
        files: [
            '**/__tests__/**/*.{ts,tsx}',
            'tests/**/*.js',
            'jest.setup.js',
            'jest.config.js',
        ],
        languageOptions: {
            globals: { ...globals.jest, ...globals.node },
        },
        rules: {
            // Em testes usamos require() de propósito para reimportar módulos
            // com outro valor de __DEV__.
            '@typescript-eslint/no-require-imports': 'off',
        },
    },
]);
