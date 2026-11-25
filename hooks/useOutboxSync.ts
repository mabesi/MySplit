import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';

import { LocalGroupStore } from '../services/LocalGroupStore';
import { NewOperation, OperationQueue } from '../services/OperationQueue';
import { OperationProcessor } from '../services/OperationProcessor';
import { StorageService } from '../services/StorageInterface';
import type { Group } from '../types';
import { deriveMemberIds, sameStringArray } from '../utils/memberLogic';
import { logger } from '../utils/logger';

interface UseOutboxSyncOptions {
    storage: StorageService;
    userId: string;
    /** Chamado quando a conectividade muda (o provider recalcula o sync). */
    onConnectivityChange?: (connected: boolean) => void;
}

/**
 * Fila durável de mutações (outbox) + agendamento das tentativas.
 *
 * Regra crítica preservada da implementação original: `enqueueOperation` marca o
 * grupo em `pendingGroups` de forma **síncrona**, antes de qualquer `await`.
 * É isso que impede um snapshot do servidor de sobrescrever a mutação otimista
 * enquanto a operação ainda não foi persistida.
 */
export function useOutboxSync({ storage, userId, onConnectivityChange }: UseOutboxSyncOptions) {
    const pendingGroups = useRef<Set<string>>(new Set());
    const isOnlineRef = useRef(true);
    const [processor] = useState(() => new OperationProcessor(storage));
    const migratedGroups = useRef<Set<string>>(new Set());
    // O callback fica numa ref para o efeito de sincronização não re-executar
    // a cada render do provider (que passa uma função inline).
    const connectivityCallbackRef = useRef(onConnectivityChange);
    useEffect(() => {
        connectivityCallbackRef.current = onConnectivityChange;
    }, [onConnectivityChange]);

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
        // Síncrono de propósito: ver o comentário do hook.
        pendingGroups.current.add(operation.groupId);

        try {
            await OperationQueue.enqueue(operation);
        } catch (error) {
            logger.error('[Operations] Failed to enqueue operation:', error);
        }

        void processQueue();
    }, [processQueue]);

    // Grupos antigos não têm memberIds/activeMemberIds. Só o dono pode fazer o
    // backfill: as regras não conseguem verificar membros sem os arrays.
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
            // Migra as flags "dirty" antigas para operações de merge. Um grupo
            // dirty tinha mudanças locais nunca confirmadas pelo servidor; o
            // merge só adiciona dados locais e atualiza campos do grupo.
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
            // Só atualiza o conjunto de pendentes aqui. O processamento é
            // disparado por enqueue, conectividade e volta do app para a frente,
            // para uma operação com falha não gerar tempestade de retentativas.
            void refreshPendingGroups();
        });

        const unsubscribeNetInfo = NetInfo.addEventListener(state => {
            const connected = state.isConnected ?? false;
            isOnlineRef.current = connected;

            connectivityCallbackRef.current?.(connected);

            if (connected) {
                void processQueue();
            }
        });

        const appStateSubscription = AppState.addEventListener('change', state => {
            if (state === 'active') {
                void processQueue();
            }
        });

        // Rede de segurança para falhas transitórias: processAll é no-op com a
        // fila vazia e o backoff por operação evita martelar uma escrita que
        // falha de forma permanente.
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

    return {
        pendingGroups,
        isOnlineRef,
        enqueueOperation,
        processQueue,
        refreshPendingGroups,
        ensureMemberIdsMigrated,
    };
}
