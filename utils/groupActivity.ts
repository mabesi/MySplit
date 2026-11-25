import type { Group } from '../types';
import { calculateBalances } from './splitLogic';

/**
 * Retenção por inatividade.
 *
 * O grupo guarda `lastActivityAt` e `expiresAt`. Ao abrir o grupo, o app grava
 * os dois no máximo uma vez a cada 28 dias; o Firestore apaga o documento
 * quando `expiresAt` vence (TTL policy nativa).
 *
 * Por que 28 dias e não "mês calendário": comparar `YYYY-MM` com o relógio do
 * aparelho permite que um device com data adiantada grave um mês futuro e
 * congele as atualizações. Com uma janela fixa, o pior caso é uma escrita
 * extra por mês.
 */
export const ACTIVITY_TOUCH_INTERVAL_MS = 28 * 24 * 60 * 60 * 1000;

/** 12 meses, em milissegundos. */
export const GROUP_RETENTION_MS = 365 * 24 * 60 * 60 * 1000;

export function shouldTouchActivity(lastActivityAt: number | undefined, now: number): boolean {
    if (typeof lastActivityAt !== 'number' || !Number.isFinite(lastActivityAt)) return true;
    return now - lastActivityAt >= ACTIVITY_TOUCH_INTERVAL_MS;
}

export function activityFields(now: number): { lastActivityAt: number; expiresAt: number } {
    return { lastActivityAt: now, expiresAt: now + GROUP_RETENTION_MS };
}

/**
 * Decide se um membro pode sair do grupo.
 *
 * Sair não apaga histórico: o membro passa para `status: 'left'`, continua em
 * `members`/`memberIds` (para as despesas antigas seguirem contando) e sai de
 * `activeMemberIds` (para não entrar em despesas novas). Só é permitido com
 * saldo zero — dívida órfã de quem não está mais no app é o pior cenário.
 */
export type LeaveBlockReason = 'owner' | 'balance' | 'not_member';

export type LeaveDecision = { allowed: true } | { allowed: false; reason: LeaveBlockReason };

export function canLeaveGroup(
    group: Pick<Group, 'ownerId' | 'members' | 'expenses' | 'currency' | 'activeMemberIds'>,
    userId: string
): LeaveDecision {
    if (group.ownerId === userId) return { allowed: false, reason: 'owner' };

    const member = group.members.find((candidate) => candidate.id === userId);
    if (!member) return { allowed: false, reason: 'not_member' };
    if (member.status === 'left') return { allowed: false, reason: 'not_member' };

    const { balances } = calculateBalances(group as Group);
    const self = balances.find((entry) => entry.memberId === userId);

    // Comparação em unidades menores para não depender de float.
    if (self && Math.round(self.balance * 100) !== 0) {
        return { allowed: false, reason: 'balance' };
    }

    return { allowed: true };
}
