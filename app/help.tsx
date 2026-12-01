import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Linking, Alert } from 'react-native';
import { useRouter, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import i18n from '../i18n/translations';
import { ScreenWrapper } from '../components/ScreenWrapper';
import { useConfig } from '../context/ConfigContext';
import { PRIVACY_POLICY_URL } from '../constants/links';
import { logger } from '../utils/logger';
import Constants from 'expo-constants';

export default function HelpScreen() {
    const router = useRouter();
    const { launched, updated } = useConfig();
    const [expandedSection, setExpandedSection] = useState<string | null>(null);

    const toggleSection = (section: string) => {
        setExpandedSection(expandedSection === section ? null : section);
    };

    const handleOpenPrivacyPolicy = async () => {
        try {
            await Linking.openURL(PRIVACY_POLICY_URL);
        } catch (error) {
            logger.error('[Help] Could not open the privacy policy:', error);
            Alert.alert(i18n.t('privacyPolicy'), i18n.t('linkError'));
        }
    };

    const formatDate = (dateString: string | undefined) => {
        if (!dateString) return '';
        return dateString.slice(0, 10);
    };

    const appVersion = Constants.expoConfig?.version ?? '1.0.1';

    const formattedLaunched = formatDate(launched);
    const formattedUpdated = formatDate(updated);

    const sections = [
        {
            id: 'createGroup',
            icon: 'add-circle-outline',
            title: i18n.t('helpCreateGroupTitle'),
            content: i18n.t('helpCreateGroupContent')
        },
        {
            id: 'joinGroup',
            icon: 'enter-outline',
            title: i18n.t('helpJoinGroupTitle'),
            content: i18n.t('helpJoinGroupContent')
        },
        {
            id: 'members',
            icon: 'people-outline',
            title: i18n.t('helpMembersTitle'),
            content: i18n.t('helpMembersContent')
        },
        {
            id: 'currency',
            icon: 'cash-outline',
            title: i18n.t('helpCurrencyTitle'),
            content: i18n.t('helpCurrencyContent')
        },
        {
            id: 'addExpense',
            icon: 'receipt-outline',
            title: i18n.t('helpAddExpenseTitle'),
            content: i18n.t('helpAddExpenseContent')
        },
        {
            id: 'editExpense',
            icon: 'create-outline',
            title: i18n.t('helpEditExpenseTitle'),
            content: i18n.t('helpEditExpenseContent')
        },
        {
            id: 'viewBalances',
            icon: 'analytics-outline',
            title: i18n.t('helpViewBalancesTitle'),
            content: i18n.t('helpViewBalancesContent')
        },
        {
            id: 'settleUp',
            icon: 'checkmark-circle-outline',
            title: i18n.t('helpSettleUpTitle'),
            content: i18n.t('helpSettleUpContent')
        },
        {
            id: 'shareGroup',
            icon: 'share-social-outline',
            title: i18n.t('helpShareGroupTitle'),
            content: i18n.t('helpShareGroupContent')
        },
        {
            id: 'offline',
            icon: 'cloud-offline-outline',
            title: i18n.t('helpOfflineTitle'),
            content: i18n.t('helpOfflineContent')
        },
        {
            id: 'groupImage',
            icon: 'image-outline',
            title: i18n.t('helpGroupImageTitle'),
            content: i18n.t('helpGroupImageContent')
        },
        {
            id: 'leaveGroup',
            icon: 'exit-outline',
            title: i18n.t('helpLeaveGroupTitle'),
            content: i18n.t('helpLeaveGroupContent')
        },
        {
            id: 'appInfo',
            icon: 'information-circle-outline',
            title: i18n.t('helpAppInfoTitle'),
            content: i18n.t('helpAppInfoContent', { version: appVersion, launched: formattedLaunched, updated: formattedUpdated })
        }
    ];

    return (
        <ScreenWrapper>
            <Stack.Screen options={{ headerShown: false }} />

            {/* Header */}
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
                <Text style={styles.headerTitle}>{i18n.t('help')}</Text>
                <View style={{ width: 24 }} />
            </View>

            <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
                {/* Introduction */}
                <View style={styles.introSection}>
                    <Ionicons name="help-circle-outline" size={60} color="#6366F1" />
                    <Text style={styles.introTitle}>{i18n.t('helpIntroTitle')}</Text>
                    <Text style={styles.introText}>{i18n.t('helpIntroText')}</Text>
                </View>

                {/* Collapsible Sections */}
                {sections.map((section) => (
                    <View key={section.id} style={styles.section}>
                        <TouchableOpacity
                            style={styles.sectionHeader}
                            onPress={() => toggleSection(section.id)}
                            accessibilityRole="button"
                            accessibilityState={{ expanded: expandedSection === section.id }}
                        >
                            <View style={styles.sectionHeaderLeft}>
                                <View style={styles.iconContainer}>
                                    <Ionicons name={section.icon as any} size={24} color="#6366F1" />
                                </View>
                                <Text style={styles.sectionTitle}>{section.title}</Text>
                            </View>
                            <Ionicons
                                name={expandedSection === section.id ? 'chevron-up' : 'chevron-down'}
                                size={20}
                                color="#94A3B8"
                            />
                        </TouchableOpacity>

                        {expandedSection === section.id && (
                            <View style={styles.sectionContent}>
                                <Text style={styles.sectionText}>{section.content}</Text>
                            </View>
                        )}
                    </View>
                ))}

                {/* Privacy policy — required link for the Play Store listing */}
                <TouchableOpacity
                    style={styles.privacyLink}
                    onPress={handleOpenPrivacyPolicy}
                    testID="link-privacy-policy"
                    accessibilityRole="link"
                    accessibilityLabel={`${i18n.t('privacyPolicy')}. ${i18n.t('privacyPolicySubtitle')}`}
                >
                    <Ionicons name="shield-checkmark-outline" size={22} color="#6366F1" />
                    <View style={styles.privacyLinkText}>
                        <Text style={styles.privacyLinkTitle}>{i18n.t('privacyPolicy')}</Text>
                        <Text style={styles.privacyLinkSubtitle}>{i18n.t('privacyPolicySubtitle')}</Text>
                    </View>
                    <Ionicons name="open-outline" size={18} color="#94A3B8" />
                </TouchableOpacity>

                {/* Footer spacing */}
                <View style={{ height: 40 }} />
            </ScrollView>
        </ScreenWrapper>
    );
}

const styles = StyleSheet.create({
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 8,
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
        padding: 16,
    },
    introSection: {
        alignItems: 'center',
        backgroundColor: '#1E293B',
        borderRadius: 20,
        padding: 14,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: '#334155',
    },
    introTitle: {
        fontSize: 20,
        fontWeight: 'bold',
        color: '#F8FAFC',
        marginTop: 10,
        marginBottom: 8,
    },
    introText: {
        fontSize: 14,
        color: '#94A3B8',
        textAlign: 'justify',
        lineHeight: 20,
    },
    section: {
        backgroundColor: '#1E293B',
        borderRadius: 16,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: '#334155',
        overflow: 'hidden',
    },
    sectionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 10,
        paddingHorizontal: 16,
    },
    sectionHeaderLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
    },
    iconContainer: {
        width: 40,
        height: 40,
        borderRadius: 10,
        backgroundColor: 'rgba(99, 102, 241, 0.1)',
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 12,
    },
    sectionTitle: {
        fontSize: 16,
        fontWeight: '600',
        color: '#F8FAFC',
        flex: 1,
    },
    sectionContent: {
        paddingHorizontal: 16,
        paddingBottom: 16,
        paddingTop: 0,
    },
    sectionText: {
        fontSize: 14,
        color: '#CBD5E1',
        lineHeight: 22,
        textAlign: 'justify',
    },
    privacyLink: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: '#1E293B',
        borderRadius: 16,
        borderWidth: 1,
        borderColor: '#334155',
        paddingVertical: 14,
        paddingHorizontal: 16,
        marginTop: 4,
    },
    privacyLinkText: {
        flex: 1,
    },
    privacyLinkTitle: {
        fontSize: 15,
        fontWeight: '600',
        color: '#F8FAFC',
    },
    privacyLinkSubtitle: {
        fontSize: 13,
        color: '#94A3B8',
        marginTop: 2,
    },
});
