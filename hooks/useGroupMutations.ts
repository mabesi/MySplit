import { Alert } from 'react-native';

import { Expense, Group, Member } from '../types';
import { NewOperation } from '../services/OperationQueue';
import { canDeleteExpense, canEditExpense } from '../utils/expenseLogic';
import { fromMinorUnits, normalizeCurrency, toMinorUnits } from '../utils/currency';
import { isValidDateInput, toDateInputValue } from '../utils/date';
import {
    applyMemberApproval,
    applyMemberRemoval,
    findNameConflict,
    prepareMemberApproval,
    withMemberIds,
} from '../utils/memberLogic';
import { makeOperationId } from '../utils/ids';
import { logger } from '../utils/logger';
import i18n from '../i18n/translations';

interface UseGroupMutationsOptions {
    currentGroup: Group | null;
    currentGroupRef: React.MutableRefObject<Group | null>;
    commitGroup: (group: Group) => void;
    pendingGroups: React.MutableRefObject<Set<string>>;
    saveGroupLocally: (group: Group) => Promise<void>;
    enqueueOperation: (operation: NewOperation) => Promise<void>;
    userId: string;
}

export interface ExpenseChanges {
    title: string;
    amount: number;
    paidBy: string;
    splitAmong: string[];
    date: number;
    dateString?: string;
}

/**
 * Mutações de conteúdo do grupo: despesas e membros.
 *
 * Todas seguem o mesmo padrão: aplicam a mudança no estado local (otimista),
 * persistem a cópia local e enfileiram a operação no outbox. A marcação em
 * `pendingGroups` acontece antes dos `await` no `enqueueOperation`, então um
 * snapshot não sobrescreve a mudança enquanto a fila ainda não foi gravada.
 */
export function useGroupMutations({
    currentGroup,
    currentGroupRef,
    commitGroup,
    pendingGroups,
    saveGroupLocally,
    enqueueOperation,
    userId,
}: UseGroupMutationsOptions) {
    // ========== ADD EXPENSE ==========
    const addExpense = async (
        title: string,
        amount: number,
        paidBy: string,
        splitAmong: string[],
        date: number = Date.now(),
        dateString?: string,
        options?: { settlement?: boolean }
    ) => {
        if (!currentGroup) return;

        const currency = normalizeCurrency(currentGroup.currency);
        const amountMinor = toMinorUnits(amount, currency);
        if (amountMinor <= 0) return;

        const newExpense: Expense = {
            id: `exp-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
            title,
            amount: fromMinorUnits(amountMinor, currency),
            paidBy,
            splitAmong,
            date,
            // New expenses always carry the explicit flag. Legacy rows that do
            // not have it keep being recognized by their translated title.
            settlement: options?.settlement === true,
            dateString: dateString && isValidDateInput(dateString)
                ? dateString
                : toDateInputValue(new Date(date)),
            createdAt: Date.now(),
            createdBy: userId || 'offline-user'
        };

        const base = currentGroupRef.current ?? currentGroup;
        const updatedGroup = {
            ...base,
            expenses: [...base.expenses, newExpense],
            updatedAt: Date.now()
        };

        pendingGroups.current.add(currentGroup.id);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        await enqueueOperation({
            id: makeOperationId('expense-add'),
            groupId: currentGroup.id,
            type: 'addExpense',
            payload: newExpense
        });

        logger.debug(`[AddExpense] Added expense "${title}" to group ${currentGroup.id}`);
    };

    // ========== ADD MEMBER ==========
    const addMember = async (name: string): Promise<{ success: boolean; status?: 'name_taken' | 'name_reserved' | 'error' }> => {
        if (!currentGroup) return { success: false, status: 'error' };

        const trimmedName = name.trim();
        if (!trimmedName) return { success: false, status: 'error' };

        const conflict = findNameConflict(currentGroup, trimmedName);
        if (conflict) {
            return {
                success: false,
                status: conflict.type === 'owner' ? 'name_reserved' : 'name_taken'
            };
        }

        const newMember: Member = {
            id: `user-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
            name: trimmedName,
            status: 'active',
            virtual: true
        };

        const base = currentGroupRef.current ?? currentGroup;
        const updatedGroup = withMemberIds({
            ...base,
            members: [...base.members, newMember],
            updatedAt: Date.now()
        });

        pendingGroups.current.add(currentGroup.id);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        await enqueueOperation({
            id: makeOperationId('member-add'),
            groupId: currentGroup.id,
            type: 'addMember',
            payload: newMember
        });

        logger.debug(`[AddMember] Added member "${trimmedName}" to group ${currentGroup.id}`);
        return { success: true };
    };

    // ========== REMOVE MEMBER ==========
    const removeMember = async (memberId: string) => {
        if (!currentGroup) return;
        if (currentGroup.ownerId === memberId) {
            Alert.alert(i18n.t('error'), i18n.t('cannotRemoveCreator'));
            return;
        }

        // Same transformation used by the server transaction: expenses paid by
        // the member are removed and their ID disappears from splitAmong.
        const base = currentGroupRef.current ?? currentGroup;
        const updatedGroup = applyMemberRemoval(base, memberId);
        if (updatedGroup === base) return;

        pendingGroups.current.add(currentGroup.id);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        await enqueueOperation({
            id: makeOperationId('member-remove'),
            groupId: currentGroup.id,
            type: 'removeMember',
            payload: { memberId }
        });
    };

    // ========== UPDATE EXPENSE ==========
    const updateExpense = async (
        expenseId: string,
        changes: ExpenseChanges
    ): Promise<{ success: boolean; status?: 'not_allowed' | 'settlement_owner_only' | 'has_later_settlement' | 'not_found' | 'invalid_amount' }> => {
        const base = currentGroupRef.current ?? currentGroup;
        if (!base) return { success: false, status: 'not_found' as const };

        const expense = base.expenses.find(item => item.id === expenseId);
        if (!expense) return { success: false, status: 'not_found' as const };

        // Editing after a settlement would silently change balances that were
        // already settled; settlements themselves are owner-only, like deletes.
        const decision = canEditExpense(base, expense, userId);
        if (!decision.allowed) {
            logger.warn(`[UpdateExpense] blocked: ${decision.reason}`);
            return { success: false, status: decision.reason };
        }

        const currency = normalizeCurrency(base.currency);
        const amountMinor = toMinorUnits(changes.amount, currency);
        if (amountMinor <= 0) return { success: false, status: 'invalid_amount' as const };

        const updatedExpense: Expense = {
            // id, createdBy, createdAt and the settlement marker stay as they
            // were: the creator and the ordering used by settlement checks must
            // not change on edit.
            ...expense,
            title: changes.title,
            amount: fromMinorUnits(amountMinor, currency),
            paidBy: changes.paidBy,
            splitAmong: changes.splitAmong,
            date: changes.date,
            dateString: changes.dateString && isValidDateInput(changes.dateString)
                ? changes.dateString
                : toDateInputValue(new Date(changes.date))
        };

        const updatedGroup = {
            ...base,
            expenses: base.expenses.map(item => (item.id === expenseId ? updatedExpense : item)),
            updatedAt: Date.now()
        };

        pendingGroups.current.add(base.id);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        await enqueueOperation({
            id: makeOperationId('expense-update'),
            groupId: base.id,
            type: 'updateExpense',
            payload: updatedExpense
        });

        logger.debug(`[UpdateExpense] Updated expense ${expenseId} in group ${base.id}`);
        return { success: true };
    };

    // ========== DELETE EXPENSE ==========
    const deleteExpense = async (expenseId: string) => {
        const base = currentGroupRef.current ?? currentGroup;
        if (!base) return { success: false, status: 'not_found' as const };

        const expense = base.expenses.find(item => item.id === expenseId);
        if (!expense) return { success: false, status: 'not_found' as const };

        // Deleting an expense after a settlement would leave the settlement
        // alone and invert who owes whom; deleting the settlement itself is an
        // owner-only operation.
        const decision = canDeleteExpense(base, expense, userId);
        if (!decision.allowed) {
            logger.warn(`[DeleteExpense] blocked: ${decision.reason}`);
            return { success: false, status: decision.reason };
        }

        const updatedGroup = {
            ...base,
            expenses: base.expenses.filter(e => e.id !== expenseId),
            updatedAt: Date.now()
        };

        pendingGroups.current.add(base.id);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        await enqueueOperation({
            id: makeOperationId('expense-delete'),
            groupId: base.id,
            type: 'deleteExpense',
            payload: { expenseId }
        });

        return { success: true };
    };

    // ========== APPROVE MEMBER ==========
    const approveMember = async (memberId: string): Promise<{ success: boolean; status?: 'name_taken' | 'name_reserved' | 'not_found' | 'error' }> => {
        if (!currentGroup) return { success: false, status: 'error' };

        const base = currentGroupRef.current ?? currentGroup;
        // Apply the same rule as the server: only a single virtual member with
        // the same name may be assumed. Real accounts and other requests block
        // the approval; the participant must choose another name.
        const plan = prepareMemberApproval(base, memberId);
        if (!plan.ok) {
            return { success: false, status: plan.reason };
        }

        const updatedGroup = applyMemberApproval(base, memberId, plan.mergeMemberId);

        pendingGroups.current.add(currentGroup.id);
        await saveGroupLocally(updatedGroup);
        commitGroup(updatedGroup);

        await enqueueOperation({
            id: `status-${currentGroup.id}-${memberId}`,
            groupId: currentGroup.id,
            type: 'updateMemberStatus',
            payload: { memberId, status: 'active' }
        });

        logger.debug(
            plan.mergeMemberId
                ? `[ApproveMember] Queued approval for member ${memberId}, assuming virtual member ${plan.mergeMemberId}`
                : `[ApproveMember] Queued approval for member ${memberId}`
        );

        return { success: true };
    };

    // ========== REJECT MEMBER ==========
    const rejectMember = async (memberId: string) => {
        if (!currentGroup) return;
        await removeMember(memberId);
    };

    return { addExpense, updateExpense, addMember, removeMember, deleteExpense, approveMember, rejectMember };
}
