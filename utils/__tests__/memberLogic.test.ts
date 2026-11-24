import {
    applyMemberApproval,
    applyMemberMerge,
    applyMemberRemoval,
    deriveMemberIds,
    findNameConflict,
    isVirtualMember,
    normalizeGroupMemberIds,
    normalizeName,
    prepareMemberApproval,
    sameStringArray,
    withMemberIds,
} from '../memberLogic';
import { makeExpense, makeGroup, makeGroupOfThree, makeMember } from './fixtures';

describe('deriveMemberIds / withMemberIds', () => {
    it('deriva todos os ids e só os ativos', () => {
        const members = [
            makeMember({ id: 'a', name: 'A' }),
            makeMember({ id: 'b', name: 'B', status: 'pending' }),
            makeMember({ id: 'c', name: 'C' }),
        ];

        expect(deriveMemberIds(members)).toEqual({
            memberIds: ['a', 'b', 'c'],
            activeMemberIds: ['a', 'c'],
        });
    });

    it('trata status ausente como ativo', () => {
        const members = [{ id: 'a', name: 'A' }];
        expect(deriveMemberIds(members).activeMemberIds).toEqual(['a']);
    });

    it('recalcula os arrays preservando o resto do grupo', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'b', name: 'B', status: 'pending' }),
            ],
            memberIds: ['valor-errado'],
            activeMemberIds: ['valor-errado'],
        });

        const result = withMemberIds(group);

        expect(result.memberIds).toEqual(['owner-1', 'b']);
        expect(result.activeMemberIds).toEqual(['owner-1']);
        expect(result.name).toBe(group.name);
        expect(group.memberIds).toEqual(['valor-errado']); // não muta
    });

    it('normalizeGroupMemberIds é equivalente a withMemberIds', () => {
        const group = makeGroup({ memberIds: ['x'], activeMemberIds: ['x'] });
        expect(normalizeGroupMemberIds(group)).toEqual(withMemberIds(group));
    });
});

describe('sameStringArray', () => {
    it('compara conteúdo e ordem', () => {
        expect(sameStringArray(['a', 'b'], ['a', 'b'])).toBe(true);
        expect(sameStringArray(['a', 'b'], ['b', 'a'])).toBe(false);
        expect(sameStringArray(['a'], ['a', 'b'])).toBe(false);
        expect(sameStringArray([], [])).toBe(true);
    });

    it('recusa valores não-array', () => {
        expect(sameStringArray(undefined, [])).toBe(false);
        expect(sameStringArray(['a'], undefined)).toBe(false);
    });
});

describe('normalizeName', () => {
    it('ignora maiúsculas, espaços e acentos', () => {
        expect(normalizeName('  João ')).toBe('joao');
        expect(normalizeName('JOAO')).toBe('joao');
        expect(normalizeName('José  Ávila')).toBe('jose  avila');
    });

    it('mantém string vazia para nome vazio', () => {
        expect(normalizeName('   ')).toBe('');
    });
});

describe('isVirtualMember', () => {
    it('reconhece pela flag ou pelo prefixo do id', () => {
        expect(isVirtualMember(makeMember({ id: 'user-123', name: 'X' }))).toBe(true);
        expect(isVirtualMember(makeMember({ id: 'abc', name: 'X', virtual: true }))).toBe(true);
        expect(isVirtualMember(makeMember({ id: 'abc', name: 'X' }))).toBe(false);
    });
});

describe('findNameConflict', () => {
    const group = makeGroup({
        members: [
            makeMember({ id: 'owner-1', name: 'Dono' }),
            makeMember({ id: 'ana', name: 'Ana' }),
            makeMember({ id: 'pen', name: 'Pedro', status: 'pending' }),
            makeMember({ id: 'user-1', name: 'Vera', virtual: true }),
            makeMember({ id: 'user-2', name: 'Vera', virtual: true }),
        ],
    });

    it('não acusa conflito quando o nome está livre', () => {
        expect(findNameConflict(group, 'Zeca')).toBeNull();
    });

    it('não acusa conflito para nome vazio', () => {
        expect(findNameConflict(group, '   ')).toBeNull();
    });

    it('reserva o nome do dono com prioridade máxima', () => {
        expect(findNameConflict(group, 'dono')?.type).toBe('owner');
    });

    it('detecta nome de membro ativo, ignorando acentos', () => {
        expect(findNameConflict(group, 'ANA')?.type).toBe('active');
    });

    it('detecta nome reservado por pedido pendente', () => {
        expect(findNameConflict(group, 'pedro')?.type).toBe('pending');
    });

    it('retorna o membro virtual único (pode ser assumido)', () => {
        const single = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'user-1', name: 'Vera', virtual: true }),
            ],
        });

        const conflict = findNameConflict(single, 'Vera');
        expect(conflict?.type).toBe('virtual');
    });

    it('marca como ambíguo quando há mais de um virtual com o mesmo nome', () => {
        const conflict = findNameConflict(group, 'Vera');
        expect(conflict?.type).toBe('ambiguous');
    });

    it('ignora o membro excluído da busca', () => {
        expect(findNameConflict(group, 'Ana', 'ana')).toBeNull();
    });
});

describe('prepareMemberApproval', () => {
    it('recusa quando o membro não existe', () => {
        expect(prepareMemberApproval(makeGroup(), 'nope')).toEqual({
            ok: false,
            reason: 'not_found',
        });
    });

    it('aprova sem merge quando o membro já é ativo', () => {
        expect(prepareMemberApproval(makeGroup(), 'owner-1')).toEqual({ ok: true });
    });

    it('recusa quando o nome conflita com o dono', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'pen', name: 'Dono', status: 'pending' }),
            ],
        });

        expect(prepareMemberApproval(group, 'pen')).toEqual({
            ok: false,
            reason: 'name_reserved',
        });
    });

    it('recusa quando o nome pertence a um membro ativo', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'ana', name: 'Ana' }),
                makeMember({ id: 'pen', name: 'Ana', status: 'pending' }),
            ],
        });

        expect(prepareMemberApproval(group, 'pen')).toEqual({
            ok: false,
            reason: 'name_taken',
        });
    });

    it('aprova com merge quando existe um único virtual com o mesmo nome', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'user-1', name: 'Vera', virtual: true }),
                makeMember({ id: 'pen', name: 'Vera', status: 'pending' }),
            ],
        });

        expect(prepareMemberApproval(group, 'pen')).toEqual({
            ok: true,
            mergeMemberId: 'user-1',
        });
    });
});

describe('applyMemberMerge', () => {
    it('transfere pagamentos, splitAmong e autoria', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'user-1', name: 'Vera', virtual: true }),
                makeMember({ id: 'pen', name: 'Vera', status: 'pending' }),
            ],
            expenses: [
                makeExpense({
                    id: 'e1',
                    amount: 10,
                    paidBy: 'user-1',
                    splitAmong: ['user-1', 'owner-1'],
                    createdBy: 'user-1',
                }),
            ],
        });

        const result = applyMemberMerge(group, 'user-1', 'pen');
        const expense = result.expenses[0];

        expect(expense.paidBy).toBe('pen');
        expect(expense.createdBy).toBe('pen');
        // O id antigo é removido e o novo entra no fim da lista.
        expect(expense.splitAmong).toEqual(['owner-1', 'pen']);
        expect(result.members.map((member) => member.id)).toEqual(['owner-1', 'pen']);
        expect(result.memberIds).toEqual(['owner-1', 'pen']);
    });

    it('não duplica o id no splitAmong', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'user-1', name: 'Vera', virtual: true }),
                makeMember({ id: 'pen', name: 'Vera', status: 'pending' }),
            ],
            expenses: [
                makeExpense({
                    id: 'e1',
                    amount: 10,
                    splitAmong: ['user-1', 'pen', 'owner-1'],
                }),
            ],
        });

        const result = applyMemberMerge(group, 'user-1', 'pen');
        expect(result.expenses[0].splitAmong).toEqual(['pen', 'owner-1']);
    });

    it('não faz nada quando os ids são iguais', () => {
        const group = makeGroup();
        expect(applyMemberMerge(group, 'a', 'a')).toBe(group);
    });

    it('recusa mesclar o dono', () => {
        const group = makeGroup();
        expect(() => applyMemberMerge(group, 'owner-1', 'x')).toThrow('owner');
        expect(() => applyMemberMerge(group, 'x', 'owner-1')).toThrow('owner');
    });

    it('recusa quando o id de destino é o dono, mesmo que a origem não exista', () => {
        const group = makeGroup();
        expect(() => applyMemberMerge(group, 'nope', 'owner-1')).toThrow('owner');
    });

    it('não faz nada quando a origem não existe e o destino não é o dono', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'ana', name: 'Ana' }),
            ],
        });
        expect(applyMemberMerge(group, 'nope', 'ana')).toBe(group);
    });
});

describe('applyMemberApproval', () => {
    it('ativa o membro pendente', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'pen', name: 'Pedro', status: 'pending' }),
            ],
        });

        const result = applyMemberApproval(group, 'pen');

        expect(result.members.find((member) => member.id === 'pen')?.status).toBe('active');
        expect(result.activeMemberIds).toEqual(['owner-1', 'pen']);
    });

    it('assume o nome canônico do virtual ao mesclar', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'user-1', name: 'Vera', virtual: true }),
                makeMember({ id: 'pen', name: 'Verinha', status: 'pending' }),
            ],
        });

        const result = applyMemberApproval(group, 'pen', 'user-1');
        const merged = result.members.find((member) => member.id === 'pen');

        expect(merged?.name).toBe('Vera');
        expect(merged?.status).toBe('active');
        expect(result.members.some((member) => member.id === 'user-1')).toBe(false);
    });
});

describe('applyMemberRemoval', () => {
    it('remove o membro e as despesas pagas por ele', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'ana', name: 'Ana' }),
            ],
            expenses: [
                makeExpense({ id: 'e1', amount: 10, paidBy: 'ana', splitAmong: ['owner-1', 'ana'] }),
                makeExpense({ id: 'e2', amount: 20, paidBy: 'owner-1', splitAmong: ['owner-1', 'ana'] }),
            ],
        });

        const result = applyMemberRemoval(group, 'ana');

        expect(result.members.map((member) => member.id)).toEqual(['owner-1']);
        expect(result.expenses.map((expense) => expense.id)).toEqual(['e2']);
        expect(result.expenses[0].splitAmong).toEqual(['owner-1']);
        expect(result.activeMemberIds).toEqual(['owner-1']);
    });

    it('descarta despesa que ficaria sem participantes', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'ana', name: 'Ana' }),
            ],
            expenses: [
                makeExpense({ id: 'e1', amount: 10, paidBy: 'owner-1', splitAmong: ['ana'] }),
            ],
        });

        const result = applyMemberRemoval(group, 'ana');
        expect(result.expenses).toEqual([]);
    });

    it('recusa remover o dono', () => {
        expect(() => applyMemberRemoval(makeGroup(), 'owner-1')).toThrow('owner');
    });

    it('não faz nada quando o membro não existe', () => {
        const group = makeGroup();
        expect(applyMemberRemoval(group, 'nope')).toBe(group);
    });

    it('não muta o grupo original', () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 10, paidBy: 'ana', splitAmong: ['owner-1', 'ana'] }),
        ]);
        const snapshot = JSON.parse(JSON.stringify(group));

        applyMemberRemoval(group, 'ana');

        expect(group).toEqual(snapshot);
    });
});
