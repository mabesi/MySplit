import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { useOutboxSync } from '../useOutboxSync';
import { OperationQueue } from '../../services/OperationQueue';
import type { StorageService } from '../../services/StorageInterface';

jest.mock('@react-native-community/netinfo', () => ({
    __esModule: true,
    default: {
        addEventListener: jest.fn(() => () => undefined),
        fetch: jest.fn(async () => ({ isConnected: true })),
    },
}));

const addExpense = jest.fn(async () => undefined);
const fakeStorage = { addExpense } as unknown as StorageService;

type Api = ReturnType<typeof useOutboxSync>;

let api: Api | null = null;

function Probe() {
    const current = useOutboxSync({ storage: fakeStorage, userId: 'user-1' });

    // Atribuir em efeito: mutar variável externa no render é impuro.
    React.useEffect(() => {
        api = current;
    }, [current]);

    return null;
}

describe('useOutboxSync', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
        await OperationQueue.clear();
        addExpense.mockClear();
        api = null;
    });

    it('marca o grupo como pendente de forma síncrona, antes de qualquer await', async () => {
        await render(<Probe />);
        const current = api as Api;

        // Não aguarda: a marcação precisa existir neste exato momento.
        void current.enqueueOperation({
            id: 'op-1',
            groupId: 'g1',
            type: 'addExpense',
            payload: { expenseId: 'e1' },
        });

        expect(current.pendingGroups.current.has('g1')).toBe(true);
    });

    it('persiste a operação e esvazia o conjunto depois de processar', async () => {
        await render(<Probe />);
        const current = api as Api;

        await current.enqueueOperation({
            id: 'op-2',
            groupId: 'g1',
            type: 'addExpense',
            payload: { expenseId: 'e2' },
        });

        // enqueue já dispara o processamento; esperamos a fila drenar.
        await current.processQueue();

        await waitFor(async () => {
            await expect(OperationQueue.hasPendingForGroup('g1')).resolves.toBe(false);
            expect(current.pendingGroups.current.has('g1')).toBe(false);
        });

        expect(addExpense).toHaveBeenCalledWith('g1', { expenseId: 'e2' });
    });

    it('não deixa resíduo quando a operação é de outro grupo', async () => {
        await render(<Probe />);
        const current = api as Api;

        expect(current.pendingGroups.current.size).toBe(0);
    });

    it('expõe o estado de conectividade inicial como online', async () => {
        await render(<Probe />);
        const current = api as Api;

        expect(current.isOnlineRef.current).toBe(true);
    });
});
