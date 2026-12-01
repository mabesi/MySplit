import { buildInviteUrl, extractJoinTarget } from '../deepLink';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv'; // 22 chars url-safe

describe('extractJoinTarget', () => {
    it('reconhece o App Link https com token', () => {
        expect(extractJoinTarget(`https://apps.mabesi.dev/mysplit/join.html?t=${TOKEN}`)).toEqual({
            kind: 'invite',
            token: TOKEN,
        });
    });

    it('reconhece o App Link sem o .html', () => {
        expect(extractJoinTarget(`https://apps.mabesi.dev/mysplit/join?t=${TOKEN}`)).toEqual({
            kind: 'invite',
            token: TOKEN,
        });
    });

    it('reconhece o scheme customizado com token', () => {
        expect(extractJoinTarget(`mysplit://join?t=${TOKEN}`)).toEqual({
            kind: 'invite',
            token: TOKEN,
        });
    });

    it('aceita o parâmetro token como alias de t', () => {
        expect(extractJoinTarget(`mysplit://join?token=${TOKEN}`)).toEqual({
            kind: 'invite',
            token: TOKEN,
        });
    });

    it('reconhece o formato legado por groupId', () => {
        expect(extractJoinTarget('mysplit://join?groupId=abc123def456')).toEqual({
            kind: 'group',
            groupId: 'abc123def456',
        });
    });

    it('ignora hosts e schemes que não são nossos', () => {
        expect(extractJoinTarget(`https://evil.example.com/mysplit/join?t=${TOKEN}`)).toBeNull();
        expect(extractJoinTarget(`https://apps.mabesi.dev.evil.com/mysplit/join?t=${TOKEN}`)).toBeNull();
        expect(extractJoinTarget(`https://apps.mabesi.dev/outro/join?t=${TOKEN}`)).toBeNull();
        expect(extractJoinTarget(`myapp://join?t=${TOKEN}`)).toBeNull();
    });

    it('rejeita token com formato inválido', () => {
        expect(extractJoinTarget('mysplit://join?t=curto')).toBeNull();
        expect(extractJoinTarget('mysplit://join?t=AbCdEfGhIjKlMnOpQrStU!')).toBeNull();
        expect(extractJoinTarget('mysplit://join?t=AbCdEfGhIjKlMnOpQrStUvExtra')).toBeNull();
    });

    it('rejeita groupId muito curto ou muito longo', () => {
        expect(extractJoinTarget('mysplit://join?groupId=abc')).toBeNull();
        expect(extractJoinTarget(`mysplit://join?groupId=${'a'.repeat(65)}`)).toBeNull();
    });

    it('exige o parâmetro completo (não aceita sufixo colado)', () => {
        expect(extractJoinTarget(`mysplit://join?t=${TOKEN}extra`)).toBeNull();
    });

    it('lida com entradas vazias', () => {
        expect(extractJoinTarget('')).toBeNull();
        expect(extractJoinTarget(null)).toBeNull();
        expect(extractJoinTarget(undefined)).toBeNull();
    });

    it('não confunde URL com o parâmetro em outro lugar', () => {
        expect(extractJoinTarget(`mysplit://join?grupo=1&t=${TOKEN}`)).toEqual({
            kind: 'invite',
            token: TOKEN,
        });
    });
});

describe('buildInviteUrl', () => {
    it('monta o link publicado e o parser o reconhece de volta', () => {
        const url = buildInviteUrl(TOKEN);

        expect(url).toBe(`https://apps.mabesi.dev/mysplit/join.html?t=${TOKEN}`);
        expect(extractJoinTarget(url)).toEqual({ kind: 'invite', token: TOKEN });
    });

    it('codifica o token em vez de concatenar cru', () => {
        expect(buildInviteUrl('a b&c')).toContain('t=a%20b%26c');
    });
});
