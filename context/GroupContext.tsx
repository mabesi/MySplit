import { logger } from '../utils/logger';

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { AppState, Alert } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { Group, Expense, Member } from '../types';
import { GroupSnapshotMeta, StorageService } from '../services/StorageInterface';
import { FirebaseService } from '../services/FirebaseService';
import { MockService } from '../services/MockService';
import { LocalGroupStore } from '../services/LocalGroupStore';
import { OperationQueue, NewOperation } from '../services/OperationQueue';
import { OperationProcessor } from '../services/OperationProcessor';
import {
    applyMemberApproval,
    applyMemberRemoval,
    deriveMemberIds,
    findNameConflict,
    normalizeGroupMemberIds,
    prepareMemberApproval,
    sameStringArray,
    withMemberIds
} from '../utils/memberLogic';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isValidDateInput, toDateInputValue } from '../utils/date';
import { fromMinorUnits, normalizeCurrency, toMinorUnits } from '../utils/currency';
import { getDeviceCurrency } from '../utils/deviceCurrency';
import { SyncStatus } from '../utils/sync';
import { consumeInvite, getInvite, isInviteUsable } from '../services/InviteService';
import { canDeleteExpense } from '../utils/expenseLogic';
import { activityFields, canLeaveGroup, shouldTouchActivity } from '../utils/groupActivity';
// @ts-ignore
import { auth as firebaseAuth } from '../firebaseConfig';
import { signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import i18n from '../i18n/translations';

const USE_MOCK = false;
const storageService: StorageService = USE_MOCK ? new MockService() : new FirebaseService();

const makeOperationId = (prefix: string) =>
    `${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;

interface GroupContextType {
    currentGroup: Group | null;
    myGroups: string[];
    userId: string;
    isLoading: boolean;
    createGroup: (name: string, userName: string, currency?: string) => Promise<string>;
    getGroup: (groupId: string) => Promise<Group | null>;
    joinGroup: (groupId: string, userName?: string) => Promise<{ success: boolean; status: 'joined' | 'already_member' | 'needs_name' | 'invite_required' | 'name_taken' | 'name_reserved' | 'error' | 'group_not_found'; memberName?: string; isActive?: boolean }>;
    joinGroupWithToken: (token: string, userName: string) => Promise<{ success: boolean; status: 'joined' | 'already_member' | 'needs_name' | 'invite_required' | 'invite_invalid' | 'name_taken' | 'name_reserved' | 'error' | 'group_not_found'; memberName?: string; isActive?: boolean; groupId?: string; groupName?: string }>;
    addExpense: (title: string, amount: number, paidBy: string, splitAmong: string[], date?: number, dateString?: string, options?: { settlement?: boolean }) => Promise<void>;
    addMember: (name: string) => Promise<{ success: boolean; status?: 'name_taken' | 'name_reserved' | 'error' }>;
    removeMember: (memberId: string) => Promise<void>;
    deleteExpense: (expenseId: string) => Promise<{ success: boolean; status?: 'not_allowed' | 'settlement_owner_only' | 'has_later_settlement' | 'not_found' }>;
    /** Renova lastActivityAt/expiresAt no máximo 1x por janela de 28 dias. */
    touchGroup: (groupId: string) => Promise<void>;
    /** Sai do grupo com saldo zero, preservando o histórico. */
    leaveGroup: () => Promise<{ success: boolean; status?: 'owner' | 'balance' | 'not_member' }>;
    deleteGroup: () => Promise<void>;
    updateGroupImage: (url: string) => Promise<void>;
    updateGroupCurrency: (currency: string) => Promise<void>;
    approveMember: (memberId: string) => Promise<{ success: boolean; status?: 'name_taken' | 'name_reserved' | 'not_found' | 'error' }>;
    rejectMember: (memberId: string) => Promise<void>;
    refreshMyGroups: () => Promise<void>;
    subscribeToGroup: (groupId: string, onUpdate: (group: Group | null) => void) => () => void;
    getSyncStatus: (groupId: string) => SyncStatus;
}

const GroupContext = createContext<GroupContextType | undefined>(undefined);

export const GroupProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [currentGroup, setCurrentGroup] = useState<Group | null>(null);
    // Mirror of `currentGroup` kept in sync synchronously on every local
    // mutation. Two mutations fired in the same tick (approve two members,
    // delete two expenses) used to read the same stale closure and the second
    // one overwrote the first in the UI and in LocalGroupStore.
    const currentGroupRef = useRef<Group | null>(null);
    useEffect(() => {
        currentGroupRef.current = currentGroup;
    }, [currentGroup]);
    const commitGroup = useCallback((updated: Group) => {
        currentGroupRef.current = updated;
        setCurrentGroup(updated);
    }, []);
    const [myGroups, setMyGroups] = useState<string[]>([]);
    const [userId, setUserId] = useState<string>('');
    const userIdRef = useRef(userId);
    useEffect(() => {
        userIdRef.current = userId;
    }, [userId]);
    const [isLoading, setIsLoading] = useState(false);
    const isGroupsLoaded = React.useRef(false);

    // Groups that still have operations waiting in the outbox. Kept in a ref
    // (besides the queue itself) so subscription callbacks can check it
    // synchronously and avoid overwriting optimistic local changes.
    const pendingGroups = useRef<Set<string>>(new Set());

    // Track active listeners and storageService unsubscribers per groupId
    const groupListeners = React.useRef<Map<string, Set<(group: Group | null) => void>>>(new Map());
    const groupUnsubscribers = React.useRef<Map<string, () => void>>(new Map());

    // Sync status is derived from the snapshot metadata of the subscription
    // that is already open for each group, so no extra Firestore listeners are
    // needed. `isOnlineRef` mirrors the connectivity state for callbacks that
    // were registered earlier.
    const [syncStatuses, setSyncStatuses] = useState<Record<string, SyncStatus>>({});
    const isOnlineRef = useRef(true);
    const groupMetaRef = useRef<Map<string, GroupSnapshotMeta | undefined>>(new Map());

    const updateSyncStatus = useCallback((groupId: string, status: SyncStatus) => {
        setSyncStatuses(prev => (prev[groupId] === status ? prev : { ...prev, [groupId]: status }));
    }, []);

    const computeSyncStatus = (meta?: GroupSnapshotMeta): SyncStatus => {
        if (!isOnlineRef.current) return 'offline';
        if (meta?.hasPendingWrites) return 'pending';
        return 'synced';
    };

    const getSyncStatus = useCallback(
        (groupId: string): SyncStatus => syncStatuses[groupId] ?? 'synced',
        [syncStatuses]
    );

    // Helper to persist myGroups safely
    const persistMyGroups = async (groups: string[]) => {
        try {
            await AsyncStorage.setItem('myGroups', JSON.stringify(groups));
        } catch (e) {
            logger.error('[Groups] Failed to persist myGroups:', e);
        }
    };

    // ========== AUTH SETUP ==========
    useEffect(() => {
        const loadStoredUser = async () => {
            try {
                const storedUid = await AsyncStorage.getItem('uid');
                if (storedUid) {
                    logger.debug('[Auth] Restored user ID from storage:', storedUid);
                    setUserId(storedUid);
                }
            } catch (e) {
                logger.error('[Auth] Failed to load stored user ID:', e);
            }
        };
        loadStoredUser();
    }, []);

    useEffect(() => {
        let unsubscribe: () => void;

        const initAuth = async () => {
            // @ts-ignore
            unsubscribe = onAuthStateChanged(firebaseAuth, async (user) => {
                if (user) {
                    logger.debug('[Auth] User connected:', user.uid);
                    setUserId(user.uid);
                    await AsyncStorage.setItem('uid', user.uid);
                } else {
                    logger.debug('[Auth] No user, attempting anonymous sign in');
                    const storedUid = await AsyncStorage.getItem('uid');
                    if (storedUid) {
                        setUserId(storedUid);
                    }

                    try {
                        // @ts-ignore
                        const cred = await signInAnonymously(firebaseAuth);
                        setUserId(cred.user.uid);
                        await AsyncStorage.setItem('uid', cred.user.uid);
                    } catch (error) {
                        logger.error('[Auth] Anonymous sign in failed (likely offline):', error);
                    }
                }
            });
        };

        initAuth();
        return () => {
            if (unsubscribe) unsubscribe();
        };
    }, []);

    // ========== MY GROUPS MANAGEMENT ==========
    const refreshMyGroups = async (groupsToCheck?: string[]) => {
        try {
            const json = await AsyncStorage.getItem('myGroups');
            const savedGroups: string[] = json ? JSON.parse(json) : [];
            const localGroups = await LocalGroupStore.getAllGroups();
            const localGroupIds = Object.keys(localGroups);

            // Recover groups that exist on the server but are missing from the
            // local list (new device, cleared storage, previous sync bug).
            let discoveredGroupIds: string[] = [];
            try {
                const discovered = await storageService.getGroupsForUser(userId);
                discoveredGroupIds = discovered.map(group => group.id);
                for (const group of discovered) {
                    await LocalGroupStore.saveGroup(normalizeGroupMemberIds(group));
                }
            } catch (error) {
                logger.warn('[Sync] Could not discover groups from server:', error);
            }

            const sourceGroups = Array.from(new Set([
                ...(groupsToCheck || [...savedGroups, ...localGroupIds, ...myGroups]),
                ...discoveredGroupIds
            ]));

            if (sourceGroups.length === 0) {
                // A group may have been created while the list was being read.
                const localAfter = Object.keys(await LocalGroupStore.getAllGroups());
                setMyGroups(localAfter);
                await persistMyGroups(localAfter);
                return;
            }

            logger.debug('[Sync] Validating myGroups against server...', sourceGroups);
            const validGroupIds: string[] = [];

            for (const gId of sourceGroups) {
                const hasPendingOperations =
                    pendingGroups.current.has(gId) ||
                    await OperationQueue.hasPendingForGroup(gId) ||
                    await LocalGroupStore.isDirty(gId);

                if (hasPendingOperations) {
                    // Group has pending local operations, retain it
                    validGroupIds.push(gId);
                    continue;
                }

                try {
                    const serverGroup = await storageService.getGroup(gId);
                    if (serverGroup) {
                        const normalized = normalizeGroupMemberIds(serverGroup);
                        const isMember = normalized.ownerId === userId ||
                            normalized.memberIds.includes(userId);

                        if (userId && !isMember) {
                            logger.debug(`[Sync] User is no longer a member of ${gId}, removing locally.`);
                            await LocalGroupStore.deleteGroup(gId);
                            setCurrentGroup(prev => (prev?.id === gId ? null : prev));
                            continue;
                        }

                        validGroupIds.push(gId);
                        await LocalGroupStore.saveGroup(normalized);
                    } else {
                        // The group was deleted on the server!
                        logger.debug(`[Sync] Group ${gId} deleted on server, removing locally.`);
                        await LocalGroupStore.deleteGroup(gId);
                        setCurrentGroup(prev => (prev?.id === gId ? null : prev));
                    }
                } catch (err) {
                    logger.debug(`[Sync] Could not verify group ${gId} (offline?), keeping local copy:`, err);
                    validGroupIds.push(gId);
                }
            }

            // Include groups created while the validation was running. They are
            // already in the local store even if they were not in `sourceGroups`.
            const localAfter = Object.keys(await LocalGroupStore.getAllGroups());
            const uniqueValid = Array.from(new Set([...validGroupIds, ...localAfter]));
            setMyGroups(uniqueValid);
            await persistMyGroups(uniqueValid);
        } catch (error) {
            logger.error('[Sync] Error refreshing myGroups:', error);
        }
    };

    useEffect(() => {
        if (!userId) return;

        const loadGroups = async () => {
            try {
                const json = await AsyncStorage.getItem('myGroups');
                const savedGroups: string[] = json ? JSON.parse(json) : [];

                // Check LocalGroupStore to avoid losing locally saved or joined groups
                const localGroups = await LocalGroupStore.getAllGroups();
                const localGroupIds = Object.keys(localGroups);
                const mergedGroupIds = Array.from(new Set([...savedGroups, ...localGroupIds]));

                setMyGroups(mergedGroupIds);
                isGroupsLoaded.current = true;
                await persistMyGroups(mergedGroupIds);

                // Reconcile and validate myGroups against server
                refreshMyGroups(mergedGroupIds);
            } catch (error) {
                logger.error('[Groups] Failed to load myGroups:', error);
            }
        };

        loadGroups();
        // refreshMyGroups is not memoized and re-running this effect whenever it
        // changes would re-trigger the load/validation loop.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId]);

    useEffect(() => {
        if (!isGroupsLoaded.current || !userId) return;
        persistMyGroups(myGroups);
    }, [myGroups, userId]);

    // ========== OPERATION QUEUE (OFFLINE OUTBOX) ==========
    const [processor] = useState(() => new OperationProcessor(storageService));

    const refreshPendingGroups = useCallback(async () => {
        const operations = await OperationQueue.getAll();
        pendingGroups.current = new Set(operations.map(operation => operation.groupId));
    }, []);

    const processQueue = useCallback(async () => {
        try {
            await processor.processAll();
        } catch (error) {
            logger.error('[Operations] Failed to process queue:', error);
        } finally {
            await refreshPendingGroups();
        }
    }, [refreshPendingGroups, processor]);

    const enqueueOperation = useCallback(async (operation: NewOperation) => {
        // Mark as pending synchronously so an in-flight server snapshot cannot
        // overwrite the optimistic local change before the queue is persisted.
        pendingGroups.current.add(operation.groupId);

        try {
            await OperationQueue.enqueue(operation);
        } catch (error) {
            logger.error('[Operations] Failed to enqueue operation:', error);
        }

        void processQueue();
    }, [processQueue]);

    // Old groups do not have memberIds/activeMemberIds. Only the owner can
    // backfill them, because the rules cannot verify the membership of a
    // non-owner without those arrays.
    const migratedGroups = useRef<Set<string>>(new Set());
    const ensureMemberIdsMigrated = useCallback((group: Group) => {
        if (!userId || group.ownerId !== userId) return;

        const derived = deriveMemberIds(group.members);
        if (
            sameStringArray(group.memberIds, derived.memberIds) &&
            sameStringArray(group.activeMemberIds, derived.activeMemberIds)
        ) {
            return;
        }

        if (migratedGroups.current.has(group.id)) return;

        migratedGroups.current.add(group.id);
        void enqueueOperation({
            id: `member-ids-${group.id}`,
            groupId: group.id,
            type: 'updateGroup',
            payload: derived
        });
    }, [userId, enqueueOperation]);

    useEffect(() => {
        if (!userId) return;

        let cancelled = false;

        const start = async () => {
            // Migrate legacy dirty flags into merge operations. A dirty group
            // had local changes that were never confirmed by the server; the
            // merge only adds local data and updates group fields.
            const dirtyGroupIds = await LocalGroupStore.getDirtyGroupIds();
            for (const groupId of dirtyGroupIds) {
                if (cancelled) return;

                const hasPending = await OperationQueue.hasPendingForGroup(groupId);
                if (!hasPending) {
                    await OperationQueue.enqueue({
                        id: `merge-${groupId}`,
                        groupId,
                        type: 'mergeGroup',
                        payload: {}
                    });
                }

                await LocalGroupStore.clearDirty(groupId);
            }

            await refreshPendingGroups();
            await processQueue();
        };

        start().catch(error => {
            logger.error('[Operations] Failed to start queue processing:', error);
        });

        const unsubscribeQueue = OperationQueue.subscribe(() => {
            // Only refresh the pending set here. Processing is triggered by
            // enqueue, connectivity changes and foreground transitions, so a
            // failing operation does not cause a retry storm.
            void refreshPendingGroups();
        });

        const unsubscribeNetInfo = NetInfo.addEventListener(state => {
            const connected = state.isConnected ?? false;
            isOnlineRef.current = connected;

            // Recompute the status of every group that currently has an open
            // subscription using the last metadata received from Firestore.
            setSyncStatuses(prev => {
                const next: Record<string, SyncStatus> = {};
                for (const id of groupUnsubscribers.current.keys()) {
                    next[id] = !connected
                        ? 'offline'
                        : groupMetaRef.current.get(id)?.hasPendingWrites
                            ? 'pending'
                            : 'synced';
                }
                // Keep any status that was set for a group without a listener
                // (for example, while a screen is transitioning).
                for (const id of Object.keys(prev)) {
                    if (!(id in next)) next[id] = prev[id];
                }
                return next;
            });

            if (connected) {
                void processQueue();
            }
        });

        const appStateSubscription = AppState.addEventListener('change', state => {
            if (state === 'active') {
                void processQueue();
            }
        });

        // Safety net for transient failures: retry periodically. processAll is
        // a no-op when the queue is empty, and per-operation backoff prevents
        // hammering a permanently failing write.
        const retryInterval = setInterval(() => {
            void processQueue();
        }, 30_000);

        return () => {
            cancelled = true;
            clearInterval(retryInterval);
            unsubscribeQueue();
            unsubscribeNetInfo();
            appStateSubscription.remove();
        };
    }, [userId, processQueue, refreshPendingGroups]);

    // ========== HELPER: SAVE LOCALLY ==========
    const saveGroupLocally = async (group: Group) => {
        // The local copy is the optimistic view. The outbox records the
        // operation that still has to reach the server.
        await LocalGroupStore.saveGroup(group);
    };

    // ========== HELPER: ADD TO MY GROUPS ==========
    const addToMyGroups = (groupId: string) => {
        setMyGroups(prev => {
            if (prev.includes(groupId)) return prev;
            const updated = [...prev, groupId];
            persistMyGroups(updated);
            return updated;
        });
    };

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
                name: name,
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

            // Update UI immediately
            setCurrentGroup(newGroup);
            addToMyGroups(newGroupId);

            await enqueueOperation({
                id: `create-${newGroupId}`,
                groupId: newGroupId,
                type: 'createGroup',
                payload: {}
            });

            logger.debug(`[CreateGroup] Created group ${newGroupId} locally`);
            return newGroupId;

        } catch (error: any) {
            logger.error("[CreateGroup] Error:", error);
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
            const serverGroup = await storageService.getGroup(groupId);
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
                setCurrentGroup(group);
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
                setCurrentGroup(group);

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
            logger.error("[JoinGroup] Error:", error);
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

        if (!isInviteUsable(invite) || !invite) {
            return { success: false, status: 'invite_invalid' as const };
        }

        const result = await joinGroup(invite.groupId, userName, trimmedToken);

        if (result.success) {
            await consumeInvite(trimmedToken);
        }

        return { ...result, groupId: invite.groupId, groupName: invite.groupName };
    };

    // ========== SUBSCRIBE TO GROUP ==========
    const subscribeToGroup = (groupId: string, onUpdate: (group: Group | null) => void) => {
        // Register listener
        if (!groupListeners.current.has(groupId)) {
            groupListeners.current.set(groupId, new Set());
        }
        groupListeners.current.get(groupId)!.add(onUpdate);

        // If not already subscribed to backend storageService for this group, subscribe
        if (!groupUnsubscribers.current.has(groupId)) {
            const unsubscribe = storageService.subscribeToGroup(groupId, async (serverGroup, metadata) => {
                groupMetaRef.current.set(groupId, metadata);
                updateSyncStatus(groupId, computeSyncStatus(metadata));

                if (!serverGroup) {
                    logger.debug(`[Subscribe] Group ${groupId} does not exist on server (deleted)`);
                    const hasPendingChanges =
                        pendingGroups.current.has(groupId) ||
                        await OperationQueue.hasPendingForGroup(groupId) ||
                        await LocalGroupStore.isDirty(groupId);

                    if (hasPendingChanges) {
                        logger.debug(`[Subscribe] Group ${groupId} has pending operations, keeping local copy`);
                        return;
                    }

                    // Remove deleted group locally
                    await LocalGroupStore.deleteGroup(groupId);
                    setMyGroups(prev => {
                        const next = prev.filter(id => id !== groupId);
                        persistMyGroups(next);
                        return next;
                    });
                    setCurrentGroup(prev => (prev?.id === groupId ? null : prev));

                    // Notify all listeners of deletion
                    const listeners = groupListeners.current.get(groupId);
                    if (listeners) {
                        listeners.forEach(cb => cb(null));
                    }
                    return;
                }

                // Group exists on server
                ensureMemberIdsMigrated(serverGroup);
                const hasPendingChanges =
                    pendingGroups.current.has(groupId) ||
                    await OperationQueue.hasPendingForGroup(groupId) ||
                    await LocalGroupStore.isDirty(groupId);
                const normalizedServer = normalizeGroupMemberIds(serverGroup);
                const uid = userIdRef.current;

                // A group can be read by anyone who knows its ID, so a removed
                // member (or a non-member opening the ID directly) must not keep
                // a local copy. Pending operations (for example an in-flight
                // join) are preserved.
                const isMember = normalizedServer.ownerId === uid ||
                    normalizedServer.memberIds.includes(uid);
                if (uid && !isMember && !hasPendingChanges) {
                    logger.debug(`[Subscribe] User is no longer a member of ${groupId}, removing locally`);
                    await LocalGroupStore.deleteGroup(groupId);
                    setMyGroups(prev => {
                        const next = prev.filter(id => id !== groupId);
                        persistMyGroups(next);
                        return next;
                    });
                    setCurrentGroup(prev => (prev?.id === groupId ? null : prev));

                    const listeners = groupListeners.current.get(groupId);
                    if (listeners) {
                        listeners.forEach(cb => cb(null));
                    }
                    return;
                }

                let groupToDispatch = normalizedServer;

                if (hasPendingChanges) {
                    logger.debug(`[Subscribe] Group ${groupId} has pending operations, keeping local changes`);
                    const localGroup = await LocalGroupStore.getGroup(groupId);
                    if (localGroup) {
                        groupToDispatch = localGroup;
                    }
                } else {
                    logger.debug(`[Subscribe] Updating group ${groupId} from server`);
                    await LocalGroupStore.saveGroup(groupToDispatch);
                }

                // Always update currentGroup if this is the active group
                setCurrentGroup(prev => (prev?.id === groupId ? groupToDispatch : prev));

                // Notify all listeners
                const listeners = groupListeners.current.get(groupId);
                if (listeners) {
                    listeners.forEach(cb => cb(groupToDispatch));
                }
            }, () => {
                updateSyncStatus(groupId, 'offline');
            });

            groupUnsubscribers.current.set(groupId, unsubscribe);
        }

        // Return unsubscribe function for this specific listener
        return () => {
            const listeners = groupListeners.current.get(groupId);
            if (listeners) {
                listeners.delete(onUpdate);
                if (listeners.size === 0) {
                    groupListeners.current.delete(groupId);
                    const backendUnsub = groupUnsubscribers.current.get(groupId);
                    if (backendUnsub) {
                        backendUnsub();
                        groupUnsubscribers.current.delete(groupId);
                    }
                    groupMetaRef.current.delete(groupId);
                    setSyncStatuses(prev => {
                        if (!(groupId in prev)) return prev;
                        const next = { ...prev };
                        delete next[groupId];
                        return next;
                    });
                }
            }
        };
    };

    // ========== ADD EXPENSE ==========
    const addExpense = async (
        title: string,
        amount: number,
        paidBy: string,
        splitAmong: string[],
        date: number = Date.now(),
        dateString?: string,
        options?: { settlement?: boolean }
    ) => {
        if (!currentGroup) return;

        const currency = normalizeCurrency(currentGroup.currency);
        const amountMinor = toMinorUnits(amount, currency);
        if (amountMinor <= 0) return;

        const newExpense: Expense = {
            id: `exp-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
            title,
            amount: fromMinorUnits(amountMinor, currency),
            paidBy,
            splitAmong,
            date,
            // New expenses always carry the explicit flag. Legacy rows that do
            // not have it keep being recognized by their translated title.
            settlement: options?.settlement === true,
            dateString: dateString && isValidDateInput(dateString)
                ? dateString
                : toDateInputValue(new Date(date)),
            createdAt: Date.now(),
            createdBy: userId || 'offline-user'
        };

        const base = currentGroupRef.current ?? currentGroup;
        const updatedGroup = {
            ...base,
            expenses: [...base.expenses, newExpense],
            updatedAt: Date.now()
        };

        // Save locally and enqueue the server write
        pendingGroups.current.add(currentGroup.id);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        await enqueueOperation({
            id: makeOperationId('expense-add'),
            groupId: currentGroup.id,
            type: 'addExpense',
            payload: newExpense
        });

        logger.debug(`[AddExpense] Added expense "${title}" to group ${currentGroup.id}`);
    };

    // ========== ADD MEMBER ==========
    const addMember = async (name: string): Promise<{ success: boolean; status?: 'name_taken' | 'name_reserved' | 'error' }> => {
        if (!currentGroup) return { success: false, status: 'error' };

        const trimmedName = name.trim();
        if (!trimmedName) return { success: false, status: 'error' };

        const conflict = findNameConflict(currentGroup, trimmedName);
        if (conflict) {
            return {
                success: false,
                status: conflict.type === 'owner' ? 'name_reserved' : 'name_taken'
            };
        }

        const newMember: Member = {
            id: `user-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
            name: trimmedName,
            status: 'active',
            virtual: true
        };

        const base = currentGroupRef.current ?? currentGroup;
        const updatedGroup = withMemberIds({
            ...base,
            members: [...base.members, newMember],
            updatedAt: Date.now()
        });

        // Save locally and enqueue the server write
        pendingGroups.current.add(currentGroup.id);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        await enqueueOperation({
            id: makeOperationId('member-add'),
            groupId: currentGroup.id,
            type: 'addMember',
            payload: newMember
        });

        logger.debug(`[AddMember] Added member "${trimmedName}" to group ${currentGroup.id}`);
        return { success: true };
    };

    // ========== REMOVE MEMBER ==========
    const removeMember = async (memberId: string) => {
        if (!currentGroup) return;
        if (currentGroup.ownerId === memberId) {
            alert(i18n.t('cannotRemoveCreator'));
            return;
        }

        // Same transformation used by the server transaction: expenses paid by
        // the member are removed and their ID disappears from splitAmong.
        const base = currentGroupRef.current ?? currentGroup;
        const updatedGroup = applyMemberRemoval(base, memberId);
        if (updatedGroup === base) return;

        pendingGroups.current.add(currentGroup.id);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        await enqueueOperation({
            id: makeOperationId('member-remove'),
            groupId: currentGroup.id,
            type: 'removeMember',
            payload: { memberId }
        });
    };

    // ========== DELETE EXPENSE ==========
    const deleteExpense = async (expenseId: string) => {
        const base = currentGroupRef.current ?? currentGroup;
        if (!base) return { success: false, status: 'not_found' as const };

        const expense = base.expenses.find(item => item.id === expenseId);
        if (!expense) return { success: false, status: 'not_found' as const };

        // Deleting an expense after a settlement would leave the settlement
        // alone and invert who owes whom; deleting the settlement itself is an
        // owner-only operation.
        const decision = canDeleteExpense(base, expense, userId);
        if (!decision.allowed) {
            logger.warn(`[DeleteExpense] blocked: ${decision.reason}`);
            return { success: false, status: decision.reason };
        }

        const updatedGroup = {
            ...base,
            expenses: base.expenses.filter(e => e.id !== expenseId),
            updatedAt: Date.now()
        };

        pendingGroups.current.add(base.id);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        await enqueueOperation({
            id: makeOperationId('expense-delete'),
            groupId: base.id,
            type: 'deleteExpense',
            payload: { expenseId }
        });

        return { success: true };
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
            await storageService.refreshGroupActivity(groupId, fields.lastActivityAt, fields.expiresAt);
            logger.debug(`[Activity] Refreshed group ${groupId} activity`);
        } catch (error) {
            logger.debug('[Activity] Could not refresh group activity:', error);
        }
    }, [userId, commitGroup, currentGroup]);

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

        setMyGroups(prev => {
            const next = prev.filter(id => id !== base.id);
            persistMyGroups(next);
            return next;
        });
        setCurrentGroup(null);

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

        setMyGroups(prev => {
            const next = prev.filter(id => id !== groupId);
            persistMyGroups(next);
            return next;
        });
        setCurrentGroup(null);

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

        // Save locally with the URI immediately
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

    // ========== APPROVE MEMBER ==========
    const approveMember = async (memberId: string): Promise<{ success: boolean; status?: 'name_taken' | 'name_reserved' | 'not_found' | 'error' }> => {
        if (!currentGroup) return { success: false, status: 'error' };

        const base = currentGroupRef.current ?? currentGroup;
        // Apply the same rule as the server: only a single virtual member with
        // the same name may be assumed. Real accounts and other requests block
        // the approval; the participant must choose another name.
        const plan = prepareMemberApproval(base, memberId);
        if (!plan.ok) {
            return { success: false, status: plan.reason };
        }

        const updatedGroup = applyMemberApproval(base, memberId, plan.mergeMemberId);

        pendingGroups.current.add(currentGroup.id);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        await enqueueOperation({
            id: `status-${currentGroup.id}-${memberId}`,
            groupId: currentGroup.id,
            type: 'updateMemberStatus',
            payload: { memberId, status: 'active' }
        });

        logger.debug(
            plan.mergeMemberId
                ? `[ApproveMember] Queued approval for member ${memberId}, assuming virtual member ${plan.mergeMemberId}`
                : `[ApproveMember] Queued approval for member ${memberId}`
        );

        return { success: true };
    };

    // ========== REJECT MEMBER ==========
    const rejectMember = async (memberId: string) => {
        if (!currentGroup) return;
        await removeMember(memberId);
    };

    return (
        <GroupContext.Provider value={{
            currentGroup,
            myGroups,
            isLoading,
            userId,
            createGroup,
            getGroup,
            joinGroup,
            joinGroupWithToken,
            addExpense,
            addMember,
            removeMember,
            deleteExpense,
            touchGroup,
            leaveGroup,
            deleteGroup,
            updateGroupImage,
            updateGroupCurrency,
            approveMember,
            rejectMember,
            refreshMyGroups,
            subscribeToGroup,
            getSyncStatus
        }}>
            {children}
        </GroupContext.Provider>
    );
};

export const useGroup = () => {
    const context = useContext(GroupContext);
    if (!context) throw new Error("useGroup must be used within a GroupProvider");
    return context;
};
