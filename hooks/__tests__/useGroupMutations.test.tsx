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
}: {
    group: Group;
    enqueueOperation?: jest.Mock;
    saveGroupLocally?: jest.Mock;
}) {
    const current = useGroupMutations({
        currentGroup: group,
        currentGroupRef: { current: group },
        commitGroup: jest.fn(),
        pendingGroups: { current: new Set<string>() },
        saveGroupLocally,
        enqueueOperation,
        userId: 'owner-1',
    });

    React.useEffect(() => {
        api = current;
    }, [current]);

    return null;
}

async function setup(group: Group) {
    const enqueueOperation = jest.fn(async (_operation: unknown) => undefined);
    const saveGroupLocally = jest.fn(async (_group: Group) => undefined);

    await render(<Probe group={group} enqueueOperation={enqueueOperation} saveGroupLocally={saveGroupLocally} />);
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

    it('deleteExpense recusa despesa anterior a um acerto', async () => {
        const group = makeGroupOfThree([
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
