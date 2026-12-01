import { canDeleteExpense, canEditExpense, expenseCreatedAt, isSettlement } from '../expenseLogic';
import { makeExpense, makeGroupOfThree } from './fixtures';

const OWNER = 'owner-1';
const ANA = 'ana';

describe('isSettlement', () => {
    it('usa a flag explícita quando existe', () => {
        expect(isSettlement({ title: 'Qualquer coisa', settlement: true })).toBe(true);
        expect(isSettlement({ title: 'Settlement', settlement: false })).toBe(false);
    });

    it('cai nos títulos legados quando a flag não existe', () => {
        expect(isSettlement({ title: 'Settlement' })).toBe(true);
        expect(isSettlement({ title: 'Quitação' })).toBe(true);
        expect(isSettlement({ title: 'Quitación' })).toBe(true);
        expect(isSettlement({ title: 'Mercado' })).toBe(false);
    });
});

describe('expenseCreatedAt', () => {
    it('prefere createdAt, depois date, depois zero', () => {
        expect(expenseCreatedAt(makeExpense({ id: 'e', createdAt: 500, date: 100 }))).toBe(500);
        expect(expenseCreatedAt({ ...makeExpense({ id: 'e', date: 100 }), createdAt: undefined as unknown as number })).toBe(100);
        expect(
            expenseCreatedAt({ ...makeExpense({ id: 'e' }), createdAt: undefined as unknown as number, date: undefined as unknown as number })
        ).toBe(0);
    });
});

describe('canDeleteExpense', () => {
    const baseExpense = makeExpense({
        id: 'expense-1',
        amount: 10,
        paidBy: OWNER,
        splitAmong: [OWNER, ANA],
        createdBy: OWNER,
        createdAt: 1_000,
    });

    const laterSettlement = makeExpense({
        id: 'settlement-1',
        title: 'Acerto',
        settlement: true,
        amount: 5,
        paidBy: ANA,
        splitAmong: [OWNER],
        createdBy: ANA,
        createdAt: 2_000,
    });

    it('dono pode excluir despesa comum sem acerto posterior', () => {
        const group = makeGroupOfThree([baseExpense]);
        expect(canDeleteExpense(group, baseExpense, OWNER)).toEqual({ allowed: true });
    });

    it('bloqueia despesa comum quando existe acerto posterior', () => {
        const group = makeGroupOfThree([baseExpense, laterSettlement]);
        expect(canDeleteExpense(group, baseExpense, OWNER)).toEqual({
            allowed: false,
            reason: 'has_later_settlement',
        });
    });

    it('libera a despesa de novo quando o acerto posterior foi excluído', () => {
        const groupAfterSettlementRemoved = makeGroupOfThree([baseExpense]);
        expect(canDeleteExpense(groupAfterSettlementRemoved, baseExpense, OWNER)).toEqual({ allowed: true });
    });

    it('acerto anterior não bloqueia', () => {
        const earlySettlement = { ...laterSettlement, createdAt: 500 };
        const group = makeGroupOfThree([earlySettlement, baseExpense]);
        expect(canDeleteExpense(group, baseExpense, OWNER)).toEqual({ allowed: true });
    });

    it('acerto do próprio grupo não bloqueia a exclusão do acerto por ele mesmo', () => {
        const group = makeGroupOfThree([baseExpense, laterSettlement]);
        expect(canDeleteExpense(group, laterSettlement, OWNER)).toEqual({ allowed: true });
    });

    it('somente o dono pode excluir um acerto', () => {
        const settlementOwnedByAna = { ...laterSettlement, createdBy: ANA };
        const group = makeGroupOfThree([baseExpense, settlementOwnedByAna]);
        expect(canDeleteExpense(group, settlementOwnedByAna, ANA)).toEqual({
            allowed: false,
            reason: 'settlement_owner_only',
        });
    });

    it('membro pode excluir a própria despesa quando não há acerto posterior', () => {
        const anaExpense = { ...baseExpense, id: 'expense-ana', createdBy: ANA };
        const group = makeGroupOfThree([anaExpense]);
        expect(canDeleteExpense(group, anaExpense, ANA)).toEqual({ allowed: true });
    });

    it('membro não pode excluir despesa de outra pessoa', () => {
        const group = makeGroupOfThree([baseExpense]);
        expect(canDeleteExpense(group, baseExpense, ANA)).toEqual({
            allowed: false,
            reason: 'not_allowed',
        });
    });
});

describe('canEditExpense', () => {
    const baseExpense = makeExpense({
        id: 'expense-1',
        amount: 10,
        paidBy: OWNER,
        splitAmong: [OWNER, ANA],
        createdBy: OWNER,
        createdAt: 1_000,
    });

    const laterSettlement = makeExpense({
        id: 'settlement-1',
        title: 'Acerto',
        settlement: true,
        amount: 5,
        paidBy: ANA,
        splitAmong: [OWNER],
        createdBy: ANA,
        createdAt: 2_000,
    });

    it('dono pode editar despesa comum sem acerto posterior', () => {
        const group = makeGroupOfThree([baseExpense]);
        expect(canEditExpense(group, baseExpense, OWNER)).toEqual({ allowed: true });
    });

    it('criador pode editar a própria despesa', () => {
        const anaExpense = { ...baseExpense, id: 'expense-ana', createdBy: ANA };
        const group = makeGroupOfThree([anaExpense]);
        expect(canEditExpense(group, anaExpense, ANA)).toEqual({ allowed: true });
    });

    it('membro não pode editar despesa de outra pessoa', () => {
        const group = makeGroupOfThree([baseExpense]);
        expect(canEditExpense(group, baseExpense, ANA)).toEqual({
            allowed: false,
            reason: 'not_allowed',
        });
    });

    it('bloqueia a edição quando existe acerto posterior', () => {
        const group = makeGroupOfThree([baseExpense, laterSettlement]);
        expect(canEditExpense(group, baseExpense, OWNER)).toEqual({
            allowed: false,
            reason: 'has_later_settlement',
        });
    });

    it('acerto anterior não bloqueia a edição', () => {
        const earlySettlement = { ...laterSettlement, createdAt: 500 };
        const group = makeGroupOfThree([earlySettlement, baseExpense]);
        expect(canEditExpense(group, baseExpense, OWNER)).toEqual({ allowed: true });
    });

    it('ninguém edita um acerto, nem o dono', () => {
        const settlementOwnedByAna = { ...laterSettlement, createdBy: ANA };
        const group = makeGroupOfThree([baseExpense, settlementOwnedByAna]);
        expect(canEditExpense(group, settlementOwnedByAna, ANA)).toEqual({
            allowed: false,
            reason: 'settlement_immutable',
        });
        expect(canEditExpense(group, settlementOwnedByAna, OWNER)).toEqual({
            allowed: false,
            reason: 'settlement_immutable',
        });
    });
});
