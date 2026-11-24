/**
 * Setup global dos testes.
 *
 * AsyncStorage: usamos o mock oficial do pacote. Ele mantém um Map em memória e
 * implementa a API completa (getItem/setItem/removeItem/multiGet...), então os
 * testes de serviço exercitam o código real de serialização.
 */
jest.mock('@react-native-async-storage/async-storage', () =>
    require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);
