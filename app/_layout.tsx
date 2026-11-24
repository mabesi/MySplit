import { logger } from '../utils/logger';
import { Stack, useRouter } from 'expo-router';
import { GroupProvider } from '../context/GroupContext';
import { ConfigProvider } from '../context/ConfigContext';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as NavigationBar from 'expo-navigation-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { Platform, Linking } from 'react-native';
import i18n, { loadSavedLocale } from '../i18n/translations';
import { extractJoinTarget } from '../utils/deepLink';

// Safe native module loader for mobileAds
const getMobileAds = () => {
    if (Platform.OS !== 'web') {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional native module loaded at runtime
            return require('react-native-google-mobile-ads').default;
        } catch {
            return null;
        }
    }
    return null;
};

SplashScreen.preventAutoHideAsync().catch(() => {
    // The splash screen may already be hidden in some development flows.
});

export default function RootLayout() {
    const router = useRouter();
    const [localeReady, setLocaleReady] = useState(false);

    useEffect(() => {
        let cancelled = false;

        loadSavedLocale().finally(() => {
            if (cancelled) return;
            setLocaleReady(true);
            SplashScreen.hideAsync().catch(() => {});
        });

        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        // Initialize Google Mobile Ads only on native platforms where supported
        const mobileAds = getMobileAds();
        if (mobileAds) {
            mobileAds()
                .initialize()
                .then((adapterStatuses: any) => {
                    // AdMob initialized
                })
                .catch((error: any) => {
                    logger.error('❌ AdMob initialization error:', error);
                });
        }

        if (Platform.OS === 'android') {
            NavigationBar.setStyle('dark');
        }
    }, []);

    // Handle deep links
    useEffect(() => {
        const handleDeepLink = (event: { url: string }) => {
            const target = extractJoinTarget(event.url);
            if (!target) return;

            // Both formats land on the home screen with the join field
            // prefilled; the field accepts an invite token or a legacy group id.
            const joinId = target.kind === 'invite' ? target.token : target.groupId;
            router.push({ pathname: '/', params: { joinGroupId: joinId } });
        };

        // Handle initial URL (app opened from link)
        Linking.getInitialURL().then((url) => {
            if (url) {
                handleDeepLink({ url });
            }
        });

        // Handle URL when app is already open
        const subscription = Linking.addEventListener('url', handleDeepLink);

        return () => {
            subscription.remove();
        };
    }, [router]);

    if (!localeReady) return null;

    return (
        <SafeAreaProvider>
            <ErrorBoundary>
                <ConfigProvider>
                    <GroupProvider>
                        <Stack screenOptions={{
                            headerStyle: { backgroundColor: '#35b288' }, // Primary Green
                            headerTintColor: '#fff',
                            headerTitleStyle: { fontWeight: 'bold' },
                        }}>
                            <Stack.Screen name="index" options={{ headerShown: false }} />
                            <Stack.Screen name="group/[id]" options={{ title: i18n.t('groupDetails') }} />
                        </Stack>
                    </GroupProvider>
                </ConfigProvider>
            </ErrorBoundary>
        </SafeAreaProvider>
    );
}
