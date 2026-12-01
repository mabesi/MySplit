/**
 * Extração do alvo de convite a partir de uma URL recebida pelo app.
 *
 * A entrada é externa e não confiável: só aceitamos os dois formatos que nós
 * mesmos emitimos (App Link https no nosso host e o scheme customizado) e só
 * devolvemos valores que casem com o formato esperado. O parse é feito com
 * regex porque o `URL` do React Native não implementa `searchParams`.
 */

const TRUSTED_PREFIX = /^(mysplit:\/\/join\b|https:\/\/apps\.mabesi\.dev\/mysplit\/join(?:\.html)?\b)/i;

const TOKEN_PATTERN = /[?&](?:t|token)=([A-Za-z0-9_-]{22})(?:[&#]|$)/;
const GROUP_ID_PATTERN = /[?&]groupId=([A-Za-z0-9_-]{6,64})(?:[&#]|$)/;

const INVITE_URL_BASE = 'https://apps.mabesi.dev/mysplit/join.html';

export type JoinTarget =
    | { kind: 'invite'; token: string }
    | { kind: 'group'; groupId: string };

/** Link que abre o app com o convite preenchido (ou a página de fallback). */
export function buildInviteUrl(token: string): string {
    return `${INVITE_URL_BASE}?t=${encodeURIComponent(token)}`;
}

export function extractJoinTarget(rawUrl: string | null | undefined): JoinTarget | null {
    if (!rawUrl) return null;
    if (!TRUSTED_PREFIX.test(rawUrl)) return null;

    const token = TOKEN_PATTERN.exec(rawUrl);
    if (token) return { kind: 'invite', token: token[1] };

    const group = GROUP_ID_PATTERN.exec(rawUrl);
    if (group) return { kind: 'group', groupId: group[1] };

    return null;
}
