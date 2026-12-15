import { useCallback, useEffect, useRef, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';

import { LocalGroupStore } from '../services/LocalGroupStore';
import { OperationQueue } from '../services/OperationQueue';
import { GroupSnapshotMeta, StorageService } from '../services/StorageInterface';
import type { Group } from '../types';
import { normalizeGroupMemberIds } from '../utils/memberLogic';
import { SyncStatus } from '../utils/sync';
import { logger } from '../utils/logger';

interface UseGroupSubscriptionsOptions {
    storage: StorageService;
    pendingGroups: React.MutableRefObject<Set<string>>;
    isOnlineRef: React.MutableRefObject<boolean>;
    userIdRef: React.MutableRefObject<string>;
    ensureMemberIdsMigrated: (group: Group) => void;
    removeFromMyGroups: (groupId: string) => void;
    /** Atualiza o grupo aberto na tela (sem mexer em outro grupo). */
    onGroupSnapshot: (groupId: string, group: Group | null) => void;
}

/**
 * Assinaturas de grupo com contagem de consumidores.
 *
 * Um único listener de backend por grupo, compartilhado por todas as telas.
 * Quando o último consumidor sai, a assinatura é encerrada e o status é
 * descartado. O snapshot também decide o que fazer com a cópia local:
 * grupo apagado ou do qual o usuário saiu some; grupo com operação pendente
 * mantém a versão local (para a mutação otimista não ser sobrescrita).
 */
export function useGroupSubscriptions({
    storage,
    pendingGroups,
    isOnlineRef,
    userIdRef,
    ensureMemberIdsMigrated,
    removeFromMyGroups,
    onGroupSnapshot,
}: UseGroupSubscriptionsOptions) {
    const groupListeners = useRef<Map<string, Set<(group: Group | null) => void>>>(new Map());
    const groupUnsubscribers = useRef<Map<string, () => void>>(new Map());
    const groupMetaRef = useRef<Map<string, GroupSnapshotMeta | undefined>>(new Map());
    const [syncStatuses, setSyncStatuses] = useState<Record<string, SyncStatus>>({});

    const updateSyncStatus = useCallback((groupId: string, status: SyncStatus) => {
        setSyncStatuses(prev => (prev[groupId] === status ? prev : { ...prev, [groupId]: status }));
    }, []);

    const computeSyncStatus = useCallback((meta?: GroupSnapshotMeta): SyncStatus => {
        if (!isOnlineRef.current) return 'offline';
        if (meta?.hasPendingWrites) return 'pending';
        return 'synced';
    }, [isOnlineRef]);

    const getSyncStatus = useCallback(
        (groupId: string): SyncStatus => syncStatuses[groupId] ?? 'synced',
        [syncStatuses]
    );

    // Snapshots stop arriving while offline, so without this the indicator
    // would keep showing the last state (usually "synced") until reconnect.
    useEffect(() => {
        const unsubscribe = NetInfo.addEventListener((state) => {
            const connected = state.isConnected ?? false;
            if (connected === isOnlineRef.current) return;

            isOnlineRef.current = connected;
            groupMetaRef.current.forEach((meta, groupId) => {
                updateSyncStatus(
                    groupId,
                    !connected ? 'offline' : meta?.hasPendingWrites ? 'pending' : 'synced'
                );
            });
        });

        return unsubscribe;
    }, [isOnlineRef, updateSyncStatus]);

    const subscribeToGroup = useCallback((groupId: string, onUpdate: (group: Group | null) => void) => {
        if (!groupListeners.current.has(groupId)) {
            groupListeners.current.set(groupId, new Set());
        }
        groupListeners.current.get(groupId)!.add(onUpdate);

        const notifyAll = (group: Group | null) => {
            const listeners = groupListeners.current.get(groupId);
            if (listeners) {
                listeners.forEach(callback => callback(group));
            }
        };

        if (!groupUnsubscribers.current.has(groupId)) {
            const unsubscribe = storage.subscribeToGroup(groupId, async (serverGroup, metadata) => {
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

                    await LocalGroupStore.deleteGroup(groupId);
                    removeFromMyGroups(groupId);
                    onGroupSnapshot(groupId, null);
                    notifyAll(null);
                    return;
                }

                ensureMemberIdsMigrated(serverGroup);

                const hasPendingChanges =
                    pendingGroups.current.has(groupId) ||
                    await OperationQueue.hasPendingForGroup(groupId) ||
                    await LocalGroupStore.isDirty(groupId);
                const normalizedServer = normalizeGroupMemberIds(serverGroup);
                const uid = userIdRef.current;

                // Qualquer autenticado que saiba o ID consegue ler o grupo, então
                // quem foi removido (ou nunca foi membro) não pode manter cópia
                // local. Operações pendentes são preservadas. Um snapshot de
                // cache/escrita pendente não prova ausência de membership: o
                // join otimista acabou de adicionar o usuário e o primeiro
                // snapshot ainda pode conter o documento antigo.
                const serverConfirmed = !metadata?.fromCache && !metadata?.hasPendingWrites;
                const isMember = normalizedServer.ownerId === uid ||
                    normalizedServer.memberIds.includes(uid);
                if (uid && !isMember && !hasPendingChanges) {
                    if (!serverConfirmed) {
                        logger.debug(`[Subscribe] Ignoring unconfirmed non-membership for ${groupId}`);
                        return;
                    }
                    logger.debug(`[Subscribe] User is no longer a member of ${groupId}, removing locally`);
                    await LocalGroupStore.deleteGroup(groupId);
                    removeFromMyGroups(groupId);
                    onGroupSnapshot(groupId, null);
                    notifyAll(null);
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

                onGroupSnapshot(groupId, groupToDispatch);
                notifyAll(groupToDispatch);
            }, () => {
                updateSyncStatus(groupId, 'offline');
            });

            groupUnsubscribers.current.set(groupId, unsubscribe);
        }

        return () => {
            const listeners = groupListeners.current.get(groupId);
            if (!listeners) return;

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
        };
    }, [
        storage,
        pendingGroups,
        userIdRef,
        ensureMemberIdsMigrated,
        removeFromMyGroups,
        onGroupSnapshot,
        updateSyncStatus,
        computeSyncStatus,
    ]);

    // Conectividade recalcula o status de quem tem listener aberto.
    useEffect(() => {
        const unsubscribe = NetInfo.addEventListener(state => {
            const connected = state.isConnected ?? false;

            setSyncStatuses(prev => {
                const next: Record<string, SyncStatus> = {};
                for (const id of groupUnsubscribers.current.keys()) {
                    next[id] = !connected
                        ? 'offline'
                        : groupMetaRef.current.get(id)?.hasPendingWrites
                            ? 'pending'
                            : 'synced';
                }
                // Preserva status de grupos sem listener (tela em transição).
                for (const id of Object.keys(prev)) {
                    if (!(id in next)) next[id] = prev[id];
                }
                return next;
            });
        });

        return () => unsubscribe();
    }, []);

    return { subscribeToGroup, getSyncStatus };
}
