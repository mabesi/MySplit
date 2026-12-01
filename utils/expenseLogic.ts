import type { Expense, Group } from '../types';

/**
 * Regras de exclusão de despesa, compartilhadas pela UI e pelo contexto.
 *
 * O motivo de existirem: um acerto (settlement) é uma linha de despesa que
 * registra um pagamento. Apagar a despesa original depois do acerto não "desfaz"
 * a dívida — ele apenas some com ela, deixando o acerto sozinho e invertendo
 * quem deve a quem.
 */

const LEGACY_SETTLEMENT_TITLES = ['Settlement', 'Quitação', 'Quitación'];

export function isSettlement(expense: Pick<Expense, 'title' | 'settlement'>): boolean {
    if (typeof expense.settlement === 'boolean') return expense.settlement;
    return LEGACY_SETTLEMENT_TITLES.includes(expense.title);
}

/**
 * Ordem de criação do registro. `createdAt` é o que importa para "posterior":
 * um acerto feito hoje precisa bloquear a exclusão de algo lançado antes dele,
 * mesmo que a data do calendário escolhida seja a mesma.
 */
export function expenseCreatedAt(expense: Expense): number {
    if (typeof expense.createdAt === 'number') return expense.createdAt;
    if (typeof expense.date === 'number') return expense.date;
    return 0;
}

export type DeleteBlockReason =
    | 'not_allowed'
    | 'settlement_owner_only'
    | 'has_later_settlement';

export type DeleteDecision =
    | { allowed: true }
    | { allowed: false; reason: DeleteBlockReason };

/**
 * A despesa pode ser editada enquanto nenhum acerto posterior depender dela.
 * A edição é permitida ao criador da despesa e ao dono do grupo — a mesma
 * política da exclusão, trocando "excluir" por "editar".
 *
 * Um acerto também é uma despesa, mas representa um pagamento já registrado;
 * só o dono altera (mesma regra da exclusão).
 */
export type EditBlockReason = DeleteBlockReason;

export type EditDecision =
    | { allowed: true }
    | { allowed: false; reason: EditBlockReason };

function hasLaterSettlement(group: Pick<Group, 'expenses'>, expense: Expense): boolean {
    const createdAt = expenseCreatedAt(expense);
    return group.expenses.some(
        (candidate) =>
            isSettlement(candidate) &&
            candidate.id !== expense.id &&
            expenseCreatedAt(candidate) > createdAt
    );
}

export function canDeleteExpense(
    group: Pick<Group, 'ownerId' | 'expenses'>,
    expense: Expense,
    userId: string
): DeleteDecision {
    const isOwner = group.ownerId === userId;

    if (!isOwner && expense.createdBy !== userId) {
        return { allowed: false, reason: 'not_allowed' };
    }

    if (isSettlement(expense)) {
        // O acerto é o comprovante de um pagamento; só o dono mexe nele.
        return isOwner ? { allowed: true } : { allowed: false, reason: 'settlement_owner_only' };
    }

    if (hasLaterSettlement(group, expense)) {
        return { allowed: false, reason: 'has_later_settlement' };
    }

    return { allowed: true };
}

export function canEditExpense(
    group: Pick<Group, 'ownerId' | 'expenses'>,
    expense: Expense,
    userId: string
): EditDecision {
    const isOwner = group.ownerId === userId;

    if (!isOwner && expense.createdBy !== userId) {
        return { allowed: false, reason: 'not_allowed' };
    }

    if (isSettlement(expense)) {
        return isOwner ? { allowed: true } : { allowed: false, reason: 'settlement_owner_only' };
    }

    if (hasLaterSettlement(group, expense)) {
        return { allowed: false, reason: 'has_later_settlement' };
    }

    return { allowed: true };
}

