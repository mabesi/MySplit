import { expiryMillis, formatExpiry, selectExpiredGroups } from '../retention';

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0); // 2026-12-01T12:00:00Z
const YEAR = 365 * 24 * 60 * 60 * 1000;

function fakeTimestamp(millis: number) {
    return { toMillis: () => millis };
}

describe('expiryMillis', () => {
    it('lê Timestamp do Firestore, número, Date e Timestamp serializado', () => {
        expect(expiryMillis(fakeTimestamp(NOW))).toBe(NOW);
        expect(expiryMillis(NOW)).toBe(NOW);
        expect(expiryMillis(new Date(NOW))).toBe(NOW);
        expect(expiryMillis({ seconds: NOW / 1000, nanoseconds: 0 })).toBe(NOW);
    });

    it('devolve null para valores ausentes ou inválidos', () => {
        expect(expiryMillis(undefined)).toBeNull();
        expect(expiryMillis(null)).toBeNull();
        expect(expiryMillis(Number.NaN)).toBeNull();
        expect(expiryMillis(new Date('não é data'))).toBeNull();
        expect(expiryMillis({ toMillis: () => Number.NaN })).toBeNull();
        expect(expiryMillis('2026-12-01')).toBeNull();
        expect(expiryMillis({})).toBeNull();
        expect(expiryMillis(Infinity)).toBeNull();
    });
});

describe('selectExpiredGroups', () => {
    const old = { id: 'old', name: 'Velho', expiresAt: fakeTimestamp(NOW - YEAR) };
    const recent = { id: 'recent', name: 'Recente', expiresAt: fakeTimestamp(NOW - 1000) };
    const future = { id: 'future', name: 'Futuro', expiresAt: fakeTimestamp(NOW + YEAR) };
    const legacy = { id: 'legacy', name: 'Legado', expiresAt: NOW - 10 };
    const unknown = { id: 'unknown', name: 'Sem prazo', expiresAt: 'amanhã' };

    it('mantém só os vencidos, ignorando futuro e valor ilegível', () => {
        const selected = selectExpiredGroups([recent, future, legacy, unknown, old], NOW, 10);

        expect(selected.map((group) => group.id)).toEqual(['old', 'recent', 'legacy']);
    });

    it('ordena do mais antigo para o mais novo', () => {
        const selected = selectExpiredGroups(
            [
                { id: 'b', expiresAt: NOW - 1 },
                { id: 'a', expiresAt: NOW - YEAR },
                { id: 'c', expiresAt: NOW - 500 },
            ],
            NOW,
            10
        );

        expect(selected.map((group) => group.id)).toEqual(['a', 'c', 'b']);
    });

    it('aplica o teto e trata limite inválido como zero', () => {
        const candidates = [old, recent, legacy];

        expect(selectExpiredGroups(candidates, NOW, 2)).toHaveLength(2);
        expect(selectExpiredGroups(candidates, NOW, 0)).toEqual([]);
        expect(selectExpiredGroups(candidates, NOW, -5)).toEqual([]);
    });

    it('não altera a lista original', () => {
        const candidates = [recent, old];
        const snapshot = [...candidates];

        selectExpiredGroups(candidates, NOW, 10);

        expect(candidates).toEqual(snapshot);
    });
});

describe('formatExpiry', () => {
    it('formata em ISO sem milissegundos', () => {
        expect(formatExpiry(fakeTimestamp(NOW))).toBe('2026-12-01T12:00:00Z');
    });

    it('marca valor desconhecido', () => {
        expect(formatExpiry(undefined)).toBe('desconhecido');
        expect(formatExpiry({})).toBe('desconhecido');
    });
});
