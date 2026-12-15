import { useCallback } from 'react';
import { Alert } from 'react-native';

import { Group, Member } from '../types';
import { LocalGroupStore } from '../services/LocalGroupStore';
import { NewOperation, OperationQueue } from '../services/OperationQueue';
import { StorageService } from '../services/StorageInterface';
import { consumeInvite, getInvite, isInviteUsable } from '../services/InviteService';
import { normalizeCurrency } from '../utils/currency';
import { getDeviceCurrency } from '../utils/deviceCurrency';
import { activityFields, canLeaveGroup, shouldTouchActivity } from '../utils/groupActivity';
import { makeOperationId } from '../utils/ids';
import {
    findNameConflict,
    normalizeGroupMemberIds,
    withMemberIds,
} from '../utils/memberLogic';
import { logger } from '../utils/logger';
import i18n from '../i18n/translations';

interface UseGroupLifecycleOptions {
    storage: StorageService;
    userId: string;
    currentGroup: Group | null;
    currentGroupRef: React.MutableRefObject<Group | null>;
    commitGroup: (group: Group) => void;
    clearCurrentGroup: () => void;
    pendingGroups: React.MutableRefObject<Set<string>>;
    saveGroupLocally: (group: Group) => Promise<void>;
    enqueueOperation: (operation: NewOperation) => Promise<void>;
    addToMyGroups: (groupId: string) => void;
    removeFromMyGroups: (groupId: string) => void;
    ensureMemberIdsMigrated: (group: Group) => void;
    setIsLoading: (value: boolean) => void;
}

/**
 * Ciclo de vida do grupo: criar, carregar, entrar, sair, excluir e atualizar
 * imagem/moeda.
 *
 * O padrão comum às mutações: aplica local → persiste → enfileira, com
 * `pendingGroups` marcado antes dos `await`.
 */
export function useGroupLifecycle({
    storage,
    userId,
    currentGroup,
    currentGroupRef,
    commitGroup,
    clearCurrentGroup,
    pendingGroups,
    saveGroupLocally,
    enqueueOperation,
    addToMyGroups,
    removeFromMyGroups,
    ensureMemberIdsMigrated,
    setIsLoading,
}: UseGroupLifecycleOptions) {
    // ========== CREATE GROUP ==========
    const createGroup = async (name: string, userName: string, currency?: string) => {
        if (!userId) {
            Alert.alert(i18n.t('error'), i18n.t('notAuthenticated'));
            return '';
        }

        setIsLoading(true);

        try {
            const newGroupId = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
            const now = Date.now();

            const newGroup: Group = {
                id: newGroupId,
                name,
                currency: normalizeCurrency(currency || getDeviceCurrency()),
                ownerId: userId,
                createdAt: now,
                updatedAt: now,
                version: 1,
                members: [{
                    id: userId,
                    name: userName,
                    status: 'active'
                }],
                expenses: [],
                memberIds: [userId],
                activeMemberIds: [userId]
            };

            // Save locally first. Mark pending before the write so a snapshot
            // arriving during AsyncStorage I/O cannot overwrite it.
            pendingGroups.current.add(newGroupId);
            await saveGroupLocally(newGroup);

            commitGroup(newGroup);
            addToMyGroups(newGroupId);

            await enqueueOperation({
                id: `create-${newGroupId}`,
                groupId: newGroupId,
                type: 'createGroup',
                payload: {}
            });

            logger.debug(`[CreateGroup] Created group ${newGroupId} locally`);
            return newGroupId;

        } catch (error) {
            logger.error('[CreateGroup] Error:', error);
            Alert.alert(i18n.t('error'), i18n.t('createGroupError'));
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    // ========== GET GROUP ==========
    const getGroup = async (groupId: string): Promise<Group | null> => {
        // Always load from local storage first
        const localGroup = await LocalGroupStore.getGroup(groupId);
        if (localGroup) {
            logger.debug(`[GetGroup] Loaded group ${groupId} from local storage`);
            return localGroup;
        }

        // If not local, try to fetch from server
        try {
            const serverGroup = await storage.getGroup(groupId);
            if (serverGroup) {
                ensureMemberIdsMigrated(serverGroup);
                const normalized = normalizeGroupMemberIds(serverGroup);
                // Save to local storage for future offline access
                await LocalGroupStore.saveGroup(normalized);
                logger.debug(`[GetGroup] Fetched group ${groupId} from server`);
                return normalized;
            }
        } catch (error) {
            logger.error(`[GetGroup] Failed to fetch group ${groupId}:`, error);
            // Let callers distinguish "not found" from "could not fetch"
            // (for example, offline without a cached copy).
            throw error;
        }

        return null;
    };

    // ========== JOIN GROUP ==========
    const joinGroup = async (groupId: string, userName?: string, inviteToken?: string) => {
        if (!userId) return { success: false, status: 'error' as const };
        setIsLoading(true);

        try {
            // Load from local first
            let group: Group | null;
            try {
                group = await getGroup(groupId);
            } catch (error) {
                logger.error('[JoinGroup] Could not load group (offline?):', error);
                return { success: false, status: 'error' as const };
            }

            if (!group) {
                return { success: false, status: 'group_not_found' as const };
            }

            // Check if already a member
            const existingMember = group.members.find(m => m.id === userId);
            if (existingMember) {
                commitGroup(group);
                addToMyGroups(group.id);

                return {
                    success: false,
                    status: 'already_member' as const,
                    memberName: existingMember.name,
                    isActive: (existingMember.status ?? 'active') === 'active'
                };
            }

            // If userName provided, add as member
            if (userName) {
                const trimmedName = userName.trim();
                if (!trimmedName) {
                    return { success: false, status: 'error' as const };
                }

                // Joining requires an invite token: Firestore Rules reject a
                // self-join without a valid one, so fail early with a clear
                // message instead of queueing an operation that will never
                // succeed.
                if (!inviteToken) {
                    return { success: false, status: 'invite_required' as const };
                }

                const conflict = findNameConflict(group, trimmedName);
                if (conflict && conflict.type !== 'virtual') {
                    return {
                        success: false,
                        status: conflict.type === 'owner' ? 'name_reserved' as const : 'name_taken' as const
                    };
                }

                const pendingMember: Member = {
                    id: userId,
                    name: trimmedName,
                    status: 'pending',
                    ...(inviteToken ? { inviteToken } : {})
                };

                group = withMemberIds({
                    ...group,
                    members: [...group.members, pendingMember],
                    updatedAt: Date.now()
                });

                pendingGroups.current.add(groupId);
                await LocalGroupStore.saveGroup(group);
                commitGroup(group);

                await enqueueOperation({
                    id: `join-${groupId}-${userId}`,
                    groupId,
                    type: 'addMember',
                    payload: pendingMember
                });
            } else {
                // Not a member and no name supplied: this is a "preview" call
                // (for example opening /group/:id from a link). Pretending the
                // user joined here used to add the group to `myGroups`; the
                // next snapshot then removed it and ejected the user. Report
                // the missing name so the caller can route to the join form.
                return { success: false, status: 'needs_name' as const };
            }

            addToMyGroups(group.id);

            return { success: true, status: 'joined' as const };
        } catch (error) {
            logger.error('[JoinGroup] Error:', error);
            return { success: false, status: 'error' as const };
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Joins a group using an invite token instead of the raw group id.
     *
     * The token carries the group, so the guest never needs to know or type the
     * id. Validity (expiry, revocation, remaining uses) is checked here because
     * Firestore Rules are still open during development; once they are locked
     * down the same check runs server-side using `member.inviteToken`.
     */
    const joinGroupWithToken = async (token: string, userName: string) => {
        const trimmedToken = token.trim();

        let invite;
        try {
            invite = await getInvite(trimmedToken);
        } catch (error) {
            logger.error('[JoinGroup] Could not load invite:', error);
            return { success: false, status: 'error' as const };
        }

        if (!invite || !isInviteUsable(invite)) {
            return { success: false, status: 'invite_invalid' as const };
        }

        const result = await joinGroup(invite.groupId, userName, trimmedToken);

        if (result.success) {
            await consumeInvite(trimmedToken);
        }

        return { ...result, groupId: invite.groupId, groupName: invite.groupName };
    };

    // ========== GROUP ACTIVITY (TTL) ==========
    const touchGroup = useCallback(async (groupId: string) => {
        // Child effects run before the provider effect that mirrors state into
        // the ref, so fall back to the state captured by this render.
        const base = currentGroupRef.current ?? currentGroup;
        if (!base || base.id !== groupId || !userId) return;

        const now = Date.now();
        if (!shouldTouchActivity(base.lastActivityAt, now)) return;

        const fields = activityFields(now);
        // `expiresAt` é um Timestamp e só existe no servidor; localmente guardamos
        // apenas lastActivityAt, que é o que controla o throttle.
        const updated = { ...base, lastActivityAt: fields.lastActivityAt };
        commitGroup(updated);
        await saveGroupLocally(updated);

        try {
            // Best effort: a failure only means the next open retries.
            await storage.refreshGroupActivity(groupId, fields.lastActivityAt, fields.expiresAt);
            logger.debug(`[Activity] Refreshed group ${groupId} activity`);
        } catch (error) {
            logger.debug('[Activity] Could not refresh group activity:', error);
        }
    }, [userId, commitGroup, currentGroup, currentGroupRef, saveGroupLocally, storage]);

    // ========== LEAVE GROUP ==========
    const leaveGroup = async () => {
        const base = currentGroupRef.current ?? currentGroup;
        if (!base || !userId) return { success: false, status: 'not_member' as const };

        const decision = canLeaveGroup(base, userId);
        if (!decision.allowed) return { success: false, status: decision.reason };

        const members = base.members.map(member =>
            member.id === userId ? { ...member, status: 'left' as const } : member
        );
        const updated = withMemberIds({ ...base, members, updatedAt: Date.now() });

        pendingGroups.current.add(base.id);
        await saveGroupLocally(updated);
        commitGroup(updated);

        await enqueueOperation({
            id: makeOperationId('member-leave'),
            groupId: base.id,
            type: 'leaveGroup',
            payload: { memberId: userId }
        });

        removeFromMyGroups(base.id);
        clearCurrentGroup();

        return { success: true };
    };

    // ========== DELETE GROUP ==========
    const deleteGroup = async () => {
        if (!currentGroup) return;
        const groupId = currentGroup.id;

        // Drop everything that was still pending for this group; the delete
        // supersedes any previous operation. Mark it pending synchronously so
        // an in-flight snapshot cannot resurrect the local copy.
        pendingGroups.current.add(groupId);
        await OperationQueue.removeGroup(groupId);
        await LocalGroupStore.deleteGroup(groupId);

        removeFromMyGroups(groupId);
        clearCurrentGroup();

        await enqueueOperation({
            id: `delete-${groupId}`,
            groupId,
            type: 'deleteGroup',
            payload: {}
        });
    };

    // ========== UPDATE GROUP IMAGE ==========
    const updateGroupImage = async (uri: string) => {
        if (!currentGroup) return;
        const groupId = currentGroup.id;

        const base = currentGroupRef.current ?? currentGroup;
        const updatedGroup = {
            ...base,
            imageUrl: uri,
            updatedAt: Date.now()
        };

        pendingGroups.current.add(groupId);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        logger.debug(`[UpdateImage] Saved thumbnail locally for group ${groupId}`);

        await enqueueOperation({
            id: `update-${groupId}`,
            groupId,
            type: 'updateGroup',
            payload: { imageUrl: uri }
        });
    };

    // ========== UPDATE GROUP CURRENCY ==========
    const updateGroupCurrency = async (currency: string) => {
        if (!currentGroup) return;
        if (currentGroup.ownerId !== userId) return;

        const normalized = normalizeCurrency(currency);
        if (currentGroup.currency === normalized) return;

        const base = currentGroupRef.current ?? currentGroup;
        const updatedGroup = {
            ...base,
            currency: normalized,
            updatedAt: Date.now()
        };

        pendingGroups.current.add(currentGroup.id);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        await enqueueOperation({
            id: makeOperationId('group-currency'),
            groupId: currentGroup.id,
            type: 'updateGroup',
            payload: { currency: normalized }
        });
    };

    // ========== CHECK MEMBERSHIP STATUS (SERVER) ==========
    // O botão "Verificar Status" da tela de aprovação precisa consultar o
    // servidor de verdade: `joinGroup` lê primeiro a cópia local e devolveria
    // "pending" para sempre, sem feedback ao usuário.
    const checkGroupStatus = async (
        groupId: string
    ): Promise<'active' | 'pending' | 'not_member' | 'not_found' | 'error'> => {
        if (!userId) return 'error';

        try {
            const hasPendingOperations =
                pendingGroups.current.has(groupId) ||
                await OperationQueue.hasPendingForGroup(groupId) ||
                await LocalGroupStore.isDirty(groupId);
            if (hasPendingOperations) return 'pending';

            const serverGroup = await storage.getGroup(groupId);
            if (!serverGroup) {
                await LocalGroupStore.deleteGroup(groupId);
                removeFromMyGroups(groupId);
                clearCurrentGroup();
                return 'not_found';
            }

            ensureMemberIdsMigrated(serverGroup);
            const normalized = normalizeGroupMemberIds(serverGroup);
            const member = normalized.members.find(m => m.id === userId);
            if (!member) {
                await LocalGroupStore.deleteGroup(groupId);
                removeFromMyGroups(groupId);
                clearCurrentGroup();
                return 'not_member';
            }

            await saveGroupLocally(normalized);
            addToMyGroups(groupId);
            commitGroup(normalized);
            return (member.status ?? 'active') === 'active' ? 'active' : 'pending';
        } catch (error) {
            logger.error('[CheckStatus] Could not check group status:', error);
            return 'error';
        }
    };

    return {
        createGroup,
        getGroup,
        joinGroup,
        joinGroupWithToken,
        checkGroupStatus,
        touchGroup,
        leaveGroup,
        deleteGroup,
        updateGroupImage,
        updateGroupCurrency,
    };
}
