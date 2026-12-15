import { buildInviteUrl } from '../deepLink';
import { buildInviteShareMessage, buildInviteShareSubject } from '../inviteShare';
import { setAppLocale } from '../../i18n/translations';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv'; // 22 chars url-safe
const GROUP = 'Férias';

describe('buildInviteShareMessage', () => {
    afterAll(async () => {
        await setAppLocale('pt');
    });

    it('inclui o link clicável com o token', () => {
        const message = buildInviteShareMessage(GROUP, TOKEN);

        expect(message).toContain(buildInviteUrl(TOKEN));
        expect(message).toContain(`https://apps.mabesi.dev/mysplit/join.html?t=${TOKEN}`);
    });

    it('não concatena o token cru como linha separada', () => {
        const message = buildInviteShareMessage(GROUP, TOKEN);
        const lines = message.split('\n').map((line) => line.trim());

        expect(lines).not.toContain(TOKEN);
    });

    it('usa o nome do grupo na mensagem, no idioma atual', async () => {
        await setAppLocale('en');

        expect(buildInviteShareMessage(GROUP, TOKEN)).toContain(GROUP);
        expect(buildInviteShareMessage(GROUP, TOKEN)).toContain('Join my group');
    });

    it('usa "Convite MySplit" como assunto em pt-BR', async () => {
        await setAppLocale('pt');

        expect(buildInviteShareSubject()).toBe('Convite MySplit');
    });
});
