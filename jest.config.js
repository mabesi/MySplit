/**
 * Jest configuration for MySplit.
 *
 * Preset `jest-expo` carrega os mocks nativos do Expo (expo-modules-core,
 * react-native, expo-localization). O setup abaixo adiciona o mock oficial do
 * AsyncStorage, sem o qual qualquer teste que importe `LocalGroupStore` ou
 * `OperationQueue` falha na inicialização.
 */
module.exports = {
    preset: 'jest-expo',
    setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
    testMatch: ['<rootDir>/**/__tests__/**/*.test.{ts,tsx}'],
    moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],

    // Cobertura visível para todo o código de aplicação, para enxergar o buraco
    // atual. O limiar global (80%) entra na Etapa 1; por enquanto só os módulos
    // efetivamente cobertos exigem nota, para a Etapa 0 validar a infraestrutura.
    collectCoverageFrom: [
        'utils/**/*.ts',
        'services/**/*.ts',
        'hooks/**/*.ts',
        'context/**/*.tsx',
        'components/**/*.tsx',
        'app/**/*.tsx',
        '!**/*.d.ts',
    ],
    coverageReporters: ['text-summary', 'lcov'],
    coverageThreshold: {
        // Cada arquivo de utils precisa manter a nota. Branches ficam em 70
        // porque alguns caminhos (ex.: resolvedOptions devolvendo não-número)
        // não são alcançáveis sem mocks artificiais.
        './utils/*.ts': {
            statements: 90,
            branches: 70,
            functions: 90,
            lines: 90,
        },
        './utils/number.ts': {
            statements: 90,
            branches: 85,
            functions: 100,
            lines: 90,
        },
    },
};
