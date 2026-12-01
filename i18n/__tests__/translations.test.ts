import i18n from '../translations';

const LOCALES = ['en', 'es', 'pt'];

type TranslationTree = { [key: string]: string | TranslationTree };

/**
 * Flattens the locale object into dotted keys so nested groups (if they ever
 * appear) are compared too.
 */
function flatten(tree: TranslationTree, prefix = ''): string[] {
    return Object.entries(tree).flatMap(([key, value]) => {
        const path = prefix ? `${prefix}.${key}` : key;
        return typeof value === 'string' ? [path] : flatten(value, path);
    });
}

describe('i18n parity', () => {
    const translations = i18n.translations as unknown as Record<string, TranslationTree>;

    it('ships exactly the supported locales', () => {
        expect(Object.keys(translations).sort()).toEqual([...LOCALES].sort());
    });

    it('has the same keys in every locale', () => {
        const reference = flatten(translations.en).sort();

        LOCALES.forEach(locale => {
            expect({ locale, keys: flatten(translations[locale]).sort() }).toEqual({
                locale,
                keys: reference
            });
        });
    });

    it('ships the privacy policy link strings in every locale', () => {
        expect(translations.pt).toMatchObject({
            privacyPolicy: 'Política de Privacidade',
            privacyPolicySubtitle: 'Como tratamos seus dados',
            linkError: 'Não foi possível abrir o link.'
        });
        expect(translations.es).toMatchObject({
            privacyPolicy: 'Política de privacidad',
            privacyPolicySubtitle: 'Cómo tratamos tus datos',
            linkError: 'No se pudo abrir el enlace.'
        });
        expect(translations.en).toMatchObject({
            privacyPolicy: 'Privacy Policy',
            privacyPolicySubtitle: 'How we handle your data',
            linkError: 'Could not open the link.'
        });
    });
});
