import React, { useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Linking, Alert } from 'react-native';
import { useRouter, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import i18n from '../i18n/translations';
import { ScreenWrapper } from '../components/ScreenWrapper';
import { useRewardedAd } from '../hooks/useRewardedAd';
import { useConfig } from '../context/ConfigContext';

export default function DonateScreen() {
    const router = useRouter();
    const { realAds } = useConfig();
    const { loaded, rewardReceived, showAd, resetReward } = useRewardedAd();

    const handleDonate = () => {
        Linking.openURL(`${process.env.EXPO_PUBLIC_BASE_URL}/donate`);
    };

    const handleWatchAd = () => {
        if (loaded) {
            showAd();
        } else {
            // Fallback: if ad didn't load, still show thank you message
            Alert.alert(
                i18n.t('success'),
                `${i18n.t('adThankYou')}\n\n${i18n.t('adNotLoaded')}`,
                [{ text: i18n.t('ok') }]
            );
        }
    };

    useEffect(() => {
        if (rewardReceived) {
            Alert.alert(
                i18n.t('success'),
                i18n.t('adThankYou'),
                [{
                    text: i18n.t('ok'),
                    onPress: () => {
                        // Reset reward state after user dismisses alert
                        if (resetReward) resetReward();
                    }
                }]
            );
        }
    }, [rewardReceived, resetReward]);

    return (
        <ScreenWrapper>
            <Stack.Screen options={{ headerShown: false }} />

            {/* Custom Header */}
            <View style={styles.header}>
                <TouchableOpacity
                    onPress={() => router.back()}
                    style={styles.backButton}
                    accessibilityRole="button"
                    accessibilityLabel={i18n.t('back')}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                    <Ionicons name="arrow-back" size={24} color="#F8FAFC" />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>{i18n.t('donate')}</Text>
                <View style={{ width: 40 }} />
            </View>

            <View style={styles.content}>
                <View style={styles.iconContainer}>
                    <Ionicons name="heart" size={80} color="#F43F5E" />
                </View>

                <Text style={styles.title}>{i18n.t('supportDev')}</Text>

                <Text style={styles.message}>
                    {i18n.t('donationMsg')}
                </Text>

                <TouchableOpacity
                    style={styles.donateButton}
                    onPress={handleDonate}
                    accessibilityRole="button"
                    accessibilityLabel={i18n.t('donate')}
                >
                    <LinearGradient
                        colors={['#F43F5E', '#E11D48']}
                        style={styles.gradientButton}
                    >
                        <Ionicons name="heart" size={24} color="white" style={{ marginRight: 8 }} />
                        <Text style={styles.donateButtonText}>{i18n.t('donate')}</Text>
                    </LinearGradient>
                </TouchableOpacity>

                {/* Only show ad option if realAds is enabled */}
                {realAds && (
                    <>
                        <View style={styles.separator}>
                            <View style={styles.separatorLine} />
                            <Text style={styles.separatorText}>{i18n.t('or')}</Text>
                            <View style={styles.separatorLine} />
                        </View>

                        <TouchableOpacity
                            style={[styles.adButton, !loaded && styles.adButtonDisabled]}
                            onPress={handleWatchAd}
                            disabled={!loaded}
                        >
                            <LinearGradient
                                colors={loaded ? ['#10B981', '#059669'] : ['#475569', '#334155']}
                                style={styles.gradientButton}
                            >
                                <Ionicons name="play-circle" size={24} color={loaded ? '#0F172A' : 'white'} style={{ marginRight: 8 }} />
                                <Text style={[styles.adButtonText, !loaded && styles.adButtonTextDisabled]}>
                                    {loaded ? i18n.t('watchAd') : i18n.t('loadingAd')}
                                </Text>
                            </LinearGradient>
                        </TouchableOpacity>
                    </>
                )}
            </View>
        </ScreenWrapper>
    );
}

const styles = StyleSheet.create({
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 12,
    },
    backButton: {
        padding: 4,
    },
    headerTitle: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#F8FAFC',
    },
    content: {
        flex: 1,
        alignItems: 'stretch',
        justifyContent: 'center',
        padding: 24,
    },
    iconContainer: {
        marginBottom: 16,
        padding: 20,
        borderRadius: 100,
        backgroundColor: 'rgba(244, 63, 94, 0.1)',
        alignSelf: 'center',
    },
    title: {
        fontSize: 24,
        fontWeight: 'bold',
        color: '#F8FAFC',
        marginBottom: 12,
        textAlign: 'center',
    },
    message: {
        fontSize: 15,
        color: '#94A3B8',
        textAlign: 'left',
        marginBottom: 24,
        lineHeight: 22,
        width: '100%',
        maxWidth: 520,
        alignSelf: 'center',
    },
    donateButton: {
        width: '100%',
        borderRadius: 16,
        overflow: 'hidden',
        elevation: 4,
        shadowColor: '#F43F5E',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 8,
    },
    gradientButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 16,
    },
    donateButtonText: {
        color: 'white',
        fontSize: 18,
        fontWeight: 'bold',
    },
    separator: {
        flexDirection: 'row',
        alignItems: 'center',
        marginVertical: 16,
        width: '100%',
    },
    separatorLine: {
        flex: 1,
        height: 1,
        backgroundColor: '#334155',
    },
    separatorText: {
        color: '#94A3B8',
        fontSize: 14,
        fontWeight: '600',
        marginHorizontal: 16,
    },
    adButton: {
        width: '100%',
        borderRadius: 16,
        overflow: 'hidden',
        elevation: 4,
        shadowColor: '#10B981',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 8,
    },
    adButtonDisabled: {
        opacity: 0.6,
    },
    adButtonText: {
        color: '#0F172A',
        fontSize: 16,
        fontWeight: 'bold',
    },
    adButtonTextDisabled: {
        color: '#F8FAFC',
    },
});
