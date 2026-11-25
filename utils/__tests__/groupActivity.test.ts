import {
    ACTIVITY_TOUCH_INTERVAL_MS,
    GROUP_RETENTION_MS,
    activityFields,
    canLeaveGroup,
    shouldTouchActivity,
} from '../groupActivity';
import { makeExpense, makeGroup, makeGroupOfThree, makeMember } from './fixtures';

describe('shouldTouchActivity', () => {
    const now = 1_800_000_000_000;

    it('atualiza quando o grupo nunca foi tocado', () => {
        expect(shouldTouchActivity(undefined, now)).toBe(true);
    });

    it('atualiza depois da janela de 28 dias', () => {
        expect(shouldTouchActivity(now - ACTIVITY_TOUCH_INTERVAL_MS, now)).toBe(true);
        expect(shouldTouchActivity(now - ACTIVITY_TOUCH_INTERVAL_MS - 1, now)).toBe(true);
    });

    it('não atualiza antes da janela (no máximo uma escrita por mês)', () => {
        expect(shouldTouchActivity(now - ACTIVITY_TOUCH_INTERVAL_MS + 1, now)).toBe(false);
        expect(shouldTouchActivity(now, now)).toBe(false);
    });

    it('trata valor inválido como "nunca tocado"', () => {
        expect(shouldTouchActivity(Number.NaN, now)).toBe(true);
    });
});

describe('activityFields', () => {
    it('define expiresAt 12 meses depois da atividade', () => {
        const now = 1_700_000_000_000;
        const fields = activityFields(now);

        expect(fields.lastActivityAt).toBe(now);
        expect(fields.expiresAt - fields.lastActivityAt).toBe(GROUP_RETENTION_MS);
        expect(GROUP_RETENTION_MS).toBe(365 * 24 * 60 * 60 * 1000);
    });
});

describe('canLeaveGroup', () => {
    it('recusa o dono', () => {
        expect(canLeaveGroup(makeGroupOfThree(), 'owner-1')).toEqual({
            allowed: false,
            reason: 'owner',
        });
    });

    it('recusa quem não é membro', () => {
        expect(canLeaveGroup(makeGroupOfThree(), 'estranho')).toEqual({
            allowed: false,
            reason: 'not_member',
        });
    });

    it('recusa quem já saiu', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'ana', name: 'Ana', status: 'left' }),
            ],
        });

        expect(canLeaveGroup(group, 'ana')).toEqual({
            allowed: false,
            reason: 'not_member',
        });
    });

    it('permite sair com saldo zero', () => {
        expect(canLeaveGroup(makeGroupOfThree(), 'ana')).toEqual({ allowed: true });
    });

    it('recusa sair com dívida em aberto', () => {
        const group = makeGroupOfThree([
            makeExpense({
                id: 'e1',
                amount: 30,
                paidBy: 'owner-1',
                splitAmong: ['owner-1', 'ana', 'bia'],
            }),
        ]);

        expect(canLeaveGroup(group, 'ana')).toEqual({
            allowed: false,
            reason: 'balance',
        });
    });

    it('recusa sair com crédito a receber', () => {
        const group = makeGroupOfThree([
            makeExpense({
                id: 'e1',
                amount: 30,
                paidBy: 'ana',
                splitAmong: ['owner-1', 'ana', 'bia'],
            }),
        ]);

        expect(canLeaveGroup(group, 'ana')).toEqual({
            allowed: false,
            reason: 'balance',
        });
    });

    it('permite sair depois de quitar', () => {
        const group = makeGroupOfThree([
            makeExpense({
                id: 'e1',
                amount: 30,
                paidBy: 'owner-1',
                splitAmong: ['owner-1', 'ana', 'bia'],
            }),
            makeExpense({
                id: 's1',
                title: 'Acerto',
                settlement: true,
                amount: 10,
                paidBy: 'ana',
                splitAmong: ['owner-1'],
            }),
        ]);

        expect(canLeaveGroup(group, 'ana')).toEqual({ allowed: true });
    });

    it('tolerância de arredondamento: centavo residual não bloqueia', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'ana', name: 'Ana' }),
            ],
            expenses: [
                makeExpense({
                    id: 'e1',
                    amount: 0.01,
                    paidBy: 'owner-1',
                    splitAmong: ['owner-1', 'ana'],
                }),
            ],
        });

        // 1 centavo dividido em 2: o resto fica com o primeiro participante,
        // então Ana fica zerada.
        expect(canLeaveGroup(group, 'ana')).toEqual({ allowed: true });
    });
});
