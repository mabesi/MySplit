import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { Group } from '../types';
import { SyncStatus } from '../utils/sync';
import { StorageService } from '../services/StorageInterface';
import { FirebaseService } from '../services/FirebaseService';
import { MockService } from '../services/MockService';
import { LocalGroupStore } from '../services/LocalGroupStore';
import { useAuthSession } from '../hooks/useAuthSession';
import { useOutboxSync } from '../hooks/useOutboxSync';
import { useMyGroups } from '../hooks/useMyGroups';
import { useGroupSubscriptions } from '../hooks/useGroupSubscriptions';
import { useGroupMutations, ExpenseChanges } from '../hooks/useGroupMutations';
import { useGroupLifecycle } from '../hooks/useGroupLifecycle';

const USE_MOCK = false;
const storageService: StorageService = USE_MOCK ? new MockService() : new FirebaseService();


interface GroupContextType {
    currentGroup: Group | null;
    myGroups: string[];
    userId: string;
    isLoading: boolean;
    createGroup: (name: string, userName: string, currency?: string) => Promise<string>;
    getGroup: (groupId: string) => Promise<Group | null>;
    joinGroup: (groupId: string, userName?: string) => Promise<{ success: boolean; status: 'joined' | 'already_member' | 'needs_name' | 'invite_required' | 'name_taken' | 'name_reserved' | 'error' | 'group_not_found'; memberName?: string; isActive?: boolean }>;
    joinGroupWithToken: (token: string, userName: string) => Promise<{ success: boolean; status: 'joined' | 'already_member' | 'needs_name' | 'invite_required' | 'invite_invalid' | 'name_taken' | 'name_reserved' | 'error' | 'group_not_found'; memberName?: string; isActive?: boolean; groupId?: string; groupName?: string }>;
    checkGroupStatus: (groupId: string) => Promise<'active' | 'pending' | 'not_member' | 'not_found' | 'error'>;
    addExpense: (title: string, amount: number, paidBy: string, splitAmong: string[], date?: number, dateString?: string, options?: { settlement?: boolean }) => Promise<void>;
    updateExpense: (expenseId: string, changes: ExpenseChanges) => Promise<{ success: boolean; status?: 'not_allowed' | 'settlement_immutable' | 'has_later_settlement' | 'not_found' | 'invalid_amount' }>;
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
    // Sessão anônima isolada em hook (services/AuthSession.ts).
    const { userId, userIdRef } = useAuthSession();

    const [isLoading, setIsLoading] = useState(false);

    // Groups that still have operations waiting in the outbox. Kept in a ref
    // (besides the queue itself) so subscription callbacks can check it
    // synchronously and avoid overwriting optimistic local changes.

    const {
        pendingGroups,
        isOnlineRef,
        enqueueOperation,
        ensureMemberIdsMigrated,
    } = useOutboxSync({
        storage: storageService,
        userId,
    });

    const {
        myGroups,
        refreshMyGroups,
        addToMyGroups,
        removeFromMyGroups,
    } = useMyGroups({
        storage: storageService,
        userId,
        pendingGroups,
        onGroupRemoved: (groupId) => setCurrentGroup(prev => (prev?.id === groupId ? null : prev)),
    });
    const { subscribeToGroup, getSyncStatus } = useGroupSubscriptions({
        storage: storageService,
        pendingGroups,
        isOnlineRef,
        userIdRef,
        ensureMemberIdsMigrated,
        removeFromMyGroups,
        onGroupSnapshot: (groupId, group) => {
            setCurrentGroup(prev => (prev?.id === groupId ? group : prev));
        },
    });

    // ========== HELPER: SAVE LOCALLY ==========
    const saveGroupLocally = async (group: Group) => {
        // The local copy is the optimistic view. The outbox records the
        // operation that still has to reach the server.
        await LocalGroupStore.saveGroup(group);
    };

    const {
        addExpense,
        updateExpense,
        addMember,
        removeMember,
        deleteExpense,
        approveMember,
        rejectMember,
    } = useGroupMutations({
        currentGroup,
        currentGroupRef,
        commitGroup,
        pendingGroups,
        saveGroupLocally,
        enqueueOperation,
        userId,
    });

    const {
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
    } = useGroupLifecycle({
        storage: storageService,
        userId,
        currentGroup,
        currentGroupRef,
        commitGroup,
        clearCurrentGroup: () => {
            currentGroupRef.current = null;
            setCurrentGroup(null);
        },
        pendingGroups,
        saveGroupLocally,
        enqueueOperation,
        addToMyGroups,
        removeFromMyGroups,
        ensureMemberIdsMigrated,
        setIsLoading,
    });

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
            checkGroupStatus,
            addExpense,
            updateExpense,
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
