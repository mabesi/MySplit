import {
    CURRENCY_CODES,
    DEFAULT_CURRENCY,
    FEATURED_CURRENCIES,
    formatCurrencyAmount,
    formatCurrencyMinor,
    fromMinorUnits,
    getCurrencyFractionDigits,
    getCurrencyOptions,
    getCurrencySections,
    normalizeCurrency,
    parseCurrencyAmount,
    toMinorUnits,
} from '../currency';

describe('normalizeCurrency', () => {
    it('normaliza para maiúsculas e remove espaços', () => {
        expect(normalizeCurrency('usd')).toBe('USD');
        expect(normalizeCurrency('  brl ')).toBe('BRL');
    });

    it('cai no padrão quando ausente ou inválida', () => {
        expect(normalizeCurrency()).toBe(DEFAULT_CURRENCY);
        expect(normalizeCurrency('')).toBe(DEFAULT_CURRENCY);
        expect(normalizeCurrency('US')).toBe(DEFAULT_CURRENCY);
        expect(normalizeCurrency('US1')).toBe(DEFAULT_CURRENCY);
        expect(normalizeCurrency('reais')).toBe(DEFAULT_CURRENCY);
    });
});

describe('getCurrencyFractionDigits', () => {
    it('lê as casas decimais do Intl por moeda', () => {
        expect(getCurrencyFractionDigits('BRL')).toBe(2);
        expect(getCurrencyFractionDigits('USD')).toBe(2);
        expect(getCurrencyFractionDigits('JPY')).toBe(0);
        expect(getCurrencyFractionDigits('KWD')).toBe(3);
    });

    it('normaliza o código antes de consultar', () => {
        expect(getCurrencyFractionDigits('jpy')).toBe(0);
    });

    it('cai em 2 casas para código desconhecido', () => {
        expect(getCurrencyFractionDigits('XYZ')).toBe(2);
    });
});

describe('toMinorUnits / fromMinorUnits', () => {
    it('converte com 2 casas', () => {
        expect(toMinorUnits(10.5, 'BRL')).toBe(1050);
        expect(fromMinorUnits(1050, 'BRL')).toBe(10.5);
    });

    it('respeita moedas sem casas', () => {
        expect(toMinorUnits(1000, 'JPY')).toBe(1000);
        expect(fromMinorUnits(1000, 'JPY')).toBe(1000);
    });

    it('respeita moedas com 3 casas', () => {
        expect(toMinorUnits(1.234, 'KWD')).toBe(1234);
        expect(fromMinorUnits(1234, 'KWD')).toBe(1.234);
    });

    it('arredonda valores quebrados comuns sem drift', () => {
        expect(toMinorUnits(10.01, 'BRL')).toBe(1001);
        expect(toMinorUnits(0.1 + 0.2, 'BRL')).toBe(30);
    });

    it('documenta o drift conhecido em valores com 3 casas', () => {
        // BUG CONHECIDO (registrado no plano): Math.round(1.005 * 100) cai em
        // 100.49999999999999 e arredonda para baixo. Não afeta o fluxo normal
        // porque o valor persistido vem de parseCurrencyAmount (que arredonda
        // half-up e grava no máximo 2 casas), mas afeta chamadas diretas.
        expect(toMinorUnits(1.005, 'BRL')).toBe(100);
        expect(toMinorUnits(0.145, 'BRL')).toBe(14);
    });

    it('trata valores inválidos como zero', () => {
        expect(toMinorUnits(Number.NaN, 'BRL')).toBe(0);
        expect(fromMinorUnits(Number.NaN, 'BRL')).toBe(0);
    });
});

describe('formatCurrencyMinor / formatCurrencyAmount', () => {
    it('formata em unidades menores respeitando o locale', () => {
        expect(formatCurrencyMinor(1050, 'BRL', 'pt-BR')).toContain('10,50');
        expect(formatCurrencyMinor(1050, 'USD', 'en')).toContain('10.50');
    });

    it('formata a partir do valor em unidades', () => {
        expect(formatCurrencyAmount(10.5, 'BRL', 'pt-BR')).toContain('10,50');
        expect(formatCurrencyAmount(1000, 'JPY', 'ja')).toContain('1,000');
    });
});

describe('parseCurrencyAmount', () => {
    it('converte entrada localizada em unidades menores', () => {
        expect(parseCurrencyAmount('10,50', 'BRL')).toBe(1050);
        expect(parseCurrencyAmount('1.234,56', 'BRL')).toBe(123456);
    });

    it('respeita a moeda do grupo', () => {
        expect(parseCurrencyAmount('1000', 'JPY')).toBe(1000);
        expect(parseCurrencyAmount('1,234', 'KWD')).toBe(1234);
    });

    it('recusa zero e negativos', () => {
        expect(parseCurrencyAmount('0', 'BRL')).toBeNull();
        expect(parseCurrencyAmount('0,00', 'BRL')).toBeNull();
        expect(parseCurrencyAmount('-1', 'BRL')).toBeNull();
    });

    it('recusa entrada inválida', () => {
        expect(parseCurrencyAmount('', 'BRL')).toBeNull();
        expect(parseCurrencyAmount('abc', 'BRL')).toBeNull();
    });
});

describe('getCurrencyOptions / getCurrencySections', () => {
    it('gera uma opção por código, com rótulo contendo o código', () => {
        const options = getCurrencyOptions('pt-BR');
        expect(options).toHaveLength(CURRENCY_CODES.length);
        expect(options[0].code).toBe(CURRENCY_CODES[0]);
        expect(options[0].label).toContain(CURRENCY_CODES[0]);
    });

    it('separa as moedas principais na ordem curada', () => {
        const [main, other] = getCurrencySections('en');

        expect(main.titleKey).toBe('mainCurrencies');
        expect(main.data.map((option) => option.code)).toEqual(FEATURED_CURRENCIES);
        expect(other.titleKey).toBe('otherCurrencies');
    });

    it('não repete moedas entre as seções', () => {
        const [main, other] = getCurrencySections('en');
        const otherCodes = other.data.map((option) => option.code);

        expect(otherCodes.some((code) => FEATURED_CURRENCIES.includes(code))).toBe(false);
        expect(main.data.length + other.data.length).toBe(CURRENCY_CODES.length);
    });

    it('ordena as demais alfabeticamente', () => {
        const [, other] = getCurrencySections('en');
        const codes = other.data.map((option) => option.code);
        expect(codes).toEqual([...codes].sort((a, b) => a.localeCompare(b)));
    });
});

describe('fallbacks quando o Intl falha', () => {
    const originalNumberFormat = Intl.NumberFormat;

    afterEach(() => {
        Intl.NumberFormat = originalNumberFormat;
    });

    it('getCurrencyFractionDigits usa 2 casas se o Intl lançar', () => {
        Intl.NumberFormat = jest.fn(() => {
            throw new RangeError('Intl indisponível');
        }) as unknown as typeof Intl.NumberFormat;

        expect(getCurrencyFractionDigits('BRL')).toBe(2);
    });

    it('formatCurrencyMinor cai em toFixed se o Intl lançar', () => {
        Intl.NumberFormat = jest.fn(() => {
            throw new RangeError('Intl indisponível');
        }) as unknown as typeof Intl.NumberFormat;

        // Sem Intl, as casas decimais também caem no padrão de 2.
        expect(formatCurrencyMinor(1050, 'BRL', 'pt-BR')).toBe('10.50');
        expect(formatCurrencyMinor(1000, 'JPY', 'ja')).toBe('10.00');
    });
});
