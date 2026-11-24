import { formatAmount, parseAmount, parseAmountToMinor } from '../number';

/**
 * Testes de caracterização de `utils/number.ts`.
 *
 * Objetivo: congelar o comportamento atual do parser monetário antes de
 * qualquer refatoração. Estes testes descrevem o que o código faz hoje — se um
 * deles quebrar, o comportamento mudou e isso precisa ser intencional.
 */
describe('parseAmount', () => {
    it('aceita inteiro simples', () => {
        expect(parseAmount('10')).toBe(10);
    });

    it('aceita ponto como separador decimal', () => {
        expect(parseAmount('10.50')).toBe(10.5);
    });

    it('aceita vírgula como separador decimal', () => {
        expect(parseAmount('10,50')).toBe(10.5);
    });

    it('trata o último separador como decimal quando há os dois', () => {
        expect(parseAmount('1.234,56')).toBe(1234.56);
        expect(parseAmount('1,234.56')).toBe(1234.56);
    });

    it('aceita milhar com três dígitos por grupo', () => {
        expect(parseAmount('1,234,567')).toBe(1234567);
        expect(parseAmount('1.234.567')).toBe(1234567);
    });

    it('rejeita agrupamento inválido', () => {
        expect(parseAmount('1,2,3')).toBeNull();
        expect(parseAmount('1.2.3')).toBeNull();
    });

    it('rejeita agrupamento de milhar inválido quando há os dois separadores', () => {
        expect(parseAmount('1.234.56,7')).toBeNull();
        expect(parseAmount('12,34.56')).toBeNull();
        expect(parseAmount('1.23,45')).toBeNull();
    });

    it('aceita agrupamento de milhar válido com os dois separadores', () => {
        expect(parseAmount('1.234.567,89')).toBe(1234567.89);
        expect(parseAmount('12.345,67')).toBe(12345.67);
        expect(parseAmount('1,234,567.89')).toBe(1234567.89);
        expect(parseAmount('12,345.67')).toBe(12345.67);
    });

    it('ignora espaços em volta e no meio', () => {
        expect(parseAmount(' 1 234,56 ')).toBe(1234.56);
    });

    it('rejeita entrada vazia', () => {
        expect(parseAmount('')).toBeNull();
        expect(parseAmount('   ')).toBeNull();
    });

    it('rejeita texto e símbolos', () => {
        expect(parseAmount('abc')).toBeNull();
        expect(parseAmount('R$ 10')).toBeNull();
        expect(parseAmount('-10')).toBeNull();
    });

    it('rejeita valor iniciado por separador decimal', () => {
        expect(parseAmount(',50')).toBeNull();
        expect(parseAmount('.50')).toBeNull();
    });
});

describe('parseAmountToMinor', () => {
    it('converte com 2 casas (BRL/USD)', () => {
        expect(parseAmountToMinor('10', 2)).toBe(1000);
        expect(parseAmountToMinor('10,5', 2)).toBe(1050);
        expect(parseAmountToMinor('10,55', 2)).toBe(1055);
    });

    it('não sofre drift de ponto flutuante', () => {
        // 1.005 * 100 === 100.49999999999999 em double
        expect(parseAmountToMinor('1,005', 2)).toBe(101);
        expect(parseAmountToMinor('0,145', 2)).toBe(15);
    });

    it('respeita moedas sem casas (JPY)', () => {
        expect(parseAmountToMinor('1000', 0)).toBe(1000);
        expect(parseAmountToMinor('1000,4', 0)).toBe(1000);
        expect(parseAmountToMinor('1000,5', 0)).toBe(1001);
    });

    it('respeita moedas com 3 casas (KWD)', () => {
        expect(parseAmountToMinor('1,234', 3)).toBe(1234);
        expect(parseAmountToMinor('1,2345', 3)).toBe(1235);
    });

    it('trunca casas excedentes com arredondamento half-up', () => {
        expect(parseAmountToMinor('1,239', 2)).toBe(124);
        expect(parseAmountToMinor('1,231', 2)).toBe(123);
    });

    it('trata parte inteira ausente como zero', () => {
        expect(parseAmountToMinor('0,05', 2)).toBe(5);
    });

    it('retorna null para entrada inválida', () => {
        expect(parseAmountToMinor('abc', 2)).toBeNull();
        expect(parseAmountToMinor('', 2)).toBeNull();
    });

    it('normaliza fractionDigits negativo ou fracionário', () => {
        // floor(-1) -> 0 casas: 10,9 arredonda para 11.
        expect(parseAmountToMinor('10,9', -1)).toBe(11);
        // floor(1.9) -> 1 casa: 10,9 -> 109 (unidade menor de 1 casa).
        expect(parseAmountToMinor('10,9', 1.9)).toBe(109);
    });
});

describe('formatAmount', () => {
    it('formata com duas casas no locale pedido', () => {
        expect(formatAmount(1234.5, 'en')).toBe('1,234.50');
        expect(formatAmount(1234.5, 'pt-BR')).toBe('1.234,50');
    });

    it('cai no fallback quando o locale é inválido', () => {
        // "not-a-locale" é uma tag BCP47 válida (idioma "not"), então o Intl
        // aceita. Uma tag realmente inválida dispara RangeError e usa o fallback.
        expect(formatAmount(10, '!!!')).toBe('10.00');
    });
});

describe('parseAmount — branches de agrupamento', () => {
    it('aceita parte inteira sem separador de milhar junto do decimal', () => {
        expect(parseAmount('1.234,56')).toBe(1234.56);
        expect(parseAmount('7,5')).toBe(7.5);
    });

    it('rejeita primeiro grupo com mais de 3 dígitos', () => {
        expect(parseAmount('1234.567,8')).toBeNull();
    });

    it('rejeita separador de milhar com grupo incompleto', () => {
        expect(parseAmount('1.2.3,4')).toBeNull();
    });

    it('rejeita caracteres inválidos na parte inteira', () => {
        expect(parseAmount('1.234x5,6')).toBeNull();
    });

    it('rejeita parte decimal com caracteres inválidos', () => {
        expect(parseAmount('1.234,5x')).toBeNull();
        expect(parseAmount('1,234.5x')).toBeNull();
    });
});
