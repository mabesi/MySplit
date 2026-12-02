import AsyncStorage from '@react-native-async-storage/async-storage';
import { ConfigService } from '../ConfigService';

const CACHE_KEY = 'remote_app_config_v1';
const remoteConfig = { realAds: true, launched: '2026-01-01', updated: '2026-02-01' };

const originalFetch = global.fetch;

function mockFetch(impl: (...args: any[]) => Promise<any>) {
    global.fetch = jest.fn(impl) as unknown as typeof fetch;
}

describe('ConfigService', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
    });

    afterAll(() => {
        global.fetch = originalFetch;
        jest.useRealTimers();
    });

    it('retorna e guarda a config remota', async () => {
        mockFetch(async () => ({ ok: true, json: async () => ({ mysplit: remoteConfig }) }));

        await expect(ConfigService.fetchConfig()).resolves.toEqual(remoteConfig);
        expect(JSON.parse((await AsyncStorage.getItem(CACHE_KEY)) as string)).toEqual(remoteConfig);
    });

    it('usa o cache quando a rede falha', async () => {
        mockFetch(async () => ({ ok: true, json: async () => ({ mysplit: remoteConfig }) }));
        await ConfigService.fetchConfig();

        mockFetch(async () => {
            throw new Error('offline');
        });

        await expect(ConfigService.fetchConfig()).resolves.toEqual(remoteConfig);
    });

    it('usa o cache quando a resposta não é ok', async () => {
        mockFetch(async () => ({ ok: true, json: async () => ({ mysplit: remoteConfig }) }));
        await ConfigService.fetchConfig();

        mockFetch(async () => ({ ok: false, status: 503, json: async () => ({}) }));

        await expect(ConfigService.fetchConfig()).resolves.toEqual(remoteConfig);
    });

    it('ignora payload inválido e usa o cache', async () => {
        mockFetch(async () => ({ ok: true, json: async () => ({ mysplit: remoteConfig }) }));
        await ConfigService.fetchConfig();

        mockFetch(async () => ({ ok: true, json: async () => ({ mysplit: { realAds: 'yes' } }) }));

        await expect(ConfigService.fetchConfig()).resolves.toEqual(remoteConfig);
    });

    it('retorna null sem cache e sem rede', async () => {
        mockFetch(async () => {
            throw new Error('offline');
        });

        await expect(ConfigService.fetchConfig()).resolves.toBeNull();
    });

    it('aborta e cai no cache depois de 5s', async () => {
        mockFetch(async () => ({ ok: true, json: async () => ({ mysplit: remoteConfig }) }));
        await ConfigService.fetchConfig();

        jest.useFakeTimers();
        mockFetch((_url: string, init: any) => new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(new Error('Aborted')));
        }));

        const pending = ConfigService.fetchConfig();
        await jest.advanceTimersByTimeAsync(5000);

        await expect(pending).resolves.toEqual(remoteConfig);
        jest.useRealTimers();
    });
});
