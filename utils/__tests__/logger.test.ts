/**
 * O logger é o único ponto do app que fala com o console. Em produção ele
 * silencia debug/info; esses testes cobrem os dois modos.
 */
describe('logger', () => {
    let logSpy: jest.SpyInstance;
    let warnSpy: jest.SpyInstance;
    let errorSpy: jest.SpyInstance;

    beforeEach(() => {
        jest.resetModules();
        logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
        warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        logSpy.mockRestore();
        warnSpy.mockRestore();
        errorSpy.mockRestore();
        (globalThis as { __DEV__?: boolean }).__DEV__ = true;
    });

    it('em desenvolvimento, debug e info escrevem no console', () => {
        (globalThis as { __DEV__?: boolean }).__DEV__ = true;
        const { logger } = require('../logger');

        logger.debug('depuração');
        logger.info('informação');

        expect(logSpy).toHaveBeenCalledWith('depuração');
        expect(logSpy).toHaveBeenCalledWith('informação');
    });

    it('em produção, debug e info são silenciosos', () => {
        (globalThis as { __DEV__?: boolean }).__DEV__ = false;
        const { logger } = require('../logger');

        logger.debug('depuração');
        logger.info('informação');

        expect(logSpy).not.toHaveBeenCalled();
    });

    it('warn e error sempre aparecem, em dev e em produção', () => {
        (globalThis as { __DEV__?: boolean }).__DEV__ = false;
        const { logger } = require('../logger');

        logger.warn('atenção');
        logger.error('falha');

        expect(warnSpy).toHaveBeenCalledWith('atenção');
        expect(errorSpy).toHaveBeenCalledWith('falha');
    });

    it('assume desenvolvimento quando __DEV__ não existe', () => {
        delete (globalThis as { __DEV__?: boolean }).__DEV__;
        const { logger } = require('../logger');

        logger.debug('sem flag');

        expect(logSpy).toHaveBeenCalledWith('sem flag');
    });
});
