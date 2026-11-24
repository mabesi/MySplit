import AsyncStorage from '@react-native-async-storage/async-storage';
import { OperationQueue } from '../OperationQueue';

/**
 * Smoke test da infraestrutura de testes (Etapa 0).
 *
 * Prova que o mock oficial do AsyncStorage está ligado e que o código real de
 * serialização da fila roda em teste — sem isso, qualquer teste de serviço nas
 * próximas etapas falharia na inicialização. A cobertura completa da fila é da
 * Etapa 2; aqui ficam só as invariantes que a Etapa 0 precisa garantir.
 */
describe('OperationQueue (infra + invariantes básicas)', () => {
    beforeEach(async () => {
        await AsyncStorage.clear();
        await OperationQueue.clear();
    });

    it('enfileira e lê de volta', async () => {
        await OperationQueue.enqueue({
            id: 'op-1',
            groupId: 'g1',
            type: 'addExpense',
            payload: { expenseId: 'e1' },
        });

        const all = await OperationQueue.getAll();

        expect(all).toHaveLength(1);
        expect(all[0]).toMatchObject({
            id: 'op-1',
            groupId: 'g1',
            type: 'addExpense',
            attempts: 0,
        });
        await expect(OperationQueue.hasAny()).resolves.toBe(true);
        await expect(OperationQueue.count()).resolves.toBe(1);
    });

    it('preserva a ordem de criação', async () => {
        await OperationQueue.enqueue({
            id: 'a',
            groupId: 'g1',
            type: 'createGroup',
            payload: {},
            createdAt: 1_000,
        });
        await OperationQueue.enqueue({
            id: 'b',
            groupId: 'g1',
            type: 'addExpense',
            payload: {},
            createdAt: 2_000,
        });

        const all = await OperationQueue.getAll();

        expect(all.map((op) => op.id)).toEqual(['a', 'b']);
    });

    it('coalesce operações com o mesmo id preservando a posição original', async () => {
        await OperationQueue.enqueue({
            id: 'g1',
            groupId: 'g1',
            type: 'updateGroup',
            payload: { name: 'Casa' },
            createdAt: 1_000,
        });
        await OperationQueue.enqueue({
            id: 'other',
            groupId: 'g1',
            type: 'addExpense',
            payload: {},
            createdAt: 2_000,
        });
        await OperationQueue.enqueue({
            id: 'g1',
            groupId: 'g1',
            type: 'updateGroup',
            payload: { currency: 'USD' },
            createdAt: 3_000,
        });

        const all = await OperationQueue.getAll();

        expect(all).toHaveLength(2);
        expect(all[0].id).toBe('g1');
        expect(all[0].payload).toEqual({ name: 'Casa', currency: 'USD' });
        expect(all[0].createdAt).toBe(1_000);
    });

    it('remove operação e opera por grupo', async () => {
        await OperationQueue.enqueue({ id: 'x', groupId: 'g1', type: 'addExpense', payload: {} });
        await OperationQueue.enqueue({ id: 'y', groupId: 'g2', type: 'addExpense', payload: {} });

        await expect(OperationQueue.hasPendingForGroup('g1')).resolves.toBe(true);
        await expect(OperationQueue.getForGroup('g2')).resolves.toHaveLength(1);

        await OperationQueue.remove('x');
        await expect(OperationQueue.hasPendingForGroup('g1')).resolves.toBe(false);

        await OperationQueue.removeGroup('g2');
        await expect(OperationQueue.hasAny()).resolves.toBe(false);
    });

    it('registra falha incrementando tentativas', async () => {
        await OperationQueue.enqueue({ id: 'z', groupId: 'g1', type: 'addExpense', payload: {} });

        await OperationQueue.markFailure('z', new Error('permission-denied'));
        const [operation] = await OperationQueue.getAll();

        expect(operation.attempts).toBe(1);
        expect(operation.lastError).toBe('permission-denied');
        expect(typeof operation.lastAttemptAt).toBe('number');
    });

    it('notifica assinantes em toda escrita e para ao desinscrever', async () => {
        const listener = jest.fn();
        const unsubscribe = OperationQueue.subscribe(listener);

        await OperationQueue.enqueue({ id: 'k', groupId: 'g1', type: 'addExpense', payload: {} });
        expect(listener).toHaveBeenCalledTimes(1);

        unsubscribe();
        await OperationQueue.remove('k');
        expect(listener).toHaveBeenCalledTimes(1);
    });
});
