import type { Expense, Group, Member } from '../../types';

/**
 * Fixtures compartilhadas pelos testes de caracterização.
 *
 * Mantidas determinísticas: nada aqui usa Date.now() por padrão, para que uma
 * asserção não quebre por causa de relógio.
 */
export const OWNER_ID = 'owner-1';
export const CREATED_AT = 1_700_000_000_000;

export function makeMember(overrides: Partial<Member> & { id: string; name: string }): Member {
    return { status: 'active', ...overrides };
}

export function makeExpense(overrides: Partial<Expense> & { id: string }): Expense {
    return {
        title: 'Despesa',
        amount: 0,
        paidBy: OWNER_ID,
        splitAmong: [OWNER_ID],
        date: CREATED_AT,
        createdBy: OWNER_ID,
        createdAt: CREATED_AT,
        ...overrides,
    };
}

export function makeGroup(overrides: Partial<Group> = {}): Group {
    const members: Member[] = overrides.members ?? [
        makeMember({ id: OWNER_ID, name: 'Dono' }),
    ];

    return {
        id: 'group-1',
        name: 'Caldas',
        currency: 'BRL',
        ownerId: OWNER_ID,
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
        version: 1,
        members,
        expenses: [],
        memberIds: members.map((member) => member.id),
        activeMemberIds: members
            .filter((member) => (member.status ?? 'active') === 'active')
            .map((member) => member.id),
        ...overrides,
    };
}

/** Three active members: owner, ana and bia. */
export function makeGroupOfThree(expenses: Expense[] = []): Group {
    return makeGroup({
        members: [
            makeMember({ id: OWNER_ID, name: 'Dono' }),
            makeMember({ id: 'ana', name: 'Ana' }),
            makeMember({ id: 'bia', name: 'Bia' }),
        ],
        expenses,
    });
}
