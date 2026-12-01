import React from 'react';
import { render, waitFor } from '@testing-library/react-native';

import { useGroupMutations } from '../useGroupMutations';
import type { Group } from '../../types';
import { makeExpense, makeGroup, makeGroupOfThree, makeMember } from '../../utils/__tests__/fixtures';

type Api = ReturnType<typeof useGroupMutations>;
let api: Api | null = null;

function Probe({
    group,
    enqueueOperation = jest.fn(async () => undefined),
    saveGroupLocally = jest.fn(async () => undefined),
    userId = 'owner-1',
}: {
    group: Group;
    enqueueOperation?: jest.Mock;
    saveGroupLocally?: jest.Mock;
    userId?: string;
}) {
    const current = useGroupMutations({
        currentGroup: group,
        currentGroupRef: { current: group },
        commitGroup: jest.fn(),
        pendingGroups: { current: new Set<string>() },
        saveGroupLocally,
        enqueueOperation,
        userId,
    });

    React.useEffect(() => {
        api = current;
    }, [current]);

    return null;
}

async function setup(group: Group, userId?: string) {
    const enqueueOperation = jest.fn(async (_operation: unknown) => undefined);
    const saveGroupLocally = jest.fn(async (_group: Group) => undefined);

    await render(<Probe group={group} enqueueOperation={enqueueOperation} saveGroupLocally={saveGroupLocally} userId={userId} />);
    await waitFor(() => expect(api).not.toBeNull());

    return { enqueueOperation, saveGroupLocally, getApi: () => api as Api };
}

describe('useGroupMutations', () => {
    beforeEach(() => {
        api = null;
    });

    it('addExpense persiste localmente e enfileira a operação', async () => {
        const { enqueueOperation, saveGroupLocally, getApi } = await setup(makeGroupOfThree());

        await getApi().addExpense('Mercado', 25, 'owner-1', ['owner-1', 'ana'], 1_700_000_000_000, '2026-11-24');

        expect(saveGroupLocally).toHaveBeenCalledTimes(1);
        const saved = (saveGroupLocally.mock.calls[0] as [Group])[0];
        expect(saved.expenses).toHaveLength(1);
        expect(saved.expenses[0]).toMatchObject({ title: 'Mercado', amount: 25, createdBy: 'owner-1' });

        expect(enqueueOperation).toHaveBeenCalledWith(expect.objectContaining({
            type: 'addExpense',
            groupId: 'group-1',
        }));
    });

    it('addExpense ignora valor zero ou negativo', async () => {
        const { enqueueOperation, getApi } = await setup(makeGroupOfThree());

        await getApi().addExpense('Zero', 0, 'owner-1', ['owner-1']);
        await getApi().addExpense('Negativo', -5, 'owner-1', ['owner-1']);

        expect(enqueueOperation).not.toHaveBeenCalled();
    });

    it('addMember recusa nome já usado', async () => {
        const { enqueueOperation, getApi } = await setup(makeGroupOfThree());

        const result = await getApi().addMember('Ana');

        expect(result).toEqual({ success: false, status: 'name_taken' });
        expect(enqueueOperation).not.toHaveBeenCalled();
    });

    it('addMember cria membro virtual quando o nome está livre', async () => {
        const { enqueueOperation, getApi } = await setup(makeGroupOfThree());

        const result = await getApi().addMember('Zeca');

        expect(result).toEqual({ success: true });
        expect(enqueueOperation).toHaveBeenCalledWith(expect.objectContaining({ type: 'addMember' }));
    });

    it('updateExpense edita mantendo criador e data de criação', async () => {
        const original = makeExpense({
            id: 'e1', title: 'Mercado', amount: 10, paidBy: 'owner-1',
            splitAmong: ['owner-1', 'ana'], createdBy: 'owner-1', createdAt: 1_000,
        });
        const { enqueueOperation, saveGroupLocally, getApi } = await setup(makeGroupOfThree([original]));

        const result = await getApi().updateExpense('e1', {
            title: 'Mercado editado',
            amount: 12.5,
            paidBy: 'ana',
            splitAmong: ['ana'],
            date: 1_700_000_000_000,
            dateString: '2026-11-24',
        });

        expect(result).toEqual({ success: true });
        const saved = (saveGroupLocally.mock.calls[0] as [Group])[0].expenses[0];
        expect(saved).toMatchObject({
            id: 'e1',
            title: 'Mercado editado',
            amount: 12.5,
            paidBy: 'ana',
            splitAmong: ['ana'],
            createdBy: 'owner-1',
            createdAt: 1_000,
        });
        expect(enqueueOperation).toHaveBeenCalledWith(expect.objectContaining({ type: 'updateExpense' }));
    });

    it('updateExpense recusa despesa anterior a um acerto', async () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 10, paidBy: 'owner-1', splitAmong: ['owner-1'], createdAt: 1_000 }),
            makeExpense({
                id: 's1', title: 'Acerto', settlement: true, amount: 5,
                paidBy: 'ana', splitAmong: ['owner-1'], createdAt: 2_000,
            }),
        ]);
        const { enqueueOperation, getApi } = await setup(group);

        const result = await getApi().updateExpense('e1', {
            title: 'Tarde demais', amount: 10, paidBy: 'owner-1', splitAmong: ['owner-1'], date: 1_000,
        });

        expect(result).toEqual({ success: false, status: 'has_later_settlement' });
        expect(enqueueOperation).not.toHaveBeenCalled();
    });

    it('updateExpense recusa membro editando despesa de outra pessoa', async () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 10, paidBy: 'owner-1', splitAmong: ['owner-1'], createdBy: 'owner-1', createdAt: 1_000 }),
        ]);
        const { enqueueOperation, getApi } = await setup(group, 'ana');

        const result = await getApi().updateExpense('e1', {
            title: 'Invasão', amount: 10, paidBy: 'ana', splitAmong: ['ana'], date: 1_000,
        });

        expect(result).toEqual({ success: false, status: 'not_allowed' });
        expect(enqueueOperation).not.toHaveBeenCalled();
    });

    it('updateExpense aceita o criador editando a própria despesa', async () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 10, paidBy: 'ana', splitAmong: ['ana'], createdBy: 'ana', createdAt: 1_000 }),
        ]);
        const { enqueueOperation, getApi } = await setup(group, 'ana');

        const result = await getApi().updateExpense('e1', {
            title: 'Corrigida', amount: 11, paidBy: 'ana', splitAmong: ['ana'], date: 1_000,
        });

        expect(result).toEqual({ success: true });
        expect(enqueueOperation).toHaveBeenCalledWith(expect.objectContaining({ type: 'updateExpense' }));
    });

    it('updateExpense recusa editar um acerto, mesmo para o dono', async () => {
        const settlement = makeExpense({
            id: 's1', title: 'Quitação', settlement: true, amount: 5,
            paidBy: 'ana', splitAmong: ['owner-1'], createdBy: 'owner-1', createdAt: 1_000,
        });
        const { enqueueOperation, getApi } = await setup(makeGroupOfThree([settlement]));

        const result = await getApi().updateExpense('s1', {
            title: 'Quitação', amount: 7, paidBy: 'ana', splitAmong: ['owner-1'], date: 1_000,
        });

        expect(result).toEqual({ success: false, status: 'settlement_immutable' });
        expect(enqueueOperation).not.toHaveBeenCalled();
    });

    it('updateExpense ignora valor zero', async () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 10, paidBy: 'owner-1', splitAmong: ['owner-1'], createdBy: 'owner-1' }),
        ]);
        const { enqueueOperation, getApi } = await setup(group);

        const result = await getApi().updateExpense('e1', {
            title: 'Zero', amount: 0, paidBy: 'owner-1', splitAmong: ['owner-1'], date: 1_000,
        });

        expect(result).toEqual({ success: false, status: 'invalid_amount' });
        expect(enqueueOperation).not.toHaveBeenCalled();
    });

    it('deleteExpense recusa despesa anterior a um acerto', async () => {        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 10, paidBy: 'owner-1', splitAmong: ['owner-1', 'ana'], createdAt: 1_000 }),
            makeExpense({
                id: 's1', title: 'Acerto', settlement: true, amount: 5,
                paidBy: 'ana', splitAmong: ['owner-1'], createdAt: 2_000,
            }),
        ]);
        const { enqueueOperation, getApi } = await setup(group);

        const result = await getApi().deleteExpense('e1');

        expect(result).toEqual({ success: false, status: 'has_later_settlement' });
        expect(enqueueOperation).not.toHaveBeenCalled();
    });

    it('deleteExpense remove e enfileira quando permitido', async () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 10, paidBy: 'owner-1', splitAmong: ['owner-1'] }),
        ]);
        const { enqueueOperation, getApi } = await setup(group);

        const result = await getApi().deleteExpense('e1');

        expect(result).toEqual({ success: true });
        expect(enqueueOperation).toHaveBeenCalledWith(expect.objectContaining({ type: 'deleteExpense' }));
    });

    it('removeMember não remove o dono', async () => {
        const { enqueueOperation, getApi } = await setup(makeGroupOfThree());

        await getApi().removeMember('owner-1');

        expect(enqueueOperation).not.toHaveBeenCalled();
    });

    it('approveMember ativa um pedido pendente', async () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'pen', name: 'Pedro', status: 'pending' }),
            ],
        });
        const { enqueueOperation, getApi } = await setup(group);

        const result = await getApi().approveMember('pen');

        expect(result).toEqual({ success: true });
        expect(enqueueOperation).toHaveBeenCalledWith(expect.objectContaining({
            type: 'updateMemberStatus',
            payload: { memberId: 'pen', status: 'active' },
        }));
    });

    it('rejectMember reaproveita a remoção de membro', async () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'pen', name: 'Pedro', status: 'pending' }),
            ],
        });
        const { enqueueOperation, getApi } = await setup(group);

        await getApi().rejectMember('pen');

        expect(enqueueOperation).toHaveBeenCalledWith(expect.objectContaining({ type: 'removeMember' }));
    });
});
