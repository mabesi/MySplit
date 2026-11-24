import { getDeviceCurrency } from '../deviceCurrency';
import { DEFAULT_CURRENCY } from '../currency';

const mockGetLocales = jest.fn();

jest.mock('expo-localization', () => ({
    getLocales: () => mockGetLocales(),
}));

describe('getDeviceCurrency', () => {
    beforeEach(() => {
        mockGetLocales.mockReset();
    });

    it('usa o código de moeda do primeiro locale', () => {
        mockGetLocales.mockReturnValue([{ currencyCode: 'USD' }]);
        expect(getDeviceCurrency()).toBe('USD');
    });

    it('normaliza para maiúsculas', () => {
        mockGetLocales.mockReturnValue([{ currencyCode: 'eur' }]);
        expect(getDeviceCurrency()).toBe('EUR');
    });

    it('ignora código inválido e cai no padrão', () => {
        mockGetLocales.mockReturnValue([{ currencyCode: 'REAL' }]);
        expect(getDeviceCurrency()).toBe(DEFAULT_CURRENCY);

        mockGetLocales.mockReturnValue([{ currencyCode: '' }]);
        expect(getDeviceCurrency()).toBe(DEFAULT_CURRENCY);
    });

    it('cai no padrão quando o locale não informa moeda', () => {
        mockGetLocales.mockReturnValue([{}]);
        expect(getDeviceCurrency()).toBe(DEFAULT_CURRENCY);

        mockGetLocales.mockReturnValue([]);
        expect(getDeviceCurrency()).toBe(DEFAULT_CURRENCY);
    });

    it('não quebra quando expo-localization lança', () => {
        mockGetLocales.mockImplementation(() => {
            throw new Error('native unavailable');
        });
        expect(getDeviceCurrency()).toBe(DEFAULT_CURRENCY);
    });
});
