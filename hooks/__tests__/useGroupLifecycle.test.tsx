import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, waitFor } from '@testing-library/react-native';

import { useGroupLifecycle } from '../useGroupLifecycle';
import { LocalGroupStore } from '../../services/LocalGroupStore';
import { OperationQueue } from '../../services/OperationQueue';
import type { StorageService } from '../../services/StorageInterface';
import type { Group } from '../../types';
import { makeGroup, makeMember } from '../../utils/__tests__/fixtures';

jest.mock('../../firebaseConfig', () => ({ db: {} }));

jest.mock('firebase/firestore', () => ({
    collection: jest.fn(),
    doc: jest.fn(),
    getDoc: jest.fn(),
    getDocs: jest.fn(),
    query: jest.fn(),
    runTransaction: jest.fn(),
    setDoc: jest.fn(),
    updateDoc: jest.fn(),
    where: jest.fn(),
}));

type Api = ReturnType<typeof useGroupLifecycle>;
let api: Api | null = null;

interface Harness {
    storage: StorageService;
    pendingGroups: Set<string>;
    commitGroup: jest.Mock;
    saveGroupLocally: jest.Mock;
    addToMyGroups: jest.Mock;
    removeFromMyGroups: jest.Mock;
    clearCurrentGroup: jest.Mock;
}

function Probe({ harness }: { harness: Harness }) {
    const current = useGroupLifecycle({
        storage: harness.storage,
        userId: 'guest-1',
        currentGroup: null,
        currentGroupRef: { current: null },
        commitGroup: harness.commitGroup,
        clearCurrentGroup: harness.clearCurrentGroup,
        pendingGroups: { current: harness.pendingGroups },
        saveGroupLocally: harness.saveGroupLocally,
        enqueueOperation: jest.fn(async () => undefined),
        addToMyGroups: harness.addToMyGroups,
        removeFromMyGroups: harness.removeFromMyGroups,
        ensureMemberIdsMigrated: jest.fn(),
        setIsLoading: jest.fn(),
    });

    React.useEffect(() => {
        api = current;
    }, [current]);

    return null;
}

function groupWithGuest(status: 'pending' | 'active'): Group {
    return makeGroup({
        id: 'group-1',
        ownerId: 'owner-1',
        members: [
            makeMember({ id: 'owner-1', name: 'Dono', status: 'active' }),
            makeMember({ id: 'guest-1', name: 'Convidado', status }),
        ],
    });
}

async function setup(storage: StorageService, pendingIds: string[] = []) {
    const harness: Harness = {
        storage,
        pendingGroups: new Set(pendingIds),
        commitGroup: jest.fn(),
        saveGroupLocally: jest.fn(async () => undefined),
        addToMyGroups: jest.fn(),
        removeFromMyGroups: jest.fn(),
        clearCurrentGroup: jest.fn(),
    };

    await render(<Probe harness={harness} />);
    await waitFor(() => expect(api).not.toBeNull());

    return { harness, getApi: () => api as Api };
}

describe('useGroupLifecycle.checkGroupStatus', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
        await OperationQueue.clear();
        api = null;
    });

    it('consulta o servidor e informa que o pedido continua pendente', async () => {
        const pending = groupWithGuest('pending');
        const storage = {
            getGroup: jest.fn(async () => pending),
        } as unknown as StorageService;

        const { harness, getApi } = await setup(storage);

        await expect(getApi().checkGroupStatus('group-1')).resolves.toBe('pending');
        expect(harness.saveGroupLocally).toHaveBeenCalledWith(expect.objectContaining({ id: 'group-1' }));
        expect(harness.commitGroup).toHaveBeenCalledWith(expect.objectContaining({ id: 'group-1' }));
    });

    it('informa quando o pedido foi aprovado', async () => {
        const active = groupWithGuest('active');
        const storage = {
            getGroup: jest.fn(async () => active),
        } as unknown as StorageService;

        const { harness, getApi } = await setup(storage);

        await expect(getApi().checkGroupStatus('group-1')).resolves.toBe('active');
        expect(harness.addToMyGroups).toHaveBeenCalledWith('group-1');
        expect(harness.commitGroup).toHaveBeenCalled();
    });

    it('remove a cópia local quando o usuário não é mais membro', async () => {
        const outer = makeGroup({
            id: 'group-1',
            ownerId: 'owner-1',
            members: [makeMember({ id: 'owner-1', name: 'Dono', status: 'active' })],
        });
        await LocalGroupStore.saveGroup(outer);

        const storage = {
            getGroup: jest.fn(async () => outer),
        } as unknown as StorageService;

        const { harness, getApi } = await setup(storage);

        await expect(getApi().checkGroupStatus('group-1')).resolves.toBe('not_member');
        expect(await LocalGroupStore.getGroup('group-1')).toBeNull();
        expect(harness.removeFromMyGroups).toHaveBeenCalledWith('group-1');
        expect(harness.clearCurrentGroup).toHaveBeenCalled();
    });

    it('distingue grupo inexistente de falha de rede', async () => {
        const storageNotFound = {
            getGroup: jest.fn(async () => null),
        } as unknown as StorageService;
        const notFound = await setup(storageNotFound);
        await expect(notFound.getApi().checkGroupStatus('group-1')).resolves.toBe('not_found');

        api = null;
        const storageOffline = {
            getGroup: jest.fn(async () => {
                throw new Error('offline');
            }),
        } as unknown as StorageService;
        const offline = await setup(storageOffline);
        await expect(offline.getApi().checkGroupStatus('group-1')).resolves.toBe('error');
        expect(offline.harness.commitGroup).not.toHaveBeenCalled();
    });

    it('não sobrescreve uma operação local ainda na fila', async () => {
        const storage = {
            getGroup: jest.fn(async () => groupWithGuest('pending')),
        } as unknown as StorageService;

        const { getApi } = await setup(storage, ['group-1']);

        await expect(getApi().checkGroupStatus('group-1')).resolves.toBe('pending');
        expect(storage.getGroup).not.toHaveBeenCalled();
    });
});
