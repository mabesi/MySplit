/**
 * Retenção por inatividade: seleção dos grupos vencidos.
 *
 * Vive em `utils/` (e não dentro do script) para ser testável sem Firestore.
 * O script `scripts/purge-expired-groups.ts` é só a casca: consulta, imprime e,
 * com `--apply`, apaga o que esta função selecionar.
 *
 * `expiresAt` pode chegar de três formas:
 *  - Firestore Timestamp (tem `toMillis`) — o formato gravado desde a Etapa 3f;
 *  - número (epoch em ms) — documentos legados;
 *  - Date — usado nos testes.
 */

export interface RetentionCandidate {
    id: string;
    name?: string;
    expiresAt?: unknown;
    lastActivityAt?: number;
}

/** Converte `expiresAt` em epoch ms. Devolve null quando não é reconhecível. */
export function expiryMillis(value: unknown): number | null {
    if (value === null || value === undefined) return null;

    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }

    if (value instanceof Date) {
        const millis = value.getTime();
        return Number.isFinite(millis) ? millis : null;
    }

    if (typeof value === 'object') {
        const candidate = value as { toMillis?: () => number; seconds?: number };
        if (typeof candidate.toMillis === 'function') {
            const millis = candidate.toMillis();
            return Number.isFinite(millis) ? millis : null;
        }
        // Timestamp serializado em JSON (`{ seconds, nanoseconds }`).
        if (typeof candidate.seconds === 'number') {
            return candidate.seconds * 1000;
        }
    }

    return null;
}

/**
 * Filtra os já vencidos, do mais antigo para o mais novo, e aplica o teto.
 * Documentos sem `expiresAt` reconhecível nunca entram na seleção.
 */
export function selectExpiredGroups<T extends RetentionCandidate>(
    candidates: T[],
    nowMillis: number,
    limit: number
): T[] {
    const capped = Math.max(0, Math.floor(limit));

    return candidates
        .filter((candidate) => {
            const millis = expiryMillis(candidate.expiresAt);
            return millis !== null && millis <= nowMillis;
        })
        .sort(
            (a, b) =>
                (expiryMillis(a.expiresAt) ?? 0) - (expiryMillis(b.expiresAt) ?? 0)
        )
        .slice(0, capped);
}

/** Data legível para o relatório do script (ISO curto, UTC). */
export function formatExpiry(value: unknown): string {
    const millis = expiryMillis(value);
    if (millis === null) return 'desconhecido';
    return new Date(millis).toISOString().replace('.000Z', 'Z');
}
