import { ExpoConfig, ConfigContext } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => ({
    ...config,
    name: "MySplit",
    slug: "mysplit",
    scheme: "mysplit",
    version: "1.0.1",
    orientation: "portrait",
    icon: "./assets/icon.png",
    userInterfaceStyle: "dark",
    ios: {
        supportsTablet: true
    },
    android: {
        package: "com.mabesi.mysplit",
        // versionCode é gerenciado pelo EAS (appVersionSource: remote);
        // deixar aqui gera aviso e um valor que não corresponde ao build.
        // Permissões que nenhuma biblioteca precisa neste app. Sem isso o
        // AndroidManifest herda RECORD_AUDIO/SYSTEM_ALERT_WINDOW de builds
        // antigos e a ficha da Play Store (Data Safety) pede justificativa.
        blockedPermissions: [
            "android.permission.RECORD_AUDIO",
            "android.permission.SYSTEM_ALERT_WINDOW"
        ],
        // App Links: https://apps.mabesi.dev/mysplit/join.html?t=<token> abre o
        // app direto. Requer `apps/.well-known/assetlinks.json` publicado com o
        // fingerprint deste build. pathPrefix limitado a /mysplit/join para não
        // capturar URLs dos outros apps hospedados no mesmo domínio.
        intentFilters: [
            {
                action: "VIEW",
                autoVerify: true,
                data: [
                    {
                        scheme: "https",
                        host: "apps.mabesi.dev",
                        pathPrefix: "/mysplit/join"
                    }
                ],
                category: ["BROWSABLE", "DEFAULT"]
            }
        ],
        adaptiveIcon: {
            foregroundImage: "./assets/adaptive-icon.png",
            backgroundColor: "#0F172A"
        }
    },
    web: {
        favicon: "./assets/favicon.png"
    },
    plugins: [
        "./plugins/withMinifyDisabled",
        "expo-router",
        "expo-font",
        [
            "expo-splash-screen",
            {
                image: "./assets/splash-icon.png",
                resizeMode: "contain",
                backgroundColor: "#2F437B"
            }
        ],
        [
            "react-native-google-mobile-ads",
            {
                androidAppId: process.env.EXPO_PUBLIC_ADMOB_ANDROID_APP_ID || "ca-app-pub-3940256099942544~3347511713",
                iosAppId: process.env.EXPO_PUBLIC_ADMOB_IOS_APP_ID || "ca-app-pub-3940256099942544~1458002511"
            }
        ]
    ],
    extra: {
        router: {},
        eas: {
            projectId: "6700bc3f-20b2-4d7d-8364-a04fdf881a2e"
        }
    }
});
