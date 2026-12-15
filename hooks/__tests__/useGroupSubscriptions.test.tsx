import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, waitFor } from '@testing-library/react-native';

import { useGroupSubscriptions } from '../useGroupSubscriptions';
import { LocalGroupStore } from '../../services/LocalGroupStore';
import { OperationQueue } from '../../services/OperationQueue';
import type { StorageService } from '../../services/StorageInterface';
import type { Group } from '../../types';
import { makeGroup } from '../../utils/__tests__/fixtures';

jest.mock('@react-native-community/netinfo', () => ({
    __esModule: true,
    default: {
        addEventListener: jest.fn(() => () => undefined),
        fetch: jest.fn(async () => ({ isConnected: true })),
    },
}));

type Api = ReturnType<typeof useGroupSubscriptions>;
let api: Api | null = null;

interface Harness {
    storage: StorageService;
    removeFromMyGroups: jest.Mock;
    onGroupSnapshot: jest.Mock;
}

function Probe({ storage, removeFromMyGroups, onGroupSnapshot }: Harness) {
    const current = useGroupSubscriptions({
        storage,
        pendingGroups: { current: new Set<string>() },
        isOnlineRef: { current: true },
        userIdRef: { current: 'user-1' },
        ensureMemberIdsMigrated: jest.fn(),
        removeFromMyGroups,
        onGroupSnapshot,
    });

    React.useEffect(() => {
        api = current;
    }, [current]);

    return null;
}

const OWNED_GROUP: Group = makeGroup({
    id: 'g1',
    ownerId: 'user-1',
    members: [{ id: 'user-1', name: 'Eu', status: 'active' }],
    memberIds: ['user-1'],
    activeMemberIds: ['user-1'],
});

async function renderHarness(overrides: Partial<Harness> = {}) {
    const harness: Harness = {
        storage: {
            subscribeToGroup: jest.fn(() => () => undefined),
        } as unknown as StorageService,
        removeFromMyGroups: jest.fn(),
        onGroupSnapshot: jest.fn(),
        ...overrides,
    };

    await render(
        <Probe
            storage={harness.storage}
            removeFromMyGroups={harness.removeFromMyGroups}
            onGroupSnapshot={harness.onGroupSnapshot}
        />
    );

    await waitFor(() => expect(api).not.toBeNull());
    return { harness, getApi: () => api as Api };
}

describe('useGroupSubscriptions', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
        await OperationQueue.clear();
        api = null;
    });

    it('compartilha um único listener de backend entre consumidores', async () => {
        const subscribeToGroup = jest.fn(() => () => undefined);
        const storage = { subscribeToGroup } as unknown as StorageService;
        const { getApi } = await renderHarness({ storage });

        const first = getApi().subscribeToGroup('g1', jest.fn());
        const second = getApi().subscribeToGroup('g1', jest.fn());

        expect(subscribeToGroup).toHaveBeenCalledTimes(1);

        first();
        expect(subscribeToGroup).toHaveBeenCalledTimes(1); // ainda há um consumidor

        second();
        // último saiu: backend encerrado
        expect(subscribeToGroup).toHaveBeenCalledTimes(1);
    });

    it('entrega o snapshot do servidor a todos os listeners', async () => {
        let emit: ((group: Group | null, metadata: unknown) => void) | undefined;
        const storage = {
            subscribeToGroup: jest.fn((_id: string, onNext: typeof emit) => {
                emit = onNext;
                return () => undefined;
            }),
        } as unknown as StorageService;

        const { harness, getApi } = await renderHarness({ storage });
        const listenerA = jest.fn();
        const listenerB = jest.fn();

        getApi().subscribeToGroup('g1', listenerA);
        getApi().subscribeToGroup('g1', listenerB);

        emit?.(OWNED_GROUP, { hasPendingWrites: false, fromCache: false });

        await waitFor(() => expect(listenerA).toHaveBeenCalledWith(OWNED_GROUP));
        expect(listenerB).toHaveBeenCalledWith(OWNED_GROUP);
        expect(harness.onGroupSnapshot).toHaveBeenCalledWith('g1', OWNED_GROUP);
        await waitFor(() => expect(getApi().getSyncStatus('g1')).toBe('synced'));
    });

    it('remove o grupo quando ele foi apagado no servidor', async () => {
        let emit: ((group: Group | null, metadata: unknown) => void) | undefined;
        const storage = {
            subscribeToGroup: jest.fn((_id: string, onNext: typeof emit) => {
                emit = onNext;
                return () => undefined;
            }),
        } as unknown as StorageService;

        const { harness, getApi } = await renderHarness({ storage });
        const listener = jest.fn();
        getApi().subscribeToGroup('g1', listener);

        emit?.(null, { hasPendingWrites: false, fromCache: false });

        await waitFor(() => expect(listener).toHaveBeenCalledWith(null));
        expect(harness.removeFromMyGroups).toHaveBeenCalledWith('g1');
        expect(harness.onGroupSnapshot).toHaveBeenCalledWith('g1', null);
    });

    it('remove o grupo quando o usuário não é mais membro', async () => {
        await LocalGroupStore.saveGroup(OWNED_GROUP);

        let emit: ((group: Group | null, metadata: unknown) => void) | undefined;
        const storage = {
            subscribeToGroup: jest.fn((_id: string, onNext: typeof emit) => {
                emit = onNext;
                return () => undefined;
            }),
        } as unknown as StorageService;

        const { harness, getApi } = await renderHarness({ storage });
        getApi().subscribeToGroup('g1', jest.fn());

        const outsider = makeGroup({
            id: 'g1',
            ownerId: 'outro',
            members: [{ id: 'outro', name: 'Outro', status: 'active' }],
            memberIds: ['outro'],
        });

        emit?.(outsider, { hasPendingWrites: false, fromCache: false });

        await waitFor(() => expect(harness.removeFromMyGroups).toHaveBeenCalledWith('g1'));
    });

    it('não remove o grupo com snapshot não confirmado (cache/escrita pendente)', async () => {
        await LocalGroupStore.saveGroup(OWNED_GROUP);

        let emit: ((group: Group | null, metadata: unknown) => void) | undefined;
        const storage = {
            subscribeToGroup: jest.fn((_id: string, onNext: typeof emit) => {
                emit = onNext;
                return () => undefined;
            }),
        } as unknown as StorageService;

        const { harness, getApi } = await renderHarness({ storage });
        getApi().subscribeToGroup('g1', jest.fn());

        const staleBeforeJoin = makeGroup({
            id: 'g1',
            ownerId: 'outro',
            members: [{ id: 'outro', name: 'Outro', status: 'active' }],
            memberIds: ['outro'],
        });

        emit?.(staleBeforeJoin, { hasPendingWrites: true, fromCache: false });
        emit?.(staleBeforeJoin, { hasPendingWrites: false, fromCache: true });

        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(harness.removeFromMyGroups).not.toHaveBeenCalled();
        expect(harness.onGroupSnapshot).not.toHaveBeenCalledWith('g1', null);
        expect(await LocalGroupStore.getGroup('g1')).not.toBeNull();
    });

    it('mantém a cópia local quando há operação pendente', async () => {
        const local = { ...OWNED_GROUP, name: 'Nome local' };
        await LocalGroupStore.saveGroup(local);

        // Simula operação pendente para o grupo.
        await OperationQueue.enqueue({ id: 'op-1', groupId: 'g1', type: 'addExpense', payload: {} });

        let emit: ((group: Group | null, metadata: unknown) => void) | undefined;
        const storage = {
            subscribeToGroup: jest.fn((_id: string, onNext: typeof emit) => {
                emit = onNext;
                return () => undefined;
            }),
        } as unknown as StorageService;

        const { harness, getApi } = await renderHarness({ storage });
        const listener = jest.fn();
        getApi().subscribeToGroup('g1', listener);

        emit?.({ ...OWNED_GROUP, name: 'Nome do servidor' }, { hasPendingWrites: true, fromCache: false });

        await waitFor(() => expect(listener).toHaveBeenCalled());
        expect(listener.mock.calls[0][0]?.name).toBe('Nome local');
        expect(harness.removeFromMyGroups).not.toHaveBeenCalled();
    });

    it('marca offline quando o backend sinaliza queda', async () => {
        let onOffline: (() => void) | undefined;
        const storage = {
            subscribeToGroup: jest.fn((_id: string, _onNext: unknown, offline: () => void) => {
                onOffline = offline;
                return () => undefined;
            }),
        } as unknown as StorageService;

        const { getApi } = await renderHarness({ storage });
        getApi().subscribeToGroup('g1', jest.fn());

        onOffline?.();

        await waitFor(() => expect(getApi().getSyncStatus('g1')).toBe('offline'));
    });
});
