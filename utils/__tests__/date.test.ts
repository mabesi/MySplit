import {
    dateStringFromTimestamp,
    expenseDateString,
    formatDateString,
    isValidDateInput,
    parseDateInput,
    toDateInputValue,
} from '../date';

describe('toDateInputValue', () => {
    it('usa componentes locais, não UTC', () => {
        expect(toDateInputValue(new Date(2026, 0, 5))).toBe('2026-01-05');
        expect(toDateInputValue(new Date(2026, 11, 31))).toBe('2026-12-31');
    });

    it('preenche mês e dia com zero à esquerda', () => {
        expect(toDateInputValue(new Date(2026, 8, 9))).toBe('2026-09-09');
    });

    it('não usa toISOString (que pode virar o dia anterior)', () => {
        // 00:30 local em um fuso negativo (ex.: BRT) é o dia seguinte em UTC.
        // A função deve manter o dia local.
        const date = new Date(2026, 0, 5, 0, 30);
        expect(toDateInputValue(date)).toBe('2026-01-05');
    });
});

describe('isValidDateInput', () => {
    it('aceita datas válidas', () => {
        expect(isValidDateInput('2026-11-24')).toBe(true);
        expect(isValidDateInput(' 2026-01-01 ')).toBe(true);
        expect(isValidDateInput('2024-02-29')).toBe(true); // bissexto
    });

    it('rejeita dia inexistente no mês', () => {
        expect(isValidDateInput('2026-02-29')).toBe(false);
        expect(isValidDateInput('2026-04-31')).toBe(false);
        expect(isValidDateInput('2026-13-01')).toBe(false);
        expect(isValidDateInput('2026-00-10')).toBe(false);
    });

    it('rejeita formatos diferentes de YYYY-MM-DD', () => {
        expect(isValidDateInput('24/11/2026')).toBe(false);
        expect(isValidDateInput('2026-1-5')).toBe(false);
        expect(isValidDateInput('2026-11-24T00:00:00Z')).toBe(false);
        expect(isValidDateInput('')).toBe(false);
    });
});

describe('parseDateInput', () => {
    it('interpreta ao meio-dia local para estabilizar o dia', () => {
        const date = parseDateInput('2026-11-24');

        expect(date.getFullYear()).toBe(2026);
        expect(date.getMonth()).toBe(10);
        expect(date.getDate()).toBe(24);
        expect(date.getHours()).toBe(12);
    });

    it('cai em "agora" para entrada inválida', () => {
        const before = Date.now();
        const date = parseDateInput('invalido');

        expect(date).toBeInstanceOf(Date);
        expect(Number.isNaN(date.getTime())).toBe(false);
        expect(date.getTime()).toBeGreaterThanOrEqual(before - 1000);
    });

    it('cai em "agora" quando o formato é válido mas o dia não existe', () => {
        const date = parseDateInput('2026-02-30');
        expect(date.getDate()).not.toBe(30);
    });
});

describe('dateStringFromTimestamp', () => {
    it('usa a data UTC do timestamp (compatibilidade legada)', () => {
        const timestamp = Date.UTC(2026, 10, 24, 12, 0, 0);
        expect(dateStringFromTimestamp(timestamp)).toBe('2026-11-24');
    });

    it('cai na data de hoje para timestamp inválido', () => {
        expect(dateStringFromTimestamp(Number.NaN)).toBe(toDateInputValue());
    });
});

describe('expenseDateString', () => {
    it('prefere dateString persistido', () => {
        expect(expenseDateString({ dateString: '2026-01-02', date: 0 })).toBe('2026-01-02');
    });

    it('ignora dateString inválido e usa o timestamp', () => {
        const timestamp = Date.UTC(2026, 4, 10, 12);
        expect(expenseDateString({ dateString: '02/01/2026', date: timestamp })).toBe('2026-05-10');
    });

    it('usa createdAt quando não há date', () => {
        const timestamp = Date.UTC(2026, 6, 1, 12);
        expect(expenseDateString({ createdAt: timestamp })).toBe('2026-07-01');
    });

    it('cai em hoje quando não há nenhum campo', () => {
        expect(expenseDateString({})).toBe(toDateInputValue());
    });
});

describe('formatDateString', () => {
    it('formata no locale pedido', () => {
        expect(formatDateString('2026-11-24', 'pt-BR')).toMatch(/24\/11\/2026/);
        expect(formatDateString('2026-11-24', 'en-US')).toMatch(/11\/24\/2026/);
    });

    it('devolve a entrada quando inválida', () => {
        expect(formatDateString('24/11/2026', 'pt-BR')).toBe('24/11/2026');
    });

    it('não desloca o dia por fuso', () => {
        // Meio-dia local: qualquer fuso mantém o mesmo dia.
        expect(formatDateString('2026-01-01', 'pt-BR')).toMatch(/01\/01\/2026/);
    });
});
