import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { LocalGroupStore } from '../services/LocalGroupStore';
import { OperationQueue } from '../services/OperationQueue';
import { StorageService } from '../services/StorageInterface';
import { normalizeGroupMemberIds } from '../utils/memberLogic';
import { logger } from '../utils/logger';

interface UseMyGroupsOptions {
    storage: StorageService;
    userId: string;
    /** Grupos com operações na fila não são validados contra o servidor. */
    pendingGroups: React.MutableRefObject<Set<string>>;
    /** Chamado quando um grupo deixa de existir/pertence ao usuário. */
    onGroupRemoved?: (groupId: string) => void;
}

/**
 * Lista de grupos do usuário.
 *
 * Junta três fontes: o índice persistido (`myGroups` no AsyncStorage), o store
 * local (que sobrevive a reaberturas) e a descoberta no servidor (recupera
 * grupos de uma instalação nova). Depois valida cada id: grupo com operação
 * pendente é mantido; grupo inexistente ou do qual o usuário saiu é descartado.
 */
export function useMyGroups({ storage, userId, pendingGroups, onGroupRemoved }: UseMyGroupsOptions) {
    const [myGroups, setMyGroups] = useState<string[]>([]);
    const isGroupsLoaded = useRef(false);
    const myGroupsRef = useRef<string[]>([]);
    const onGroupRemovedRef = useRef(onGroupRemoved);

    useEffect(() => {
        myGroupsRef.current = myGroups;
    }, [myGroups]);

    useEffect(() => {
        onGroupRemovedRef.current = onGroupRemoved;
    }, [onGroupRemoved]);

    const persistMyGroups = useCallback(async (groups: string[]) => {
        try {
            await AsyncStorage.setItem('myGroups', JSON.stringify(groups));
        } catch (error) {
            logger.error('[Groups] Failed to persist myGroups:', error);
        }
    }, []);

    const refreshMyGroups = useCallback(async (groupsToCheck?: string[]) => {
        if (!userId) return;

        try {
            const json = await AsyncStorage.getItem('myGroups');
            const savedGroups: string[] = json ? JSON.parse(json) : [];
            const localGroups = await LocalGroupStore.getAllGroups();
            const localGroupIds = Object.keys(localGroups);

            // Recupera grupos que existem no servidor mas sumiram da lista
            // local (aparelho novo, storage limpo, bug de sync anterior).
            let discoveredGroupIds: string[] = [];
            try {
                const discovered = await storage.getGroupsForUser(userId);
                discoveredGroupIds = discovered.map(group => group.id);
                for (const group of discovered) {
                    await LocalGroupStore.saveGroup(normalizeGroupMemberIds(group));
                }
            } catch (error) {
                logger.warn('[Sync] Could not discover groups from server:', error);
            }

            const sourceGroups = Array.from(new Set([
                ...(groupsToCheck || [...savedGroups, ...localGroupIds, ...myGroupsRef.current]),
                ...discoveredGroupIds
            ]));

            if (sourceGroups.length === 0) {
                // Um grupo pode ter sido criado enquanto a lista era lida.
                const localAfter = Object.keys(await LocalGroupStore.getAllGroups());
                setMyGroups(localAfter);
                await persistMyGroups(localAfter);
                return;
            }

            logger.debug('[Sync] Validating myGroups against server...', sourceGroups);
            const validGroupIds: string[] = [];

            for (const groupId of sourceGroups) {
                const hasPendingOperations =
                    pendingGroups.current.has(groupId) ||
                    await OperationQueue.hasPendingForGroup(groupId) ||
                    await LocalGroupStore.isDirty(groupId);

                if (hasPendingOperations) {
                    // Há operação local pendente: mantém sem validar.
                    validGroupIds.push(groupId);
                    continue;
                }

                try {
                    const serverGroup = await storage.getGroup(groupId);
                    if (serverGroup) {
                        const normalized = normalizeGroupMemberIds(serverGroup);
                        const isMember = normalized.ownerId === userId ||
                            normalized.memberIds.includes(userId);

                        if (!isMember) {
                            logger.debug(`[Sync] User is no longer a member of ${groupId}, removing locally.`);
                            await LocalGroupStore.deleteGroup(groupId);
                            onGroupRemovedRef.current?.(groupId);
                            continue;
                        }

                        validGroupIds.push(groupId);
                        await LocalGroupStore.saveGroup(normalized);
                    } else {
                        // O grupo foi apagado no servidor.
                        logger.debug(`[Sync] Group ${groupId} deleted on server, removing locally.`);
                        await LocalGroupStore.deleteGroup(groupId);
                        onGroupRemovedRef.current?.(groupId);
                    }
                } catch (error) {
                    logger.debug(`[Sync] Could not verify group ${groupId} (offline?), keeping local copy:`, error);
                    validGroupIds.push(groupId);
                }
            }

            // Inclui grupos criados enquanto a validação rodava.
            const localAfter = Object.keys(await LocalGroupStore.getAllGroups());
            const uniqueValid = Array.from(new Set([...validGroupIds, ...localAfter]));
            setMyGroups(uniqueValid);
            await persistMyGroups(uniqueValid);
        } catch (error) {
            logger.error('[Sync] Error refreshing myGroups:', error);
        }
    }, [storage, userId, pendingGroups, persistMyGroups]);

    // Carrega a lista local e dispara a validação contra o servidor.
    useEffect(() => {
        if (!userId) return;

        const loadGroups = async () => {
            try {
                const json = await AsyncStorage.getItem('myGroups');
                const savedGroups: string[] = json ? JSON.parse(json) : [];

                // Inclui o store local para não perder grupos criados/entrados.
                const localGroups = await LocalGroupStore.getAllGroups();
                const localGroupIds = Object.keys(localGroups);
                const mergedGroupIds = Array.from(new Set([...savedGroups, ...localGroupIds]));

                setMyGroups(mergedGroupIds);
                isGroupsLoaded.current = true;
                await persistMyGroups(mergedGroupIds);

                void refreshMyGroups(mergedGroupIds);
            } catch (error) {
                logger.error('[Groups] Failed to load myGroups:', error);
            }
        };

        void loadGroups();
    }, [userId, persistMyGroups, refreshMyGroups]);

    // Persiste toda mudança depois do carregamento inicial.
    useEffect(() => {
        if (!isGroupsLoaded.current || !userId) return;
        void persistMyGroups(myGroups);
    }, [myGroups, userId, persistMyGroups]);

    const removeFromMyGroups = useCallback((groupId: string) => {
        setMyGroups(prev => (prev.includes(groupId) ? prev.filter(id => id !== groupId) : prev));
    }, []);

    const addToMyGroups = useCallback((groupId: string) => {
        setMyGroups(prev => {
            if (prev.includes(groupId)) return prev;
            return [...prev, groupId];
        });
    }, []);

    return {
        myGroups,
        setMyGroups,
        refreshMyGroups,
        addToMyGroups,
        removeFromMyGroups,
        persistMyGroups,
        isGroupsLoaded,
    };
}
