import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, SectionList, TouchableOpacity, StyleSheet, Modal, TextInput, ScrollView, Alert, Image, KeyboardAvoidingView, Platform } from 'react-native';
import { useLocalSearchParams, Stack, useRouter } from 'expo-router';
import { useGroup } from '../../context/GroupContext';
import { calculateBalances, Balance, Transaction } from '../../utils/splitLogic';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import i18n from '../../i18n/translations';
import { ScreenWrapper } from '../../components/ScreenWrapper';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useSyncStatus } from '../../hooks/useSyncStatus';
import { SyncIndicator } from '../../components/SyncIndicator';
import { formatCurrencyAmount, formatCurrencyMinor, fromMinorUnits, normalizeCurrency, parseCurrencyAmount, toMinorUnits } from '../../utils/currency';
import { expenseDateString, formatDateString, isValidDateInput, parseDateInput, toDateInputValue } from '../../utils/date';
import { canDeleteExpense, canEditExpense, expenseCreatedAt } from '../../utils/expenseLogic';
import { formatAmount } from '../../utils/number';
import { Expense } from '../../types';

// Settlements are stored as expenses using the translated title, including legacy values.
const SETTLEMENT_KEYS = ['Settlement', 'Quitação', 'Quitación'];
const isSettlement = (expense: { title: string; settlement?: boolean }) =>
    typeof expense.settlement === 'boolean'
        ? expense.settlement
        : SETTLEMENT_KEYS.includes(expense.title);

// Legacy regular expenses stored the calendar date as UTC midnight; legacy
// settlements stored Date.now(). Use local time only for the latter.
function expenseDisplayDate(expense: any): string {
    if (isSettlement(expense) && !expense.dateString) {
        const timestamp = expense.date || expense.createdAt;
        return timestamp ? toDateInputValue(new Date(timestamp)) : toDateInputValue();
    }
    return expenseDateString(expense);
}

export default function GroupDetails() {
    const { id, autoAddMemberName } = useLocalSearchParams<{ id: string; autoAddMemberName?: string }>();
    const router = useRouter();
    const { currentGroup, joinGroup, subscribeToGroup, checkGroupStatus, addExpense, updateExpense, addMember, deleteExpense, touchGroup, userId } = useGroup();
    const [activeTab, setActiveTab] = useState<'expenses' | 'balances'>('expenses');
    const [showAddMember, setShowAddMember] = useState(false);
    const [showAddExpense, setShowAddExpense] = useState(false);
    // When set, the expense modal edits this row instead of creating a new one.
    const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
    const [isFabExpanded, setIsFabExpanded] = useState(false);
    const [showDatePicker, setShowDatePicker] = useState(false);
    const [savingExpense, setSavingExpense] = useState(false);
    const savingExpenseRef = useRef(false);
    const [savingMember, setSavingMember] = useState(false);
    const savingMemberRef = useRef(false);
    const [checkingStatus, setCheckingStatus] = useState(false);
    const checkingStatusRef = useRef(false);

    // Sync status indicator
    const syncStatus = useSyncStatus(id || null);

    // Add Member Form State
    const [newMemberName, setNewMemberName] = useState('');

    // Add Expense Form State
    const [expenseTitle, setExpenseTitle] = useState('');
    const [expenseAmount, setExpenseAmount] = useState('');
    const [expenseDate, setExpenseDate] = useState(toDateInputValue()); // YYYY-MM-DD (local)
    const [paidBy, setPaidBy] = useState('');
    const [splitAmong, setSplitAmong] = useState<string[]>([]);

    // Pending members can view the group but cannot add expenses/members; the
    // Firestore rules enforce the same rule.
    const isActiveMember = currentGroup
        ? (Array.isArray(currentGroup.activeMemberIds)
            ? currentGroup.activeMemberIds.includes(userId)
            : currentGroup.members.some(m => m.id === userId && (m.status ?? 'active') === 'active'))
        : false;

    const currency = currentGroup ? normalizeCurrency(currentGroup.currency) : 'BRL';
    const hasCurrency = !!currentGroup?.currency;

    type ExpenseSection = { title: string; total: number; data: Expense[] };

    // Expenses grouped by the calendar day shown to the user, newest day first,
    // with the day's non-settlement subtotal in the header.
    const expenseSections = useMemo<ExpenseSection[]>(() => {
        if (!currentGroup) return [];

        const days = new Map<string, { dayKey: string; total: number; data: Expense[] }>();
        for (const expense of currentGroup.expenses) {
            const dayKey = expenseDisplayDate(expense);
            const bucket = days.get(dayKey) ?? { dayKey, total: 0, data: [] };
            bucket.data.push(expense);
            if (!isSettlement(expense)) {
                bucket.total += toMinorUnits(expense.amount, currency);
            }
            days.set(dayKey, bucket);
        }

        return [...days.values()]
            .sort((a, b) => b.dayKey.localeCompare(a.dayKey))
            .map((bucket) => ({
                title: formatDateString(bucket.dayKey, i18n.locale),
                total: bucket.total,
                data: bucket.data.slice().reverse()
            }));
    }, [currentGroup, currency]);

    // Renova o TTL de inatividade no máximo uma vez por janela de 28 dias.
    // Depende do id carregado: no primeiro render o grupo ainda não está no
    // contexto e o helper sairia cedo sem gravar nada.
    const loadedGroupId = currentGroup?.id;
    useEffect(() => {
        if (id && loadedGroupId === id) touchGroup(id);
        // The helper is recreated by the provider on every render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, loadedGroupId]);

    useEffect(() => {
        if (!id) return;

        // Join / load group
        joinGroup(id).then(res => {
            if (res.status === 'group_not_found') {
                Alert.alert(
                    i18n.t('error'),
                    i18n.t('groupNotFound'),
                    [{ text: i18n.t('ok'), onPress: () => router.replace('/') }]
                );
            } else if (res.status === 'needs_name') {
                // The visitor is not a member yet. Send them to the join form
                // with the group ID prefilled instead of showing the group for
                // a moment and then being ejected by the snapshot.
                router.replace({ pathname: '/', params: { joinGroupId: id } });
            } else if (res.status === 'error') {
                Alert.alert(
                    i18n.t('error'),
                    i18n.t('joinError')
                );
            }
        });

        // Listen for group updates and handle server deletion
        const unsubscribe = subscribeToGroup(id, (updatedGroup) => {
            if (!updatedGroup) {
                Alert.alert(
                    i18n.t('error'),
                    i18n.t('groupNotFound'),
                    [{ text: i18n.t('ok'), onPress: () => router.replace('/') }]
                );
            }
        });

        return () => {
            unsubscribe();
        };
        // These helpers are recreated by the provider on every render; the
        // subscription must only depend on the route id.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]);

    // Handle auto-add member from deep link or navigation
    useEffect(() => {
        if (!autoAddMemberName || !currentGroup || currentGroup.id !== id) return;

        const name = autoAddMemberName.trim();
        if (!name) {
            router.setParams({ autoAddMemberName: undefined });
            return;
        }

        // Check if member already exists to avoid duplicates/errors
        const exists = currentGroup.members.some(
            m => m.name.trim().toLowerCase() === name.toLowerCase()
        );

        if (exists) {
            router.setParams({ autoAddMemberName: undefined });
            return;
        }

        const add = async () => {
            const result = await addMember(name);
            if (!result.success) {
                Alert.alert(
                    i18n.t('error'),
                    i18n.t(result.status === 'name_reserved' ? 'nameReservedOwner' : 'nameTaken')
                );
            }
            router.setParams({ autoAddMemberName: undefined });
        };

        add();
        // The context helpers are recreated on provider renders; this effect
        // only reacts to a new auto-add request or group snapshot.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoAddMemberName, currentGroup]);

    // Balances are derived from the group; memoizing avoids recalculating on
    // every unrelated render.
    const { balances, transactions } = React.useMemo(() => {
        if (!currentGroup) {
            return { balances: [] as Balance[], transactions: [] as Transaction[] };
        }
        return calculateBalances(currentGroup);
    }, [currentGroup]);

    if (!currentGroup || (!!id && currentGroup.id !== id)) {
        return (
            <ScreenWrapper>
                <View style={styles.center}>
                    <Text style={styles.loadingText}>{i18n.t('loading')}</Text>
                </View>
            </ScreenWrapper>
        );
    }

    // Check if current user is pending
    const currentUserMember = currentGroup.members.find(m => m.id === userId);
    const isPending = currentUserMember?.status === 'pending';

    const handleCheckStatus = async () => {
        if (!id || checkingStatusRef.current) return;

        checkingStatusRef.current = true;
        setCheckingStatus(true);
        try {
            const status = await checkGroupStatus(id);

            if (status === 'pending') {
                Alert.alert(i18n.t('approvalPending'), i18n.t('stillPendingApproval'));
            } else if (status === 'active') {
                Alert.alert(i18n.t('approvedTitle'), i18n.t('approvedMessage'));
            } else if (status === 'not_found') {
                Alert.alert(
                    i18n.t('error'),
                    i18n.t('groupNotFound'),
                    [{ text: i18n.t('ok'), onPress: () => router.replace('/') }]
                );
            } else if (status === 'not_member') {
                Alert.alert(
                    i18n.t('error'),
                    i18n.t('membershipRemoved'),
                    [{ text: i18n.t('ok'), onPress: () => router.replace('/') }]
                );
            } else {
                Alert.alert(i18n.t('error'), i18n.t('statusCheckError'));
            }
        } finally {
            checkingStatusRef.current = false;
            setCheckingStatus(false);
        }
    };

    if (isPending) {
        return (
            <ScreenWrapper>
                <Stack.Screen options={{ headerShown: false }} />
                <View style={styles.center}>
                    <Ionicons name="time-outline" size={64} color="#F59E0B" style={{ marginBottom: 16 }} />
                    <Text style={[styles.headerTitle, { marginBottom: 8 }]}>{i18n.t('approvalPending')}</Text>
                    <Text style={[styles.subtitle, { paddingHorizontal: 32 }]}>
                        {i18n.t('waitApprovalMessage', { groupName: currentGroup.name })}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 12, marginTop: 32 }}>
                        <TouchableOpacity
                            style={[styles.button, { backgroundColor: '#334155', paddingHorizontal: 20, paddingVertical: 12 }]}
                            onPress={() => router.replace('/')}
                        >
                            <Text style={styles.buttonText}>{i18n.t('backToHome')}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[styles.button, { backgroundColor: '#4F46E5', paddingHorizontal: 20, paddingVertical: 12 }, checkingStatus && { opacity: 0.7 }]}
                            onPress={handleCheckStatus}
                            disabled={checkingStatus}
                            testID="button-check-status"
                            accessibilityRole="button"
                            accessibilityState={{ disabled: checkingStatus, busy: checkingStatus }}
                        >
                            <Text style={styles.buttonText}>
                                {checkingStatus ? i18n.t('checkingStatus') : i18n.t('checkStatus')}
                            </Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </ScreenWrapper>
        );
    }

    const openAddExpense = () => {
        setEditingExpense(null);
        setExpenseTitle('');
        setExpenseAmount('');
        setExpenseDate(toDateInputValue());
        setPaidBy('');
        setSplitAmong(
            currentGroup.members
                .filter(m => m.status !== 'pending')
                .map(m => m.id)
        );
        setShowAddExpense(true);
    };

    const openEditExpense = (expense: Expense) => {
        setEditingExpense(expense);
        setExpenseTitle(expense.title);
        setExpenseAmount(formatAmount(expense.amount, i18n.locale));
        setExpenseDate(expense.dateString && isValidDateInput(expense.dateString)
            ? expense.dateString
            : toDateInputValue(new Date(expenseCreatedAt(expense))));
        setPaidBy(expense.paidBy);
        setSplitAmong(expense.splitAmong);
        setShowAddExpense(true);
    };

    const handleSaveExpense = async () => {
        if (savingExpenseRef.current) return;

        savingExpenseRef.current = true;
        setSavingExpense(true);

        try {
            if (!currentGroup.currency) {
                Alert.alert(i18n.t('error'), i18n.t('setCurrencyFirst'));
                return;
            }

            // A new expense only allows active members. Editing keeps whoever
            // was already in the split (including members who left), otherwise
            // correcting a title would silently change past balances.
            const allowedMembers = editingExpense
                ? new Set(currentGroup.members.map(m => m.id))
                : new Set(
                    currentGroup.members
                        .filter(m => (m.status ?? 'active') === 'active')
                        .map(m => m.id)
                );
            const validSplitAmong = splitAmong.filter(memberId => allowedMembers.has(memberId));

            if (!expenseTitle.trim() || !expenseAmount || !paidBy || validSplitAmong.length === 0) {
                Alert.alert(i18n.t('error'), i18n.t('fillAllFields'));
                return;
            }

            if (!allowedMembers.has(paidBy)) {
                Alert.alert(i18n.t('error'), i18n.t('fillAllFields'));
                return;
            }

            const parsedMinor = parseCurrencyAmount(expenseAmount, currency);

            if (parsedMinor === null) {
                Alert.alert(i18n.t('error'), i18n.t('invalidAmount'));
                return;
            }

            const parsedAmount = fromMinorUnits(parsedMinor, currency);
            const dateTimestamp = parseDateInput(expenseDate).getTime();

            if (editingExpense) {
                const result = await updateExpense(editingExpense.id, {
                    title: expenseTitle.trim(),
                    amount: parsedAmount,
                    paidBy,
                    splitAmong: validSplitAmong,
                    date: dateTimestamp,
                    dateString: expenseDate
                });

                if (!result.success) {
                    const messageKey = result.status === 'settlement_immutable'
                        ? 'editBlockedSettlement'
                        : 'editBlockedSettled';
                    Alert.alert(i18n.t('error'), i18n.t(messageKey));
                    return;
                }
            } else {
                await addExpense(expenseTitle.trim(), parsedAmount, paidBy, validSplitAmong, dateTimestamp, expenseDate);
            }

            setShowAddExpense(false);
            setEditingExpense(null);
            setExpenseTitle('');
            setExpenseAmount('');
            setExpenseDate(toDateInputValue());
            setPaidBy('');
        } finally {
            savingExpenseRef.current = false;
            setSavingExpense(false);
        }
    };

    const closeExpenseModal = () => {
        setShowAddExpense(false);
        setEditingExpense(null);
    };

    const handleAddExpensePress = () => {
        setIsFabExpanded(false);

        if (!hasCurrency) {
            if (currentGroup?.ownerId === userId) {
                Alert.alert(
                    i18n.t('currency'),
                    i18n.t('setCurrencyFirst'),
                    [
                        { text: i18n.t('cancel'), style: 'cancel' },
                        {
                            text: i18n.t('groupSettings'),
                            onPress: () => router.push('/group/settings')
                        }
                    ]
                );
            } else {
                Alert.alert(i18n.t('currency'), i18n.t('currencyOwnerSet'));
            }
            return;
        }

        openAddExpense();
    };

    const handleAddMember = async () => {
        if (savingMemberRef.current) return;

        const name = newMemberName.trim();
        if (!name) return;

        savingMemberRef.current = true;
        setSavingMember(true);

        try {
            const result = await addMember(name);
            if (!result.success) {
                Alert.alert(
                    i18n.t('error'),
                    i18n.t(result.status === 'name_reserved' ? 'nameReservedOwner' : 'nameTaken')
                );
                return;
            }

            setShowAddMember(false);
            setNewMemberName('');
        } finally {
            savingMemberRef.current = false;
            setSavingMember(false);
        }
    };

    const toggleSplitMember = (memberId: string) => {
        if (splitAmong.includes(memberId)) {
            setSplitAmong(splitAmong.filter(id => id !== memberId));
        } else {
            setSplitAmong([...splitAmong, memberId]);
        }
    };

    const handleSettleUp = (fromName: string, toName: string, amount: number) => {
        if (!currentGroup.currency) {
            Alert.alert(i18n.t('error'), i18n.t('setCurrencyFirst'));
            return;
        }

        const fromMember = currentGroup.members.find(m => m.name === fromName);
        const toMember = currentGroup.members.find(m => m.name === toName);

        if (!fromMember || !toMember) return;

        Alert.alert(
            i18n.t('settleUp'),
            i18n.t('confirmSettle', { amount: formatCurrencyAmount(amount, currency, i18n.locale), from: fromName, to: toName }),
            [
                { text: i18n.t('cancel'), style: "cancel" },
                {
                    text: i18n.t('save'),
                    onPress: async () => {
                        if (savingExpenseRef.current) return;

                        savingExpenseRef.current = true;
                        setSavingExpense(true);

                        try {
                            await addExpense(
                                i18n.t('settlement'),
                                amount,
                                fromMember.id,
                                [toMember.id],
                                Date.now(),
                                toDateInputValue(),
                                { settlement: true }
                            );
                        } finally {
                            savingExpenseRef.current = false;
                            setSavingExpense(false);
                        }
                    }
                }
            ]
        );
    };

    return (
        <ScreenWrapper>
            {/* ... (Header) ... */}
            <Stack.Screen options={{ headerShown: false }} />

            {/* Custom Header - Compact */}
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
                <View style={styles.headerContent}>
                    <Text style={styles.headerTitle}>{currentGroup.name}</Text>
                </View>
                <View style={styles.headerActions}>
                    <SyncIndicator status={syncStatus} variant="icon" size="medium" />
                    <TouchableOpacity
                        onPress={() => router.push('/group/settings')}
                        style={styles.settingsButton}
                        accessibilityRole="button"
                        accessibilityLabel={i18n.t('groupSettings')}
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    >
                        <Ionicons name="settings-outline" size={24} color="#F8FAFC" />
                        {/* Show dot if there are pending requests */}
                        {currentGroup.ownerId === userId && currentGroup.members.some(m => m.status === 'pending') && (
                            <View style={styles.notificationDot} />
                        )}
                    </TouchableOpacity>
                </View>
            </View>

            {/* ... (Group Info) ... */}
            <View style={styles.groupInfoContainer}>
                <View style={styles.groupImageContainer}>
                    {currentGroup.imageUrl ? (
                        <Image source={{ uri: currentGroup.imageUrl }} style={styles.groupImageSquare} />
                    ) : (
                        <View style={styles.groupImagePlaceholder}>
                            <Ionicons name="people" size={32} color="#94A3B8" />
                        </View>
                    )}
                </View>
                <View style={styles.totalContainer}>
                    <Text style={styles.statLabel}>{i18n.t('totalExpenses')}</Text>
                    <Text style={styles.statValue}>
                        {formatCurrencyMinor(currentGroup.expenses.filter(e => !isSettlement(e)).reduce((sum: number, e: any) => sum + toMinorUnits(e.amount, currency), 0), currency, i18n.locale)}
                    </Text>
                </View>
            </View>

            {!hasCurrency && (
                <View style={styles.currencyBanner}>
                    <Ionicons name="cash-outline" size={16} color="#F59E0B" />
                    <Text style={styles.currencyBannerText}>
                        {currentGroup.ownerId === userId
                            ? i18n.t('setCurrencyFirst')
                            : i18n.t('currencyOwnerSet')}
                    </Text>
                </View>
            )}

            {/* ... (Tabs) ... */}
            <View style={styles.tabs}>
                <TouchableOpacity
                    style={[styles.tab, activeTab === 'expenses' && styles.activeTab]}
                    onPress={() => setActiveTab('expenses')}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: activeTab === 'expenses' }}
                >
                    <Text style={[styles.tabText, activeTab === 'expenses' && styles.activeTabText]}>{i18n.t('expenses')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                    style={[styles.tab, activeTab === 'balances' && styles.activeTab]}
                    onPress={() => setActiveTab('balances')}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: activeTab === 'balances' }}
                >
                    <Text style={[styles.tabText, activeTab === 'balances' && styles.activeTabText]}>{i18n.t('balances')}</Text>
                </TouchableOpacity>
            </View>

            {/* ... (Content) ... */}
            <View style={styles.contentContainer}>
                {activeTab === 'expenses' ? (
                    <SectionList<Expense, ExpenseSection>
                        sections={expenseSections}
                        keyExtractor={item => item.id}
                        stickySectionHeadersEnabled={false}
                        renderItem={({ item }) => {
                            const settlement = isSettlement(item);
                            const displayTitle = settlement ? i18n.t('settlement') : item.title;
                            const editDecision = canEditExpense(currentGroup, item, userId);
                            const deleteDecision = canDeleteExpense(currentGroup, item, userId);
                            const lockedReason = !deleteDecision.allowed &&
                                (deleteDecision.reason === 'has_later_settlement' || deleteDecision.reason === 'settlement_owner_only')
                                ? deleteDecision.reason
                                : null;
                            const hasActions = editDecision.allowed || deleteDecision.allowed || lockedReason !== null;

                            return (
                                <View style={[styles.expenseItem, settlement && styles.settlementItem]}>
                                    <View style={[styles.expenseIcon, settlement && styles.settlementIcon]}>
                                        <Ionicons
                                            name={settlement ? "checkmark" : "receipt-outline"}
                                            size={18}
                                            color={settlement ? "#35b288" : "#94A3B8"}
                                        />
                                    </View>
                                    <View style={styles.expenseDetails}>
                                        <Text style={styles.expenseTitle}>{displayTitle}</Text>
                                        <Text style={styles.expensePayer} numberOfLines={1} ellipsizeMode="tail">
                                            {i18n.t('paidBy')} <Text style={{ color: '#818CF8', fontWeight: 'bold' }}>{currentGroup.members.find((m: any) => m.id === item.paidBy)?.name || i18n.t('unknown')}</Text>
                                        </Text>
                                        <Text style={styles.expenseParticipants} numberOfLines={1} ellipsizeMode="tail">
                                            {i18n.t('for')} {item.splitAmong.map(id => currentGroup.members.find(m => m.id === id)?.name).join(', ')}
                                        </Text>
                                    </View>
                                    <View style={styles.expenseRight}>
                                        <Text
                                            style={[styles.expenseAmount, settlement && styles.settlementAmount]}
                                            numberOfLines={1}
                                        >
                                            {formatCurrencyAmount(item.amount, currency, i18n.locale)}
                                        </Text>
                                        {hasActions && (
                                            <View style={styles.expenseActions}>
                                                {/* Editing follows the same policy as deleting: creator or
                                                    owner, and only while no later settlement exists. */}
                                                {editDecision.allowed && (
                                                    <TouchableOpacity
                                                        onPress={() => openEditExpense(item)}
                                                        style={styles.deleteButton}
                                                        testID={`edit-expense-${item.id}`}
                                                        accessibilityRole="button"
                                                        accessibilityLabel={`${i18n.t('editExpense')}: ${item.title}`}
                                                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                                    >
                                                        <Ionicons name="pencil-outline" size={18} color="#818CF8" />
                                                    </TouchableOpacity>
                                                )}

                                                {/* Delete is blocked when a later settlement depends on
                                                    this expense, and settlements are owner-only. */}
                                                {deleteDecision.allowed && (
                                                    <TouchableOpacity
                                                        onPress={() => {
                                                            Alert.alert(
                                                                i18n.t('remove'),
                                                                i18n.t('confirmDelete'),
                                                                [
                                                                    { text: i18n.t('cancel'), style: 'cancel' },
                                                                    {
                                                                        text: i18n.t('remove'),
                                                                        style: 'destructive',
                                                                        onPress: async () => {
                                                                            const result = await deleteExpense(item.id);
                                                                            if (!result.success) {
                                                                                Alert.alert(i18n.t('error'), i18n.t('deleteBlockedSettled'));
                                                                            }
                                                                        }
                                                                    }
                                                                ]
                                                            );
                                                        }}
                                                        style={styles.deleteButton}
                                                        testID={`delete-expense-${item.id}`}
                                                        accessibilityRole="button"
                                                        accessibilityLabel={`${i18n.t('remove')}: ${item.title}`}
                                                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                                    >
                                                        <Ionicons name="trash-outline" size={18} color="#EF4444" />
                                                    </TouchableOpacity>
                                                )}

                                                {lockedReason && (
                                                    <TouchableOpacity
                                                        onPress={() => {
                                                            Alert.alert(
                                                                i18n.t('lockedExpenseTitle'),
                                                                i18n.t(
                                                                    lockedReason === 'settlement_owner_only'
                                                                        ? 'deleteBlockedSettlementOwner'
                                                                        : 'lockedExpenseMessage'
                                                                )
                                                            );
                                                        }}
                                                        style={styles.deleteButton}
                                                        testID={`delete-blocked-${item.id}`}
                                                        accessibilityRole="button"
                                                        accessibilityLabel={i18n.t(
                                                            lockedReason === 'settlement_owner_only'
                                                                ? 'deleteBlockedSettlementOwner'
                                                                : 'deleteBlockedSettled'
                                                        )}
                                                        accessibilityHint={i18n.t('lockedExpenseHint')}
                                                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                                    >
                                                        <Ionicons name="lock-closed-outline" size={18} color="#64748B" />
                                                    </TouchableOpacity>
                                                )}
                                            </View>
                                        )}
                                    </View>
                                </View>
                            );
                        }}
                        renderSectionHeader={({ section }) => (
                            <View style={styles.dayHeader}>
                                <Text style={styles.dayTitle}>{section.title}</Text>
                                {section.total > 0 && (
                                    <Text style={styles.dayTotal}>
                                        {formatCurrencyMinor(section.total, currency, i18n.locale)}
                                    </Text>
                                )}
                            </View>
                        )}
                        ListEmptyComponent={
                            <View style={styles.emptyState}>
                                <Ionicons name="receipt-outline" size={36} color="#475569" />
                                <Text style={styles.emptyText}>{i18n.t('noExpenses')}</Text>
                                {isActiveMember && (
                                    <TouchableOpacity
                                        style={styles.emptyAction}
                                        onPress={handleAddExpensePress}
                                        accessibilityRole="button"
                                        accessibilityLabel={i18n.t('addExpense')}
                                    >
                                        <Ionicons name="add" size={16} color="#0F172A" />
                                        <Text style={styles.emptyActionText}>{i18n.t('addExpense')}</Text>
                                    </TouchableOpacity>
                                )}
                            </View>
                        }
                        contentContainerStyle={styles.listContent}
                        showsVerticalScrollIndicator={false}
                    />
                ) : (
                    <ScrollView style={styles.scrollContent} contentContainerStyle={{ paddingBottom: 100 }} showsVerticalScrollIndicator={false}>
                        <Text style={styles.sectionTitle}>{i18n.t('netBalances')}</Text>
                        {balances.length === 0 ? (
                            <Text style={styles.emptyText}>{i18n.t('noMembers')}</Text>
                        ) : (
                            balances.map(b => {
                                const isZero = Math.abs(b.balance) < 0.005;
                                const hint = isZero
                                    ? null
                                    : b.balance > 0
                                        ? i18n.t('toReceive')
                                        : i18n.t('toPay');
                                const sign = isZero ? '' : b.balance > 0 ? '+' : '−';

                                return (
                                    <View
                                        key={b.memberId}
                                        style={styles.balanceItem}
                                        accessible
                                        accessibilityLabel={`${b.memberName}, ${hint ?? i18n.t('allSettled')}, ${formatCurrencyAmount(Math.abs(b.balance), currency, i18n.locale)}`}
                                    >
                                        <View style={styles.balanceInfo}>
                                            <Text style={styles.memberName}>{b.memberName}</Text>
                                            {hint && <Text style={styles.balanceHint}>{hint}</Text>}
                                        </View>
                                        <Text style={[styles.balanceAmount, b.balance >= 0 ? styles.positive : styles.negative]}>
                                            {sign}{formatCurrencyAmount(Math.abs(b.balance), currency, i18n.locale)}
                                        </Text>
                                    </View>
                                );
                            })
                        )}

                        <Text style={[styles.sectionTitle, { marginTop: 20 }]}>{i18n.t('howToSettle')}</Text>
                        {transactions.length === 0 ? (
                            <View style={styles.settledContainer}>
                                <Ionicons name="checkmark-done-circle" size={40} color="#35b288" />
                                <Text style={styles.settledText}>{i18n.t('allSettled')}</Text>
                            </View>
                        ) : (
                            transactions.map((t, index) => (
                                <View key={index} style={styles.transactionItem}>
                                    <View style={styles.transactionInfo}>
                                        <Text style={styles.transactionText}>
                                            <Text style={{ fontWeight: 'bold', color: '#F8FAFC' }}>{t.from}</Text> {i18n.t('pays')} <Text style={{ fontWeight: 'bold', color: '#F8FAFC' }}>{t.to}</Text>
                                        </Text>
                                        <Text style={styles.transactionAmount}>{formatCurrencyAmount(t.amount, currency, i18n.locale)}</Text>
                                    </View>
                                    {isActiveMember && hasCurrency && (
                                        <TouchableOpacity
                                            style={styles.settleButton}
                                            accessibilityRole="button"
                                            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                                            onPress={() => handleSettleUp(t.from, t.to, t.amount)}
                                        >
                                            <Text style={styles.settleButtonText}>{i18n.t('settleUp')}</Text>
                                        </TouchableOpacity>
                                    )}
                                </View>
                            ))
                        )}
                    </ScrollView>
                )}
            </View>

            {/* ... (FABs) ... */}
            {/* Expandable FAB (active members only) */}
            {isActiveMember && (
            <View style={styles.fabContainer}>
                {isFabExpanded && (
                    <>
                        <TouchableOpacity
                            style={[styles.fab, { backgroundColor: '#35b288', marginBottom: 16 }]}
                            onPress={() => {
                                setIsFabExpanded(false);
                                setShowAddMember(true);
                            }}
                            testID="fab-add-member"
                            accessibilityRole="button"
                            accessibilityLabel={i18n.t('addMember')}
                        >
                            <Ionicons name="person-add-outline" size={24} color="white" />
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[styles.fab, { backgroundColor: '#fba74f', marginBottom: 16 }]}
                            accessibilityRole="button"
                            accessibilityLabel={i18n.t('addExpense')}
                            testID="fab-add-expense"
                            onPress={handleAddExpensePress}
                        >
                            <Ionicons name="receipt-outline" size={24} color="white" />
                        </TouchableOpacity>
                    </>
                )}
                <TouchableOpacity
                    style={[styles.fab, { backgroundColor: isFabExpanded ? '#475569' : '#fba74f' }]}
                    onPress={() => setIsFabExpanded(!isFabExpanded)}
                    testID="fab-expand"
                    accessibilityRole="button"
                    accessibilityState={{ expanded: isFabExpanded }}
                    accessibilityLabel={isFabExpanded ? i18n.t('close') : i18n.t('addExpense')}
                >
                    {!isFabExpanded && (
                        <LinearGradient
                            colors={['#fba74f', '#e09646']}
                            style={StyleSheet.absoluteFill}
                        />
                    )}
                    <Ionicons name={isFabExpanded ? "close" : "add"} size={30} color="white" />
                </TouchableOpacity>
            </View>
            )}

            {/* ... (Add Expense Modal) ... */}
            <Modal
                visible={showAddExpense}
                animationType="slide"
                transparent
                onRequestClose={closeExpenseModal}
            >
                <KeyboardAvoidingView
                    style={styles.modalOverlay}
                    behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                >
                    <View style={styles.modalContent} accessibilityViewIsModal>
                        <ScrollView
                            style={styles.modalScroll}
                            keyboardShouldPersistTaps="handled"
                            showsVerticalScrollIndicator={false}
                        >
                        <Text style={styles.modalTitle}>{editingExpense ? i18n.t('editExpense') : i18n.t('addExpense')}</Text>
                        <TextInput
                            style={styles.input}
                            testID="input-expense-title"
                            accessibilityLabel={i18n.t('whatFor')}
                            returnKeyType="next"
                            placeholder={i18n.t('whatFor')}
                            placeholderTextColor="#94A3B8"
                            value={expenseTitle}
                            onChangeText={setExpenseTitle}
                        />
                        <TextInput
                            style={styles.input}
                            testID="input-expense-amount"
                            accessibilityLabel={`${i18n.t('amount')} (${currency})`}
                            returnKeyType="done"
                            placeholder={`${i18n.t('amount')} (${currency})`}
                            placeholderTextColor="#94A3B8"
                            keyboardType="decimal-pad"
                            value={expenseAmount}
                            onChangeText={(text) => {
                                // Keep digits and both separators;
                                // parseCurrencyAmount validates on submit.
                                setExpenseAmount(text.replace(/[^0-9.,]/g, ''));
                            }}
                        />

                        <Text style={styles.label}>{i18n.t('date')}</Text>
                        <TouchableOpacity
                            style={[styles.input, styles.dateField]}
                            onPress={() => setShowDatePicker(true)}
                            accessibilityRole="button"
                            accessibilityLabel={`${i18n.t('date')}: ${formatDateString(expenseDate, i18n.locale)}`}
                        >
                            <Text style={styles.dateText}>{formatDateString(expenseDate, i18n.locale)}</Text>
                            <Ionicons name="calendar-outline" size={18} color="#94A3B8" />
                        </TouchableOpacity>
                        {showDatePicker && (
                            <DateTimePicker
                                value={parseDateInput(expenseDate)}
                                mode="date"
                                display="default"
                                onChange={(event, selectedDate) => {
                                    setShowDatePicker(false);
                                    if (selectedDate) {
                                        setExpenseDate(toDateInputValue(selectedDate));
                                    }
                                }}
                            />
                        )}

                        <Text style={styles.label}>{i18n.t('paidBy')}</Text>
                        <View style={styles.chips}>
                            {currentGroup.members.filter(m => (m.status ?? 'active') === 'active').map(m => (
                                <TouchableOpacity
                                    key={m.id}
                                    style={[styles.chip, paidBy === m.id && styles.activeChip]}
                                    onPress={() => setPaidBy(m.id)}
                                    accessibilityRole="radio"
                                    accessibilityState={{ selected: paidBy === m.id }}
                                    accessibilityLabel={m.name}
                                    hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                                >
                                    <Text style={[styles.chipText, paidBy === m.id && styles.activeChipText]}>{m.name}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>

                        <Text style={styles.label}>{i18n.t('splitAmong')}</Text>
                        <View style={styles.chips}>
                            {currentGroup.members.filter(m => (m.status ?? 'active') === 'active').map(m => (
                                <TouchableOpacity
                                    key={m.id}
                                    style={[styles.chip, splitAmong.includes(m.id) && styles.activeChip]}
                                    onPress={() => toggleSplitMember(m.id)}
                                    accessibilityRole="checkbox"
                                    accessibilityState={{ checked: splitAmong.includes(m.id) }}
                                    accessibilityLabel={m.name}
                                    hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                                >
                                    <Text style={[styles.chipText, splitAmong.includes(m.id) && styles.activeChipText]}>{m.name}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>

                        </ScrollView>
                        <View style={styles.modalButtons}>
                            <TouchableOpacity style={styles.cancelButton} onPress={closeExpenseModal}>
                                <Text style={styles.cancelButtonText}>{i18n.t('cancel')}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.saveButton, savingExpense && { opacity: 0.7 }]}
                                onPress={handleSaveExpense}
                                disabled={savingExpense}
                            >
                                <LinearGradient
                                    colors={['#fba74f', '#e09646']}
                                    style={styles.gradientButton}
                                >
                                    <Text style={styles.saveButtonText}>
                                        {savingExpense ? `${i18n.t('save')}...` : i18n.t('save')}
                                    </Text>
                                </LinearGradient>
                            </TouchableOpacity>
                        </View>
                    </View>
                </KeyboardAvoidingView>
            </Modal>

            {/* ... (Add Member Modal) ... */}
            <Modal
                visible={showAddMember}
                animationType="fade"
                transparent
                onRequestClose={() => setShowAddMember(false)}
            >
                <KeyboardAvoidingView
                    style={styles.modalOverlay}
                    behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                >
                    <View style={styles.modalContent} accessibilityViewIsModal>
                        <ScrollView
                            style={styles.modalScroll}
                            keyboardShouldPersistTaps="handled"
                            showsVerticalScrollIndicator={false}
                        >
                        <Text style={styles.modalTitle}>{i18n.t('addMember')}</Text>
                        <TextInput
                            style={styles.input}
                            placeholder={i18n.t('namePlaceholder')}
                            placeholderTextColor="#94A3B8"
                            value={newMemberName}
                            onChangeText={setNewMemberName}
                            maxLength={16}
                        />
                        </ScrollView>
                        <View style={styles.modalButtons}>
                            <TouchableOpacity style={styles.cancelButton} onPress={() => setShowAddMember(false)}>
                                <Text style={styles.cancelButtonText}>{i18n.t('cancel')}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.saveButton, savingMember && { opacity: 0.7 }]}
                                onPress={handleAddMember}
                                disabled={savingMember}
                            >
                                <LinearGradient
                                    colors={['#35b288', '#22a699']}
                                    style={styles.gradientButton}
                                >
                                    <Text style={styles.saveButtonText}>
                                        {savingMember ? `${i18n.t('add')}...` : i18n.t('add')}
                                    </Text>
                                </LinearGradient>
                            </TouchableOpacity>
                        </View>
                    </View>
                </KeyboardAvoidingView>
            </Modal>

            {/* Settings Modal Removed */}
        </ScreenWrapper>
    );
}

const styles = StyleSheet.create({
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    loadingText: { color: '#94A3B8', marginTop: 10 },
    header: {
        paddingHorizontal: 16,
        paddingVertical: 12,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 8,
    },
    backButton: { padding: 4 },
    headerContent: { alignItems: 'center' },
    headerTitle: { fontSize: 22, fontWeight: 'bold', color: '#F8FAFC' },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    settingsButton: { padding: 4 },
    groupInfoContainer: {
        flexDirection: 'row',
        paddingHorizontal: 16,
        paddingBottom: 16,
        alignItems: 'center',
        gap: 12,
    },
    groupImageContainer: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 8,
        elevation: 5,
    },
    groupImageSquare: { width: 80, height: 80, borderRadius: 16, resizeMode: 'cover' },
    groupImagePlaceholder: { width: 80, height: 80, borderRadius: 16, backgroundColor: '#1E293B', justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: '#334155' },
    totalContainer: { flex: 1, alignItems: 'flex-end' },
    currencyBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        backgroundColor: 'rgba(245, 158, 11, 0.12)',
        borderColor: 'rgba(245, 158, 11, 0.35)',
        borderWidth: 1,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 8,
        marginHorizontal: 16,
        marginBottom: 8
    },
    currencyBannerText: { flex: 1, color: '#F59E0B', fontSize: 12 },
    statLabel: { color: '#94A3B8', fontSize: 13 },
    statValue: { fontSize: 32, fontWeight: 'bold', color: '#F8FAFC' },
    tabs: {
        flexDirection: 'row',
        marginHorizontal: 16,
        backgroundColor: '#1E293B',
        borderRadius: 12,
        padding: 3,
        marginBottom: 12,
    },
    tab: { flex: 1, padding: 10, alignItems: 'center', borderRadius: 10 },
    activeTab: { backgroundColor: '#334155' },
    tabText: { color: '#94A3B8', fontWeight: '600', fontSize: 13 },
    activeTabText: { color: '#F8FAFC' },
    contentContainer: { flex: 1 },
    listContent: { paddingHorizontal: 16, paddingBottom: 100 },
    scrollContent: { paddingHorizontal: 16 },
    dayHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, paddingTop: 10, paddingBottom: 6 },
    dayTitle: { color: '#94A3B8', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
    dayTotal: { color: '#94A3B8', fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
    emptyState: { alignItems: 'center', marginTop: 36, gap: 12 },
    emptyAction: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#35b288', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12 },
    emptyActionText: { color: '#0F172A', fontWeight: '700', fontSize: 14 },
    expenseItem: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1E293B', padding: 12, borderRadius: 14, marginBottom: 10, borderWidth: 1, borderColor: '#334155' },
    settlementItem: { backgroundColor: 'rgba(53, 178, 136, 0.1)', borderColor: 'rgba(53, 178, 136, 0.2)' },
    expenseIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#334155', justifyContent: 'center', alignItems: 'center', marginRight: 12 },
    settlementIcon: { backgroundColor: 'rgba(53, 178, 136, 0.2)' },
    expenseDetails: { flex: 1, minWidth: 0 },
    expenseTitle: { fontSize: 15, fontWeight: '600', color: '#F8FAFC' },
    expensePayer: { fontSize: 13, color: '#94A3B8', marginTop: 2 },
    expenseParticipants: { fontSize: 11, color: '#94A3B8', marginTop: 2 },
    expenseRight: { alignItems: 'flex-end', flexShrink: 0, marginLeft: 8 },
    expenseActions: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
    expenseAmount: { fontSize: 15, fontWeight: 'bold', color: '#F8FAFC' },
    expenseDate: { fontSize: 10, color: '#94A3B8', marginTop: 4 },
    deleteButton: { marginLeft: 4, padding: 4 },
    settlementAmount: { color: '#35b288' },
    emptyText: { textAlign: 'center', color: '#94A3B8', marginTop: 20 },
    balanceInfo: { flex: 1 },
    balanceHint: { color: '#94A3B8', fontSize: 11, marginTop: 1 },
    balanceItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 9, borderBottomWidth: 1, borderColor: '#334155' },
    memberName: { fontSize: 15, color: '#E2E8F0', fontWeight: '500' },
    balanceAmount: { fontSize: 15, fontWeight: 'bold' },
    positive: { color: '#35b288' },
    negative: { color: '#EF4444' },
    sectionTitle: { fontSize: 16, fontWeight: 'bold', color: '#F8FAFC', marginBottom: 12 },
    transactionItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#1E293B', padding: 14, borderRadius: 14, marginBottom: 10, borderWidth: 1, borderColor: '#334155' },
    transactionInfo: { flex: 1 },
    transactionText: { color: '#94A3B8', fontSize: 13 },
    transactionAmount: { fontSize: 16, fontWeight: 'bold', color: '#F8FAFC', marginTop: 4 },
    settleButton: { backgroundColor: '#35b288', paddingHorizontal: 14, paddingVertical: 6, borderRadius: 8 },
    settleButtonText: { color: '#0F172A', fontWeight: 'bold', fontSize: 13 },
    settledContainer: { alignItems: 'center', marginTop: 30 },
    settledText: { color: '#35b288', fontSize: 16, fontWeight: 'bold', marginTop: 10 },
    fabContainer: { position: 'absolute', bottom: 60, right: 16, alignItems: 'center' },
    fab: { width: 52, height: 52, borderRadius: 26, justifyContent: 'center', alignItems: 'center', elevation: 5, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 4, overflow: 'hidden' },
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'center', padding: 16 },
    modalContent: { backgroundColor: '#1E293B', borderRadius: 20, padding: 20, borderWidth: 1, borderColor: '#334155', maxHeight: '85%', width: '100%' },
    modalScroll: { flexGrow: 0, flexShrink: 1 },
    modalTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 20, textAlign: 'center', color: '#F8FAFC' },
    input: { backgroundColor: '#0F172A', borderWidth: 1, borderColor: '#334155', borderRadius: 12, padding: 14, marginBottom: 14, fontSize: 15, color: '#F8FAFC' },
    dateField: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    dateText: { color: '#F8FAFC', paddingVertical: 4 },
    label: { fontSize: 13, fontWeight: '600', color: '#94A3B8', marginBottom: 10 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 16 },
    chip: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 18, backgroundColor: '#334155', marginRight: 8, marginBottom: 8, borderWidth: 1, borderColor: '#475569' },
    activeChip: { backgroundColor: '#4F46E5', borderColor: '#6366F1' },
    chipText: { color: '#CBD5E1', fontSize: 13 },
    activeChipText: { color: 'white', fontWeight: '600' },
    modalButtons: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 8 },
    cancelButton: { padding: 14, marginRight: 10 },
    cancelButtonText: { color: '#94A3B8', fontSize: 15 },
    saveButton: { borderRadius: 12, overflow: 'hidden' },
    saveButtonText: { color: '#1E293B', fontWeight: 'bold', fontSize: 15 },
    gradientButton: { paddingVertical: 12, paddingHorizontal: 20 },
    settingsSection: { marginBottom: 24 },
    membersContainer: { backgroundColor: '#0F172A', borderRadius: 12, padding: 4, borderWidth: 1, borderColor: '#334155' },
    memberItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 8, borderBottomWidth: 1, borderColor: '#334155' },
    memberInfo: { flexDirection: 'row', alignItems: 'center', flex: 1 },
    memberAvatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#4F46E5', justifyContent: 'center', alignItems: 'center', marginRight: 10 },
    memberAvatarText: { color: '#FFF', fontSize: 14, fontWeight: '600' },
    imagePickerContainer: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
    pickImageButton: { backgroundColor: '#334155', padding: 10, borderRadius: 8, marginRight: 12, flexDirection: 'row', alignItems: 'center' },
    pickImageText: { color: '#F8FAFC', fontSize: 13 },
    previewImage: { width: 50, height: 50, borderRadius: 8 },
    dangerZone: { borderTopWidth: 1, borderTopColor: '#334155', marginTop: 20, paddingTop: 16, backgroundColor: 'rgba(239, 68, 68, 0.05)', borderRadius: 12, padding: 12, marginHorizontal: -4 },
    dangerZoneDescription: { fontSize: 12, color: '#94A3B8', marginBottom: 12, lineHeight: 16 },
    deleteGroupButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#EF4444', padding: 12, borderRadius: 10, gap: 8 },
    deleteGroupButtonText: { color: '#FFF', fontSize: 14, fontWeight: '600' },
    notificationDot: {
        position: 'absolute',
        top: 0,
        right: 0,
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: '#F59E0B',
        borderWidth: 1,
        borderColor: '#1E293B'
    },
    subtitle: { fontSize: 14, color: '#94A3B8', textAlign: 'center', lineHeight: 20 },
    button: { borderRadius: 12, overflow: 'hidden' },
    buttonText: { color: 'white', fontWeight: 'bold', fontSize: 15 }
});
