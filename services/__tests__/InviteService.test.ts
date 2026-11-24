import {
    DEFAULT_INVITE_MAX_USES,
    DEFAULT_INVITE_TTL_HOURS,
    INVITE_MAX_USES_OPTIONS,
    INVITE_TTL_HOURS_OPTIONS,
    buildInvite,
    bytesToBase64Url,
    generateInviteToken,
    inviteUsesLeft,
    isInviteToken,
    isInviteUsable,
} from '../InviteService';
import type { Invite } from '../../types';

const mockFixedBytes = new Uint8Array([
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
]);

jest.mock('expo-crypto', () => ({
    getRandomBytes: jest.fn(() => mockFixedBytes),
}));

jest.mock('expo-modules-core', () => ({
    requireOptionalNativeModule: jest.fn(() => ({ getRandomBytes: jest.fn(() => mockFixedBytes) })),
}));

jest.mock('../../firebaseConfig', () => ({ db: {} }));

jest.mock('firebase/firestore', () => ({
    collection: jest.fn(),
    doc: jest.fn(),
    getDoc: jest.fn(),
    getDocs: jest.fn(),
    query: jest.fn(),
    runTransaction: jest.fn(),
    setDoc: jest.fn(),
    updateDoc: jest.fn(),
    where: jest.fn(),
}));

const HOUR = 60 * 60 * 1000;

function makeInvite(overrides: Partial<Invite> = {}): Invite {
    const base = buildInvite(
        { groupId: 'g1', groupName: 'Caldas', createdBy: 'u1' },
        'AAAAAAAAAAAAAAAAAAAAAA',
        1_000
    );
    return { ...base, ...overrides };
}

describe('bytesToBase64Url', () => {
    it('codifica sem padding no alfabeto url-safe', () => {
        expect(bytesToBase64Url(new Uint8Array([0, 1, 2, 3, 4]))).toBe('AAECAwQ');
    });

    it('16 bytes geram exatamente 22 caracteres', () => {
        const token = bytesToBase64Url(mockFixedBytes);
        expect(token).toHaveLength(22);
        expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
        expect(token).not.toContain('=');
    });
});

describe('generateInviteToken', () => {
    it('usa o CSPRNG e devolve token válido', () => {
        const token = generateInviteToken();
        expect(token).toHaveLength(22);
        expect(isInviteToken(token)).toBe(true);
    });
});

describe('isInviteToken', () => {
    it('aceita 22 caracteres url-safe', () => {
        expect(isInviteToken('AbCdEfGhIjKlMnOpQrStUv')).toBe(true);
        expect(isInviteToken('  AbCdEfGhIjKlMnOpQrStUv  ')).toBe(true);
    });

    it('rejeita id de grupo legado e formatos errados', () => {
        // ids antigos: 26 chars base36 (dois blocos de Math.random)
        expect(isInviteToken('3gt8zjsxj97lq411ujpnu1234')).toBe(false);
        expect(isInviteToken('curto')).toBe(false);
        expect(isInviteToken('AbCdEfGhIjKlMnOpQrStU!')).toBe(false);
        expect(isInviteToken('')).toBe(false);
    });
});

describe('buildInvite', () => {
    it('aplica os padrões: 48h e 1 uso', () => {
        const invite = makeInvite();
        expect(DEFAULT_INVITE_TTL_HOURS).toBe(48);
        expect(DEFAULT_INVITE_MAX_USES).toBe(1);
        expect(invite.expiresAt - invite.createdAt).toBe(48 * HOUR);
        expect(invite.maxUses).toBe(1);
        expect(invite.uses).toBe(0);
        expect(invite.revoked).toBe(false);
    });

    it('respeita validade e usos informados', () => {
        const invite = buildInvite(
            { groupId: 'g1', groupName: 'Caldas', createdBy: 'u1', ttlHours: 6, maxUses: 5 },
            'AAAAAAAAAAAAAAAAAAAAAA',
            0
        );
        expect(invite.expiresAt).toBe(6 * HOUR);
        expect(invite.maxUses).toBe(5);
    });

    it('expõe as opções aprovadas de validade e usos', () => {
        expect([...INVITE_TTL_HOURS_OPTIONS]).toEqual([48, 24, 12, 6]);
        expect([...INVITE_MAX_USES_OPTIONS]).toEqual([1, 2, 3, 4, 5]);
    });
});

describe('isInviteUsable', () => {
    const now = 1_000_000;

    it('aceita convite ativo dentro da validade', () => {
        const invite = makeInvite({ createdAt: now, expiresAt: now + HOUR });
        expect(isInviteUsable(invite, now)).toBe(true);
    });

    it('recusa convite expirado no instante exato do vencimento', () => {
        const invite = makeInvite({ createdAt: now, expiresAt: now });
        expect(isInviteUsable(invite, now)).toBe(false);
    });

    it('recusa convite revogado', () => {
        const invite = makeInvite({ expiresAt: now + HOUR, revoked: true });
        expect(isInviteUsable(invite, now)).toBe(false);
    });

    it('recusa convite esgotado', () => {
        const invite = makeInvite({ expiresAt: now + HOUR, maxUses: 2, uses: 2 });
        expect(isInviteUsable(invite, now)).toBe(false);
    });

    it('aceita enquanto houver uso restante', () => {
        const invite = makeInvite({ expiresAt: now + HOUR, maxUses: 3, uses: 2 });
        expect(isInviteUsable(invite, now)).toBe(true);
        expect(inviteUsesLeft(invite)).toBe(1);
    });

    it('recusa convite inexistente', () => {
        expect(isInviteUsable(null, now)).toBe(false);
        expect(isInviteUsable(undefined, now)).toBe(false);
    });
});
