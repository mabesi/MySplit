import AsyncStorage from '@react-native-async-storage/async-storage';
import { logger } from '../utils/logger';

export interface AppConfig {
    realAds: boolean;
    launched: string;
    updated: string;
}

interface RemoteConfig {
    mysplit: AppConfig;
    // other apps...
}

const BASE_URL = process.env.EXPO_PUBLIC_BASE_URL || 'https://mabesi.github.io/apps';
const CONFIG_URL = `${BASE_URL}/appconfig.json`;

// A hung request must not leave the provider "loading" forever.
const FETCH_TIMEOUT_MS = 5000;
const CACHE_KEY = 'remote_app_config_v1';

function isAppConfig(value: unknown): value is AppConfig {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Partial<AppConfig>;
    return typeof candidate.realAds === 'boolean' &&
        typeof candidate.launched === 'string' &&
        typeof candidate.updated === 'string';
}

async function readCachedConfig(): Promise<AppConfig | null> {
    try {
        const raw = await AsyncStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return isAppConfig(parsed) ? parsed : null;
    } catch (error) {
        logger.warn('[Config] Could not read cached config:', error);
        return null;
    }
}

async function writeCachedConfig(config: AppConfig): Promise<void> {
    try {
        await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(config));
    } catch (error) {
        logger.warn('[Config] Could not cache config:', error);
    }
}

export const ConfigService = {
    /**
     * Reads the remote config. On any failure (offline, timeout, HTTP error or
     * malformed payload) falls back to the last successful copy stored on the
     * device, so `realAds` does not silently flip to test ads after a bad
     * network start. Returns null when there is no cache yet.
     */
    fetchConfig: async (): Promise<AppConfig | null> => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

        try {
            const response = await fetch(CONFIG_URL, { signal: controller.signal });
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const data = (await response.json()) as RemoteConfig;
            const config = data?.mysplit;
            if (!isAppConfig(config)) {
                throw new Error('Malformed app config');
            }

            await writeCachedConfig(config);
            return config;
        } catch (error) {
            logger.warn('[Config] Failed to fetch app config, using cache:', error);
            return readCachedConfig();
        } finally {
            clearTimeout(timer);
        }
    }
};
