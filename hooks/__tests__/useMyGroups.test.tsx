import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, waitFor } from '@testing-library/react-native';

import { useMyGroups } from '../useMyGroups';
import { LocalGroupStore } from '../../services/LocalGroupStore';
import { OperationQueue } from '../../services/OperationQueue';
import type { StorageService } from '../../services/StorageInterface';
import { makeGroup } from '../../utils/__tests__/fixtures';

type Api = ReturnType<typeof useMyGroups>;
let api: Api | null = null;

function Probe({ storage, pendingGroups }: {
    storage: StorageService;
    pendingGroups: React.MutableRefObject<Set<string>>;
}) {
    const current = useMyGroups({
        storage,
        userId: 'user-1',
        pendingGroups,
        onGroupRemoved: jest.fn(),
    });

    React.useEffect(() => {
        api = current;
    }, [current]);

    return null;
}

/** Grupo do usuário do teste ('user-1'). */
function myGroup(id: string) {
    return makeGroup({
        id,
        ownerId: 'user-1',
        members: [{ id: 'user-1', name: 'Eu', status: 'active' }],
        memberIds: ['user-1'],
        activeMemberIds: ['user-1'],
    });
}

function makeStorage(overrides: Partial<StorageService> = {}): StorageService {
    return {
        getGroupsForUser: jest.fn(async () => []),
        getGroup: jest.fn(async () => null),
        ...overrides,
    } as unknown as StorageService;
}

async function renderHook(storage: StorageService, pendingGroups = new Set<string>()) {
    const ref = { current: pendingGroups };
    await render(<Probe storage={storage} pendingGroups={ref} />);
    return () => api as Api;
}

describe('useMyGroups', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
        await OperationQueue.clear();
        api = null;
    });

    it('carrega a lista salva e a do store local', async () => {
        await AsyncStorage.setItem('myGroups', JSON.stringify(['saved-1']));
        await LocalGroupStore.saveGroup(myGroup('local-1'));

        const storage = makeStorage({
            getGroup: jest.fn(async (id: string) => myGroup(id)),
        });

        const getApi = await renderHook(storage);

        await waitFor(() => {
            const { myGroups } = getApi();
            expect(myGroups).toEqual(expect.arrayContaining(['saved-1', 'local-1']));
        });
    });

    it('descarta grupo apagado no servidor', async () => {
        await AsyncStorage.setItem('myGroups', JSON.stringify(['gone']));
        const storage = makeStorage({ getGroup: jest.fn(async () => null) });

        const getApi = await renderHook(storage);

        await waitFor(() => expect(getApi().myGroups).not.toContain('gone'));
    });

    it('remove grupo do qual o usuário não é mais membro', async () => {
        await AsyncStorage.setItem('myGroups', JSON.stringify(['g1']));
        const outsider = makeGroup({
            id: 'g1',
            members: [{ id: 'outro', name: 'Outro', status: 'active' }],
            memberIds: ['outro'],
        });
        const storage = makeStorage({ getGroup: jest.fn(async () => outsider) });

        const getApi = await renderHook(storage);

        await waitFor(() => expect(getApi().myGroups).not.toContain('g1'));
    });

    it('não valida grupo com operação pendente', async () => {
        await AsyncStorage.setItem('myGroups', JSON.stringify(['pending-1']));
        const getGroup = jest.fn(async () => null);
        const storage = makeStorage({ getGroup });

        const getApi = await renderHook(storage, new Set(['pending-1']));

        await waitFor(() => expect(getApi().myGroups).toContain('pending-1'));
        expect(getGroup).not.toHaveBeenCalledWith('pending-1');
    });

    it('mantém a cópia local quando a verificação falha (offline)', async () => {
        await AsyncStorage.setItem('myGroups', JSON.stringify(['offline-1']));
        const storage = makeStorage({
            getGroup: jest.fn(async () => {
                throw new Error('offline');
            }),
        });

        const getApi = await renderHook(storage);

        await waitFor(() => expect(getApi().myGroups).toContain('offline-1'));
    });

    it('inclui grupos descobertos no servidor', async () => {
        const discovered = myGroup('discovered-1');
        const storage = makeStorage({
            getGroupsForUser: jest.fn(async () => [discovered]),
            getGroup: jest.fn(async () => discovered),
        });

        const getApi = await renderHook(storage);

        await waitFor(() => expect(getApi().myGroups).toContain('discovered-1'));
    });

    it('addToMyGroups não duplica', async () => {
        const getApi = await renderHook(makeStorage());

        await waitFor(() => expect(getApi()).toBeTruthy());
        getApi().addToMyGroups('g1');
        getApi().addToMyGroups('g1');

        await waitFor(() => expect(getApi().myGroups.filter(id => id === 'g1')).toHaveLength(1));
    });

    it('persiste a lista no AsyncStorage', async () => {
        const getApi = await renderHook(makeStorage());

        await waitFor(() => expect(getApi()).toBeTruthy());
        getApi().addToMyGroups('g-persist');

        await waitFor(async () => {
            const stored = JSON.parse((await AsyncStorage.getItem('myGroups')) || '[]');
            expect(stored).toContain('g-persist');
        });
    });
});
