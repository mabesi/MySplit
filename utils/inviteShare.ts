import i18n from '../i18n/translations';
import { buildInviteUrl } from './deepLink';

/**
 * Mensagem enviada pelo botão "Compartilhar Grupo".
 *
 * O link é o que vira clicável no WhatsApp/Telegram; a página do convite ainda
 * oferece o código cru para canais que quebram links.
 */
export function buildInviteShareMessage(groupName: string, token: string): string {
    return `${i18n.t('shareGroupMessage', { groupName })}\n\n${buildInviteUrl(token)}`;
}
