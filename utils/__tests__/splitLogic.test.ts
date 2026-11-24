import { calculateBalances } from '../splitLogic';
import { makeExpense, makeGroup, makeGroupOfThree, makeMember } from './fixtures';

/** Sum of balances in minor units, to assert conservation without float noise. */
function sumBalances(result: ReturnType<typeof calculateBalances>): number {
    // `|| 0` normaliza -0, que o Object.is do Jest trata como diferente de 0.
    return Math.round(
        result.balances.reduce((total, item) => total + item.balance, 0) * 100
    ) || 0;
}

describe('calculateBalances', () => {
    it('grupo sem despesas: todos zerados e nenhuma transação', () => {
        const result = calculateBalances(makeGroupOfThree());

        expect(result.balances).toHaveLength(3);
        expect(result.balances.every((item) => item.balance === 0)).toBe(true);
        expect(result.transactions).toEqual([]);
    });

    it('divide uma despesa igualmente entre os participantes', () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 30, paidBy: 'owner-1', splitAmong: ['owner-1', 'ana', 'bia'] }),
        ]);

        const result = calculateBalances(group);
        const byId = Object.fromEntries(result.balances.map((item) => [item.memberId, item.balance]));

        expect(byId['owner-1']).toBe(20); // pagou 30, deve 10
        expect(byId.ana).toBe(-10);
        expect(byId.bia).toBe(-10);
        expect(sumBalances(result)).toBe(0);

        expect(result.transactions).toEqual([
            { from: 'Ana', to: 'Dono', amount: 10 },
            { from: 'Bia', to: 'Dono', amount: 10 },
        ]);
    });

    it('distribui o resto em unidades menores sem perder centavo', () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 10, paidBy: 'owner-1', splitAmong: ['owner-1', 'ana', 'bia'] }),
        ]);

        const result = calculateBalances(group);
        const byId = Object.fromEntries(result.balances.map((item) => [item.memberId, item.balance]));

        // 10,00 / 3 = 3,333... -> o resto (1 centavo) vai para o primeiro
        // participante da lista, então o pagador fica com 6,66.
        expect(byId['owner-1']).toBeCloseTo(6.66, 2);
        expect(byId.ana).toBeCloseTo(-3.33, 2);
        expect(byId.bia).toBeCloseTo(-3.33, 2);
        expect(sumBalances(result)).toBe(0);
    });

    it('ignora membros pendentes', () => {
        const group = makeGroup({
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'ana', name: 'Ana' }),
                makeMember({ id: 'pen', name: 'Pendente', status: 'pending' }),
            ],
            expenses: [
                makeExpense({ id: 'e1', amount: 20, paidBy: 'owner-1', splitAmong: ['owner-1', 'ana'] }),
            ],
        });

        const result = calculateBalances(group);

        expect(result.balances.map((item) => item.memberId)).toEqual(['owner-1', 'ana']);
        expect(result.balances.find((item) => item.memberId === 'owner-1')?.balance).toBe(10);
    });

    it('ignora despesa paga por membro removido', () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 30, paidBy: 'fantasma', splitAmong: ['owner-1', 'ana'] }),
        ]);

        const result = calculateBalances(group);

        expect(result.balances.every((item) => item.balance === 0)).toBe(true);
        expect(result.transactions).toEqual([]);
    });

    it('filtra participantes removidos do splitAmong', () => {
        const group = makeGroupOfThree([
            makeExpense({
                id: 'e1',
                amount: 20,
                paidBy: 'owner-1',
                splitAmong: ['owner-1', 'ana', 'fantasma'],
            }),
        ]);

        const result = calculateBalances(group);
        const byId = Object.fromEntries(result.balances.map((item) => [item.memberId, item.balance]));

        // 20 dividido entre os dois que ainda existem
        expect(byId['owner-1']).toBe(10);
        expect(byId.ana).toBe(-10);
        expect(byId.bia).toBe(0);
    });

    it('ignora despesa sem participantes válidos', () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 20, paidBy: 'owner-1', splitAmong: ['fantasma'] }),
        ]);

        const result = calculateBalances(group);
        expect(result.balances.every((item) => item.balance === 0)).toBe(true);
    });

    it('ignora despesa de valor zero ou negativo', () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 0, paidBy: 'owner-1', splitAmong: ['owner-1', 'ana'] }),
            makeExpense({ id: 'e2', amount: -5, paidBy: 'owner-1', splitAmong: ['owner-1', 'ana'] }),
        ]);

        const result = calculateBalances(group);
        expect(result.balances.every((item) => item.balance === 0)).toBe(true);
    });

    it('soma despesas e liquidações no mesmo saldo', () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 30, paidBy: 'owner-1', splitAmong: ['owner-1', 'ana', 'bia'] }),
            // Ana devolve 10 para o dono: uma despesa de "settlement" paga por ela
            makeExpense({
                id: 's1',
                amount: 10,
                paidBy: 'ana',
                splitAmong: ['owner-1'],
                settlement: true,
                title: 'Pagamento',
            }),
        ]);

        const result = calculateBalances(group);
        const byId = Object.fromEntries(result.balances.map((item) => [item.memberId, item.balance]));

        expect(byId.ana).toBe(0);
        expect(byId.bia).toBe(-10);
        expect(sumBalances(result)).toBe(0);
    });

    it('funciona com moeda sem casas decimais (JPY)', () => {
        const group = makeGroup({
            currency: 'JPY',
            members: [
                makeMember({ id: 'owner-1', name: 'Dono' }),
                makeMember({ id: 'ana', name: 'Ana' }),
            ],
            expenses: [
                makeExpense({ id: 'e1', amount: 1001, paidBy: 'owner-1', splitAmong: ['owner-1', 'ana'] }),
            ],
        });

        const result = calculateBalances(group);
        const byId = Object.fromEntries(result.balances.map((item) => [item.memberId, item.balance]));

        // 1001 / 2 = 500 + resto 1 centavo para o primeiro participante.
        expect(byId['owner-1']).toBe(500);
        expect(byId.ana).toBe(-500);
    });

    it('as transações quitam exatamente todos os saldos', () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 10.01, paidBy: 'owner-1', splitAmong: ['owner-1', 'ana', 'bia'] }),
            makeExpense({ id: 'e2', amount: 7.77, paidBy: 'ana', splitAmong: ['owner-1', 'ana'] }),
            makeExpense({ id: 'e3', amount: 3.33, paidBy: 'bia', splitAmong: ['owner-1', 'ana', 'bia'] }),
        ]);

        const result = calculateBalances(group);
        expect(sumBalances(result)).toBe(0);

        // Aplicando as transações, todos terminam zerados.
        const settled: Record<string, number> = Object.fromEntries(
            result.balances.map((item) => [item.memberName, Math.round(item.balance * 100)])
        );

        result.transactions.forEach((transaction) => {
            const amount = Math.round(transaction.amount * 100);
            settled[transaction.from] += amount;
            settled[transaction.to] -= amount;
        });

        Object.values(settled).forEach((balance) => expect(balance).toBeCloseTo(0, 5));
    });

    it('não muta o grupo recebido', () => {
        const group = makeGroupOfThree([
            makeExpense({ id: 'e1', amount: 30, paidBy: 'owner-1', splitAmong: ['owner-1', 'ana', 'bia'] }),
        ]);
        const snapshot = JSON.parse(JSON.stringify(group));

        calculateBalances(group);

        expect(group).toEqual(snapshot);
    });
});
