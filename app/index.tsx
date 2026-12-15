import { logger } from '../utils/logger';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Image, ScrollView, TextInput, Linking, Alert, KeyboardAvoidingView, RefreshControl, Platform } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useGroup } from '../context/GroupContext';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import i18n, { setAppLocale } from '../i18n/translations';
import { ScreenWrapper } from '../components/ScreenWrapper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSyncStatus } from '../hooks/useSyncStatus';
import { SyncIndicator } from '../components/SyncIndicator';
import { CurrencyPicker } from '../components/CurrencyPicker';
import { isInviteToken } from '../services/InviteService';
import { extractJoinTarget } from '../utils/deepLink';

// Language menu: the button shows the current locale and expands to the others.
const LANGUAGE_OPTIONS = [
    { code: 'en', flag: '🇺🇸', label: 'English' },
    { code: 'es', flag: '🇪🇸', label: 'Español' },
    { code: 'pt', flag: '🇧🇷', label: 'Português' }
] as const;

function languageOption(code: string) {
    return LANGUAGE_OPTIONS.find((option) => option.code === code) ?? LANGUAGE_OPTIONS[2];
}

// Helper component for each group in the grid
const GroupListItem = React.memo(({ groupId }: { groupId: string }) => {
    const { getGroup, joinGroup, subscribeToGroup, userId } = useGroup();
    const router = useRouter();
    const [group, setGroup] = useState<any>(null);
    const syncStatus = useSyncStatus(groupId);

    useEffect(() => {
        let unsubscribe: (() => void) | undefined;
        let cancelled = false;

        const load = async () => {
            try {
                // Try to load initial data (works from cache if offline)
                const g = await getGroup(groupId);
                if (cancelled) return;
                if (g) {
                    setGroup(g);
                }
            } catch (error) {
                if (cancelled) return;
                logger.debug(`Could not load group ${groupId} initially (might be offline):`, error);
                // Don't fail - subscription will provide data
            }

            // The component may have unmounted while `getGroup` was in flight;
            // subscribing after the cleanup already ran would leak a Firestore
            // listener for the lifetime of the app.
            if (cancelled) return;

            // Subscribe for updates (works with cache)
            try {
                unsubscribe = subscribeToGroup(groupId, (updatedGroup) => {
                    if (cancelled) return;
                    setGroup(updatedGroup);
                });
            } catch (error) {
                logger.error(`Failed to subscribe to group ${groupId}:`, error);
            }
        };
        load();

        return () => {
            cancelled = true;
            if (unsubscribe) unsubscribe();
        };
        // The context helpers are recreated on provider renders; subscribing
        // again on every render would leak listeners.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [groupId]);

    if (!group) return null;

    const currentUserMember = group.members?.find((m: any) => m.id === userId);
    const isPending = currentUserMember?.status === 'pending';

    return (
        <TouchableOpacity
            style={styles.groupItem}
            onPress={() => {
                joinGroup(groupId);
                router.push(`/group/${groupId}`);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${group.name}${isPending ? `, ${i18n.t('pending')}` : ''}`}
            accessibilityHint={i18n.t('openGroup')}
        >
            <LinearGradient colors={['#334155', '#1E293B']} style={styles.groupGradient}>
                {/* Sync Status Badge */}
                <View style={styles.syncBadgeContainer}>
                    <SyncIndicator status={syncStatus} variant="badge" />
                </View>

                {/* Pending Approval Badge */}
                {isPending && (
                    <View style={styles.pendingBadgeContainer}>
                        <View style={styles.pendingBadge}>
                            <Ionicons name="time" size={11} color="#FFF" />
                            <Text style={styles.pendingBadgeText}>{i18n.t('pending')}</Text>
                        </View>
                    </View>
                )}

                {group.imageUrl ? (
                    <Image source={{ uri: group.imageUrl, cache: 'reload' }} style={styles.groupImage} key={group.imageUrl} />
                ) : (
                    <View style={styles.groupIcon}>
                        <Ionicons name="people" size={20} color="#E2E8F0" />
                    </View>
                )}
                <Text style={styles.groupName} numberOfLines={1}>{group.name}</Text>
            </LinearGradient>
        </TouchableOpacity>
    );
});

GroupListItem.displayName = 'GroupListItem';

export default function HomeScreen() {
    const router = useRouter();
    const { createGroup, joinGroup, joinGroupWithToken, myGroups, isLoading, refreshMyGroups } = useGroup();
    const [name, setName] = useState('');
    const [userName, setUserName] = useState('');
    const [joinId, setJoinId] = useState('');
    const [activeTab, setActiveTab] = useState<'create' | 'join'>('create');
    // With at least one group, the form starts collapsed behind the two
    // buttons; on a fresh install it stays open.
    const [showForm, setShowForm] = useState(false);
    const [locale, setLocale] = useState(i18n.locale);
    const [showLanguageMenu, setShowLanguageMenu] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    // Two quick taps used to create two groups: the id is random and the
    // provider only re-renders after the next frame. A ref is synchronous.
    const submittingRef = useRef(false);
    const insets = useSafeAreaInsets();
    const { joinGroupId } = useLocalSearchParams<{ joinGroupId?: string }>();
    const [currency, setCurrency] = useState('');
    const [showCurrencyPicker, setShowCurrencyPicker] = useState(false);

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        try {
            await refreshMyGroups();
        } finally {
            setRefreshing(false);
        }
    }, [refreshMyGroups]);

    // Handle deep link parameter
    /* eslint-disable react-hooks/set-state-in-effect -- the route parameter is an external source of truth */
    useEffect(() => {
        if (joinGroupId) {
            setActiveTab('join');
            setJoinId(joinGroupId);
            setShowForm(true);
        }
    }, [joinGroupId]);
    /* eslint-enable react-hooks/set-state-in-effect */

    const changeLanguage = async (lang: string) => {
        const normalized = await setAppLocale(lang);
        setLocale(normalized);
        setShowLanguageMenu(false);
    };

    const handleCreate = async () => {
        if (submittingRef.current) return;
        if (!name || !userName) {
            Alert.alert(i18n.t('error'), i18n.t('fillAllFields'));
            return;
        }
        if (!currency) {
            Alert.alert(i18n.t('error'), i18n.t('chooseCurrency'));
            return;
        }

        submittingRef.current = true;
        try {
            const id = await createGroup(name.toUpperCase(), userName, currency);
            if (id) {
                setName('');
                setCurrency('');
                setShowForm(false);
                router.push(`/group/${id}`);
            }
        } catch {
            // Error already handled in context
        } finally {
            submittingRef.current = false;
        }
    };

    const handleJoinGroup = async () => {
        if (submittingRef.current) return;
        if (!joinId || !userName) {
            Alert.alert(i18n.t('error'), i18n.t('fillAllFields'));
            return;
        }

        submittingRef.current = true;
        try {

        // The same field accepts the full invite link (what the share sheet
        // sends), a bare invite token (22 url-safe chars) or a legacy group id,
        // so links shared before the invite change keep working.
        const entry = joinId.trim();
        const parsed = extractJoinTarget(entry);
        const inviteToken = parsed?.kind === 'invite'
            ? parsed.token
            : (isInviteToken(entry) ? entry : null);
        const pastedGroupId = parsed?.kind === 'group' ? parsed.groupId : null;

        const result = inviteToken
            ? await joinGroupWithToken(inviteToken, userName)
            : await joinGroup(pastedGroupId ?? entry, userName);

        // With a token/link the entered value is not the group id; the context
        // resolves it, so navigation must use the resolved id.
        const targetGroupId = 'groupId' in result && result.groupId
            ? result.groupId
            : (pastedGroupId ?? entry);

        if (result.success) {
            setJoinId('');
            setUserName('');
            router.push(`/group/${targetGroupId}`);
        } else {
            if (result.status === 'already_member') {
                if (result.memberName && result.memberName.trim().toLowerCase() === userName.trim().toLowerCase()) {
                    setJoinId('');
                    setUserName('');
                    router.push(`/group/${targetGroupId}`);
                } else if (result.isActive === false) {
                    Alert.alert(
                        i18n.t('alreadyMember'),
                        i18n.t('awaitingApproval'),
                        [
                            {
                                text: i18n.t('openGroup'),
                                onPress: () => {
                                    setJoinId('');
                                    setUserName('');
                                    router.push(`/group/${targetGroupId}`);
                                }
                            }
                        ]
                    );
                } else {
                    Alert.alert(
                        i18n.t('alreadyMember'),
                        i18n.t('alreadyMemberMessage', { name: result.memberName || '', newName: userName }),
                        [
                            { text: i18n.t('cancel'), style: 'cancel' },
                            {
                                text: i18n.t('openGroup'),
                                onPress: () => {
                                    setJoinId('');
                                    setUserName('');
                                    router.push(`/group/${targetGroupId}`);
                                }
                            },
                            {
                                text: i18n.t('yes'),
                                onPress: async () => {
                                    router.push({
                                        pathname: `/group/${targetGroupId}`,
                                        params: { autoAddMemberName: userName }
                                    });
                                    setJoinId('');
                                    setUserName('');
                                }
                            }
                        ]
                    );
                }
            } else if (result.status === 'invite_required') {
                Alert.alert(i18n.t('error'), i18n.t('inviteRequired'));
            } else if (result.status === 'invite_invalid') {
                Alert.alert(i18n.t('error'), i18n.t('inviteInvalid'));
            } else if (result.status === 'name_reserved') {
                Alert.alert(i18n.t('error'), i18n.t('nameReservedOwner'));
            } else if (result.status === 'name_taken') {
                Alert.alert(i18n.t('error'), i18n.t('nameTaken'));
            } else if (result.status === 'group_not_found') {
                Alert.alert(i18n.t('error'), i18n.t('groupNotFound'));
            } else {
                Alert.alert(i18n.t('error'), i18n.t('joinError'));
            }
        }
        } finally {
            submittingRef.current = false;
        }
    };

    return (
        <ScreenWrapper useBottomInset={false}>
            <KeyboardAvoidingView
                style={styles.container}
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            >
                <ScrollView
                    contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 80 }]}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    refreshControl={
                        <RefreshControl
                            refreshing={refreshing}
                            onRefresh={onRefresh}
                            tintColor="#6366F1"
                            colors={['#6366F1']}
                        />
                    }
                >
                    {/* Header Section */}
                    <View style={styles.headerSection}>
                        <View style={styles.headerRow}>
                            {/* Column 1: Logo (60%) */}
                            <View style={styles.logoColumn}>
                                <Image
                                    source={require('../assets/logo.png')}
                                    style={styles.logoImage}
                                    resizeMode="contain"
                                />
                            </View>

                            {/* Column 2: Help + language menu */}
                            <View style={styles.headerActions}>
                                <TouchableOpacity
                                    style={[styles.headerActionButton, styles.helpButton]}
                                    onPress={() => router.push('/help')}
                                    testID="button-help"
                                    accessibilityRole="button"
                                    accessibilityLabel={i18n.t('help')}
                                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                >
                                    <Ionicons name="help-circle-outline" size={22} color="#35B288" />
                                </TouchableOpacity>

                                <TouchableOpacity
                                    style={[styles.headerActionButton, styles.languageButton]}
                                    onPress={() => setShowLanguageMenu((open) => !open)}
                                    testID="button-language"
                                    accessibilityRole="button"
                                    accessibilityState={{ expanded: showLanguageMenu }}
                                    accessibilityLabel={`${i18n.t('language')}: ${languageOption(locale).label}`}
                                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                >
                                    <Text style={styles.flagEmoji}>{languageOption(locale).flag}</Text>
                                    <Ionicons
                                        name={showLanguageMenu ? 'chevron-up' : 'chevron-down'}
                                        size={12}
                                        color="#94A3B8"
                                    />
                                </TouchableOpacity>
                            </View>
                        </View>

                        {showLanguageMenu && (
                            <View style={styles.languageMenuRow}>
                                {LANGUAGE_OPTIONS.filter((option) => option.code !== locale).map((option) => (
                                    <TouchableOpacity
                                        key={option.code}
                                        style={styles.languageOptionButton}
                                        onPress={() => changeLanguage(option.code)}
                                        testID={`lang-${option.code}`}
                                        accessibilityRole="radio"
                                        accessibilityLabel={option.label}
                                    >
                                        <Text style={styles.languageOptionFlag}>{option.flag}</Text>
                                        <Text style={styles.languageOptionText}>{option.label}</Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        )}

                        {/* Subtitle below header */}
                        <Text style={styles.subtitle}>{i18n.t('appSubtitle')}</Text>
                    </View>

                    {/* My Groups Section */}
                    {myGroups.length > 0 ? (
                        <View style={styles.section}>
                            <View style={styles.groupsHeader}>
                                <Text style={styles.groupsTitle}>{i18n.t('myGroups')}</Text>
                                <View style={styles.groupsCount}>
                                    <Text style={styles.groupsCountText}>{myGroups.length}</Text>
                                </View>
                            </View>
                            <View style={styles.groupsGrid}>
                                {myGroups.map((groupId) => (
                                    <View key={groupId} style={styles.groupGridItem}>
                                        <GroupListItem groupId={groupId} />
                                    </View>
                                ))}
                            </View>
                        </View>
                    ) : (
                        <View style={styles.section}>
                            <Text style={styles.sectionTitle}>{i18n.t('createNewGroup')}</Text>
                        </View>
                    )}

                    {/* Create / Join Section */}
                    <View style={styles.section}>
                        {myGroups.length > 0 && !showForm ? (
                            <View style={styles.quickActions}>
                                <TouchableOpacity
                                    style={[styles.quickAction, styles.quickActionCreate]}
                                    onPress={() => {
                                        setActiveTab('create');
                                        setShowForm(true);
                                    }}
                                    testID="home-toggle-create"
                                    accessibilityRole="button"
                                    accessibilityLabel={i18n.t('createGroup')}
                                >
                                    <Ionicons name="add-circle-outline" size={20} color="#F8FAFC" />
                                    <Text style={styles.quickActionText}>{i18n.t('create')}</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={[styles.quickAction, styles.quickActionJoin]}
                                    onPress={() => {
                                        setActiveTab('join');
                                        setShowForm(true);
                                    }}
                                    testID="home-toggle-join"
                                    accessibilityRole="button"
                                    accessibilityLabel={i18n.t('joinGroup')}
                                >
                                    <Ionicons name="enter-outline" size={20} color="#F8FAFC" />
                                    <Text style={styles.quickActionText}>{i18n.t('join')}</Text>
                                </TouchableOpacity>
                            </View>
                        ) : (
                        <View style={styles.card}>
                            <View style={styles.tabs}>
                                <TouchableOpacity
                                    style={[styles.tab, activeTab === 'create' && styles.activeTab]}
                                    onPress={() => setActiveTab('create')}
                                    testID="tab-create"
                                    accessibilityRole="tab"
                                    accessibilityState={{ selected: activeTab === 'create' }}
                                >
                                    <Text style={[styles.tabText, activeTab === 'create' && styles.activeTabText]}>{i18n.t('create')}</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={[styles.tab, activeTab === 'join' && styles.activeTab]}
                                    onPress={() => setActiveTab('join')}
                                    testID="tab-join"
                                    accessibilityRole="tab"
                                    accessibilityState={{ selected: activeTab === 'join' }}
                                >
                                    <Text style={[styles.tabText, activeTab === 'join' && styles.activeTabText]}>{i18n.t('join')}</Text>
                                </TouchableOpacity>
                                {myGroups.length > 0 && (
                                    <TouchableOpacity
                                        style={styles.collapseTab}
                                        onPress={() => setShowForm(false)}
                                        testID="home-collapse-form"
                                        accessibilityRole="button"
                                        accessibilityLabel={i18n.t('close')}
                                        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                                    >
                                        <Ionicons name="chevron-up" size={16} color="#94A3B8" />
                                    </TouchableOpacity>
                                )}
                            </View>

                            <View style={styles.formContent}>
                                {activeTab === 'create' ? (
                                    <>
                                        <View style={styles.inputContainer}>
                                            <Ionicons name="people-outline" size={18} color="#94A3B8" style={styles.inputIcon} />
                                            <TextInput
                                                style={styles.input}
                                                placeholder={i18n.t('groupNamePlaceholder')}
                                                placeholderTextColor="#94A3B8"
                                                value={name}
                                                onChangeText={setName}
                                                maxLength={16}
                                                testID="input-group-name"
                                                accessibilityLabel={i18n.t('groupNamePlaceholder')}
                                                textContentType="organizationName"
                                                returnKeyType="next"
                                            />
                                        </View>
                                        <View style={styles.inlineFields}>
                                            <View style={[styles.inputContainer, styles.inlineField, styles.inlineFieldWide]}>
                                                <Ionicons name="person-outline" size={18} color="#94A3B8" style={styles.inputIcon} />
                                                <TextInput
                                                    style={styles.input}
                                                    placeholder={i18n.t('yourNamePlaceholder')}
                                                    placeholderTextColor="#94A3B8"
                                                    value={userName}
                                                    onChangeText={setUserName}
                                                    maxLength={16}
                                                    testID="input-your-name"
                                                    accessibilityLabel={i18n.t('yourNamePlaceholder')}
                                                    textContentType="name"
                                                    autoComplete="name"
                                                    returnKeyType="done"
                                                />
                                            </View>
                                            <TouchableOpacity
                                                style={[styles.inputContainer, styles.inlineField, styles.inlineFieldCompact]}
                                                onPress={() => setShowCurrencyPicker(true)}
                                                testID="select-currency"
                                                accessibilityRole="button"
                                                accessibilityLabel={
                                                    currency
                                                        ? `${i18n.t('currency')}: ${currency}`
                                                        : i18n.t('selectCurrency')
                                                }
                                            >
                                                <Text
                                                    style={[styles.currencyText, styles.currencyTextCompact, currency && styles.currencyTextFilled]}
                                                    numberOfLines={1}
                                                >
                                                    {currency || i18n.t('currency')}
                                                </Text>
                                                <Ionicons name="chevron-forward" size={18} color="#64748B" style={styles.currencyChevron} />
                                            </TouchableOpacity>
                                        </View>
                                        <TouchableOpacity
                                            style={[styles.button, isLoading && { opacity: 0.7 }]}
                                            onPress={handleCreate}
                                            disabled={isLoading}
                                            testID="button-create-group"
                                        >
                                            <LinearGradient colors={['#35b288', '#22a699']} style={styles.gradientButton}>
                                                <Text style={styles.buttonTextOnGreen}>
                                                    {isLoading ? i18n.t('creating') : i18n.t('createGroup')}
                                                </Text>
                                            </LinearGradient>
                                        </TouchableOpacity>
                                    </>
                                ) : (
                                    <>
                                        <View style={styles.inputContainer}>
                                            <Ionicons name="person-outline" size={18} color="#94A3B8" style={styles.inputIcon} />
                                            <TextInput
                                                style={styles.input}
                                                placeholder={i18n.t('yourNamePlaceholder')}
                                                placeholderTextColor="#94A3B8"
                                                value={userName}
                                                onChangeText={setUserName}
                                                accessibilityLabel={i18n.t('yourNamePlaceholder')}
                                                textContentType="name"
                                                autoComplete="name"
                                                returnKeyType="next"
                                            />
                                        </View>
                                        <View style={styles.inputContainer}>
                                            <Ionicons name="key-outline" size={18} color="#94A3B8" style={styles.inputIcon} />
                                            <TextInput
                                                style={styles.input}
                                                placeholder={i18n.t('groupIdPlaceholder')}
                                                placeholderTextColor="#94A3B8"
                                                value={joinId}
                                                onChangeText={setJoinId}
                                                autoCapitalize="none"
                                                testID="input-join-code"
                                                accessibilityLabel={i18n.t('inviteCodeLabel')}
                                                accessibilityHint={i18n.t('joinInputHint')}
                                                returnKeyType="done"
                                            />
                                        </View>
                                        <TouchableOpacity
                                            style={[styles.button, isLoading && { opacity: 0.7 }]}
                                            onPress={handleJoinGroup}
                                            testID="button-join-group"
                                            disabled={isLoading}
                                        >
                                            <LinearGradient colors={['#fba74f', '#e09646']} style={styles.gradientButton}>
                                                <Text style={styles.buttonTextOnOrange}>
                                                    {isLoading ? i18n.t('joining') : i18n.t('joinGroup')}
                                                </Text>
                                            </LinearGradient>
                                        </TouchableOpacity>
                                    </>
                                )}
                            </View>
                        </View>
                        )}
                    </View>

                    {/* Donation Section */}
                    <View style={styles.donationSection}>
                        <TouchableOpacity
                            style={styles.donateButton}
                            onPress={() => router.push('/donate')}
                            accessibilityRole="button"
                            accessibilityLabel={i18n.t('donate')}
                        >
                            <LinearGradient colors={['#F43F5E', '#f35477ff']} style={[styles.gradientButton, styles.donationGradient]}>
                                <Ionicons name="heart" size={24} color="white" style={{ marginRight: 8 }} />
                                <Text style={styles.buttonText}>{i18n.t('donate')}</Text>
                            </LinearGradient>
                        </TouchableOpacity>
                    </View>

                    {/* Footer */}
                    <View style={styles.footer}>
                        <TouchableOpacity
                            onPress={() => Linking.openURL(process.env.EXPO_PUBLIC_BASE_URL!)}
                            style={styles.footerContent}
                            accessibilityRole="link"
                            accessibilityLabel="Mabesi Apps"
                        >
                            <Image
                                source={require('../assets/mabesi_logo.png')}
                                style={styles.footerLogo}
                                resizeMode="contain"
                            />
                            <View style={styles.footerTextContainer}>
                                <Text style={styles.footerTitle}>Mabesi Apps</Text>
                                <Text style={styles.footerUrl}>{process.env.EXPO_PUBLIC_BASE_URL?.replace('https://', '')}</Text>
                            </View>
                        </TouchableOpacity>
                    </View>
                </ScrollView>
            </KeyboardAvoidingView>

            <CurrencyPicker
                visible={showCurrencyPicker}
                selected={currency}
                onSelect={setCurrency}
                onClose={() => setShowCurrencyPicker(false)}
            />
        </ScreenWrapper>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    scrollContent: {
        padding: 16,
    },
    headerSection: {
        marginTop: 20,
        marginBottom: 20,
    },
    headerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 8,
    },
    logoColumn: {
        flex: 0.65, // 65%
        alignItems: 'flex-start', // Align left as per standard, or center? User said "occupy almost all space of its column". 
        // Let's assume the logo itself should be big.
        justifyContent: 'center',
    },
    logoImage: {
        width: '90%', // 90% of the column
        height: 70,
    },
    headerActions: {
        flex: 0.35,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 10,
    },
    headerActionButton: {
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
        gap: 4,
    },
    helpButton: {
        width: 38,
        backgroundColor: 'rgba(53, 178, 136, 0.18)',
    },
    languageButton: {
        // Pill: the flag emoji is wider than its font size, so a fixed circle
        // let it bleed out. Padding keeps the glyph inside the background.
        minWidth: 38,
        paddingHorizontal: 10,
        backgroundColor: 'rgba(30, 41, 59, 0.85)',
        borderWidth: 1,
        borderColor: 'rgba(148, 163, 184, 0.25)',
    },
    languageMenuRow: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        alignItems: 'center',
        gap: 8,
        marginTop: 8,
    },
    languageOptionButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 14,
        backgroundColor: '#1E293B',
        borderWidth: 1,
        borderColor: '#334155',
    },
    languageOptionFlag: {
        fontSize: 18,
    },
    languageOptionText: {
        color: '#F8FAFC',
        fontSize: 14,
        fontWeight: '600',
    },
    flagEmoji: {
        fontSize: 20,
    },
    subtitle: {
        fontSize: 14,
        color: '#94A3B8',
        textAlign: 'center',
    },
    section: {
        marginBottom: 16,
    },
    sectionTitle: {
        color: '#F8FAFC',
        fontSize: 16,
        fontWeight: '600',
    },
    groupsHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginBottom: 12,
        paddingHorizontal: 2,
    },
    groupsTitle: {
        color: '#F8FAFC',
        fontSize: 18,
        fontWeight: '700',
        letterSpacing: 0.2,
    },
    groupsCount: {
        minWidth: 24,
        height: 24,
        paddingHorizontal: 7,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(71, 243, 200, 0.14)',
    },
    groupsCountText: {
        color: 'rgba(71, 243, 200, 0.95)',
        fontSize: 12,
        fontWeight: '700',
    },
    groupsGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
    },
    groupGridItem: {
        width: '40%',
        flexGrow: 1,
        margin: 5,
    },
    groupItem: {
        borderRadius: 16,
        overflow: 'hidden',
    },
    groupGradient: {
        padding: 12,
        alignItems: 'center',
        height: 120,
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: '#334155',
    },
    groupIcon: {
        width: 100,
        height: 80,
        borderRadius: 20,
        backgroundColor: 'rgba(255,255,255,0.1)',
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 8,
    },
    groupImage: {
        width: 100,
        height: 80,
        borderRadius: 20,
        marginBottom: 8,
    },
    groupName: {
        color: '#E2E8F0',
        fontWeight: '600',
        fontSize: 13,
        textAlign: 'center',
    },
    syncBadgeContainer: {
        position: 'absolute',
        top: 8,
        right: 8,
        zIndex: 10,
    },
    pendingBadgeContainer: {
        position: 'absolute',
        top: 8,
        left: 8,
        zIndex: 10,
    },
    pendingBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#F59E0B',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 8,
        gap: 3,
    },
    pendingBadgeText: {
        color: '#0F172A',
        fontSize: 10,
        fontWeight: '700',
    },
    card: {
        backgroundColor: '#1E293B',
        borderRadius: 20,
        padding: 6,
        borderWidth: 1,
        borderColor: '#334155',
    },
    tabs: {
        flexDirection: 'row',
        marginBottom: 12,
        backgroundColor: '#0F172A',
        borderRadius: 14,
        padding: 3,
    },
    collapseTab: {
        width: 30,
        alignItems: 'center',
        justifyContent: 'center',
    },
    quickActions: {
        flexDirection: 'row',
        gap: 10,
    },
    quickAction: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        paddingVertical: 14,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: 'rgba(148, 163, 184, 0.25)',
    },
    quickActionCreate: {
        backgroundColor: 'rgba(53, 178, 136, 0.16)',
    },
    quickActionJoin: {
        backgroundColor: 'rgba(251, 167, 79, 0.16)',
    },
    quickActionText: {
        color: '#F8FAFC',
        fontWeight: '600',
        fontSize: 14,
    },
    inlineFields: {
        flexDirection: 'row',
        gap: 8,
    },
    inlineField: {
        flex: 1,
    },
    inlineFieldWide: {
        flex: 1.6,
    },
    inlineFieldCompact: {
        flex: 1,
    },
    tab: {
        flex: 1,
        paddingVertical: 10,
        alignItems: 'center',
        borderRadius: 12,
    },
    activeTab: {
        backgroundColor: '#334155',
    },
    tabText: {
        color: '#94A3B8',
        fontWeight: '600',
        fontSize: 13,
    },
    activeTabText: {
        color: '#F8FAFC',
    },
    formContent: {
        paddingHorizontal: 8,
        paddingBottom: 8,
    },
    inputContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#0F172A',
        borderRadius: 12,
        marginBottom: 10,
        borderWidth: 1,
        borderColor: '#334155',
    },
    inputIcon: {
        paddingLeft: 12,
    },
    input: {
        flex: 1,
        color: '#F8FAFC',
        padding: 12,
        fontSize: 15,
    },
    currencyText: {
        flex: 1,
        color: '#94A3B8',
        padding: 12,
        fontSize: 15,
    },
    currencyTextFilled: {
        color: '#F8FAFC',
    },
    currencyTextCompact: {
        paddingHorizontal: 10,
    },
    currencyChevron: {
        paddingRight: 12,
    },
    button: {
        marginTop: 4,
        borderRadius: 12,
        overflow: 'hidden',
    },
    gradientButton: {
        padding: 14,
        alignItems: 'center',
        flexDirection: 'row',
        justifyContent: 'center',
    },
    buttonText: {
        color: 'white',
        fontWeight: 'bold',
        fontSize: 15,
    },
    buttonTextOnGreen: {
        color: '#0F172A',
        fontWeight: 'bold',
        fontSize: 15,
    },
    buttonTextOnOrange: {
        color: '#1E293B',
        fontWeight: 'bold',
        fontSize: 15,
    },
    donationSection: {
        marginTop: 14,
        marginBottom: 10,
        alignItems: 'center',
    },
    donateButton: {
        borderRadius: 12,
        overflow: 'hidden',
        width: '50%',
    },
    donationGradient: {
        paddingVertical: 10,
        paddingHorizontal: 12,
    },
    footer: {
        alignItems: 'center',
        paddingBottom: 32,
        marginTop: 10,
    },
    footerContent: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
    },
    footerLogo: {
        width: 40,
        height: 40,
        marginRight: 12,
    },
    footerTextContainer: {
        justifyContent: 'center',
    },
    footerTitle: {
        color: '#F8FAFC',
        fontSize: 14,
        fontWeight: 'bold',
        marginBottom: 2,
    },
    footerUrl: {
        color: '#94A3B8',
        fontSize: 12,
        fontWeight: '500',
    },
});
