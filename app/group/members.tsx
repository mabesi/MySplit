import React, { useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, TextInput, Modal, Alert, KeyboardAvoidingView, ScrollView, Platform } from 'react-native';
import { useRouter, Stack } from 'expo-router';
import { useGroup } from '../../context/GroupContext';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import i18n from '../../i18n/translations';
import { ScreenWrapper } from '../../components/ScreenWrapper';

export default function MembersScreen() {
    const router = useRouter();
    const { currentGroup, addMember, removeMember, approveMember, rejectMember, userId } = useGroup();
    const [showAddMember, setShowAddMember] = useState(false);
    const [newMemberName, setNewMemberName] = useState('');
    const [savingMember, setSavingMember] = useState(false);
    const savingMemberRef = useRef(false);

    if (!currentGroup) {
        // A deep link or a reload can mount this screen before the group is
        // hydrated; a blank screen looks broken, so show the loading state.
        return (
            <ScreenWrapper>
                <View style={styles.center}>
                    <Text style={styles.loadingText}>{i18n.t('loading')}</Text>
                </View>
            </ScreenWrapper>
        );
    }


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

    const handleApproveMember = async (memberId: string) => {
        const result = await approveMember(memberId);
        if (result.success) return;

        const messageKey = result.status === 'name_reserved'
            ? 'nameReservedOwner'
            : result.status === 'name_taken'
                ? 'nameTaken'
                : 'joinError';

        Alert.alert(i18n.t('error'), i18n.t(messageKey));
    };

    const handleRemoveMember = (memberId: string, memberName: string) => {
        Alert.alert(
            i18n.t('remove'),
            i18n.t('removeMemberConfirm', { name: memberName }),
            [
                { text: i18n.t('cancel'), style: "cancel" },
                {
                    text: i18n.t('remove'),
                    style: "destructive",
                    onPress: async () => await removeMember(memberId)
                }
            ]
        );
    };

    const handleRejectMember = (memberId: string, memberName: string) => {
        Alert.alert(
            i18n.t('reject'),
            i18n.t('rejectMemberConfirm', { name: memberName }),
            [
                { text: i18n.t('cancel'), style: "cancel" },
                {
                    text: i18n.t('reject'),
                    style: "destructive",
                    onPress: async () => await rejectMember(memberId)
                }
            ]
        );
    };

    // 'left' members keep their history but leave the active list.
    const activeMembers = currentGroup.members.filter(m => (m.status ?? 'active') === 'active');
    const pendingMembers = currentGroup.members.filter(m => m.status === 'pending');
    const leftMembers = currentGroup.members.filter(m => m.status === 'left');
    const isOwner = currentGroup.ownerId === userId;
    const isActiveMember = Array.isArray(currentGroup.activeMemberIds)
        ? currentGroup.activeMemberIds.includes(userId)
        : activeMembers.some(m => m.id === userId);

    return (
        <ScreenWrapper>
            <Stack.Screen options={{ headerShown: false }} />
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
                <Text style={styles.headerTitle}>{i18n.t('members')}</Text>
                <View style={{ width: 24 }} />
            </View>

            <View style={styles.content}>
                {/* Pending Requests */}
                {isOwner && pendingMembers.length > 0 && (
                    <View style={styles.section}>
                        <Text style={[styles.sectionTitle, { color: '#F59E0B' }]}>{i18n.t('pendingRequests')}</Text>
                        <View style={styles.listContainer}>
                            {pendingMembers.map(m => (
                                <View key={m.id} style={styles.memberItem}>
                                    <View style={styles.memberInfo}>
                                        <View style={[styles.avatar, { backgroundColor: '#F59E0B' }]}>
                                            <Text style={[styles.avatarText, { color: '#0F172A' }]}>{m.name.charAt(0).toUpperCase()}</Text>
                                        </View>
                                        <Text style={styles.memberName}>{m.name}</Text>
                                    </View>
                                    <View style={styles.actions}>
                                        <TouchableOpacity
                                            onPress={() => handleApproveMember(m.id)}
                                            accessibilityRole="button"
                                            accessibilityLabel={`${i18n.t('approve')}: ${m.name}`}
                                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                        >
                                            <Ionicons name="checkmark-circle" size={28} color="#35b288" />
                                        </TouchableOpacity>
                                        <TouchableOpacity
                                            onPress={() => handleRejectMember(m.id, m.name)}
                                            accessibilityRole="button"
                                            accessibilityLabel={`${i18n.t('reject')}: ${m.name}`}
                                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                        >
                                            <Ionicons name="close-circle" size={28} color="#EF4444" />
                                        </TouchableOpacity>
                                    </View>
                                </View>
                            ))}
                        </View>
                    </View>
                )}

                {/* Active Members */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>{i18n.t('members')} ({activeMembers.length})</Text>
                    <View style={styles.listContainer}>
                        {activeMembers.map(m => (
                            <View key={m.id} style={styles.memberItem}>
                                <View style={styles.memberInfo}>
                                    <View style={styles.avatar}>
                                        <Text style={styles.avatarText}>{m.name.charAt(0).toUpperCase()}</Text>
                                    </View>
                                    <View>
                                        <Text style={styles.memberName}>{m.name}</Text>
                                        {m.id === currentGroup.ownerId && (
                                            <Text style={styles.roleText}>{i18n.t('owner')}</Text>
                                        )}
                                    </View>
                                </View>
                                {isOwner && m.id !== userId && (
                                    <TouchableOpacity
                                        onPress={() => handleRemoveMember(m.id, m.name)}
                                        accessibilityRole="button"
                                        accessibilityLabel={`${i18n.t('remove')}: ${m.name}`}
                                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                    >
                                        <Ionicons name="trash-outline" size={20} color="#EF4444" />
                                    </TouchableOpacity>
                                )}
                            </View>
                        ))}
                    </View>
                </View>

                {leftMembers.length > 0 && (
                    <View style={styles.section}>
                        <Text style={styles.sectionTitle}>
                            {i18n.t('leftMembers')} ({leftMembers.length})
                        </Text>
                        <View style={styles.listContainer}>
                            {leftMembers.map(m => (
                                <View key={m.id} style={styles.memberItem}>
                                    <View style={styles.memberInfo}>
                                        <View style={[styles.avatar, { backgroundColor: '#475569' }]}>
                                            <Text style={styles.avatarText}>{m.name.charAt(0).toUpperCase()}</Text>
                                        </View>
                                        <View>
                                            <Text style={[styles.memberName, { color: '#94A3B8' }]}>{m.name}</Text>
                                            <Text style={styles.roleText}>{i18n.t('leftStatus')}</Text>
                                        </View>
                                    </View>
                                </View>
                            ))}
                        </View>
                    </View>
                )}
            </View>

            {isActiveMember && (
                <TouchableOpacity
                    style={styles.fab}
                    onPress={() => setShowAddMember(true)}
                    accessibilityRole="button"
                    accessibilityLabel={i18n.t('addMember')}
                >
                    <Ionicons name="person-add" size={24} color="white" />
                </TouchableOpacity>
            )}

            {/* Add Member Modal */}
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
                        <ScrollView style={styles.modalScroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                        <Text style={styles.modalTitle}>{i18n.t('addMember')}</Text>
                        <TextInput
                            style={styles.input}
                            accessibilityLabel={i18n.t('namePlaceholder')}
                            returnKeyType="done"
                            onSubmitEditing={handleAddMember}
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
    backButton: { padding: 4 },
    headerTitle: { fontSize: 18, fontWeight: 'bold', color: '#F8FAFC' },
    content: { flex: 1, padding: 16 },
    section: { marginBottom: 24 },
    sectionTitle: { fontSize: 14, fontWeight: '600', color: '#94A3B8', marginBottom: 12, textTransform: 'uppercase', letterSpacing: 1 },
    listContainer: { backgroundColor: '#1E293B', borderRadius: 16, overflow: 'hidden' },
    memberItem: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: 16,
        borderBottomWidth: 1,
        borderBottomColor: '#334155',
    },
    memberInfo: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#4F46E5', justifyContent: 'center', alignItems: 'center' },
    avatarText: { color: 'white', fontWeight: 'bold', fontSize: 16 },
    memberName: { color: '#F8FAFC', fontSize: 16, fontWeight: '500' },
    roleText: { color: '#94A3B8', fontSize: 12 },
    actions: { flexDirection: 'row', gap: 12 },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    loadingText: { color: '#94A3B8', fontSize: 15 },
    fab: {
        position: 'absolute',
        bottom: 60,
        right: 24,
        width: 56,
        height: 56,
        borderRadius: 28,
        backgroundColor: '#35b288',
        justifyContent: 'center',
        alignItems: 'center',
        elevation: 8,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 4,
    },
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'center', padding: 16 },
    modalContent: { backgroundColor: '#1E293B', borderRadius: 20, padding: 20, borderWidth: 1, borderColor: '#334155', maxHeight: '85%', width: '100%' },
    modalScroll: { flexGrow: 0, flexShrink: 1 },
    modalTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 20, textAlign: 'center', color: '#F8FAFC' },
    input: { backgroundColor: '#0F172A', borderWidth: 1, borderColor: '#334155', borderRadius: 12, padding: 14, marginBottom: 14, fontSize: 15, color: '#F8FAFC' },
    modalButtons: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 8 },
    cancelButton: { padding: 14, marginRight: 10 },
    cancelButtonText: { color: '#94A3B8', fontSize: 15 },
    saveButton: { borderRadius: 12, overflow: 'hidden' },
    saveButtonText: { color: '#0F172A', fontWeight: 'bold', fontSize: 15 },
    gradientButton: { paddingVertical: 12, paddingHorizontal: 20 },
});
