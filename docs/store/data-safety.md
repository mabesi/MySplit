# Data Safety — respostas para o Play Console

Rascunho baseado no código do app (`app/`, `services/`, `firestore.rules`) e na
política publicada em `https://apps.mabesi.dev/mysplit/privacy_policy.html`.
Última revisão: 2026-12-01.

> "Compartilhado" no Data Safety significa transferido a **terceiros**. Dados
> visíveis para outros membros do grupo não contam como compartilhamento; são
> o funcionamento normal do produto.

## 1. Coleta e segurança

| Pergunta | Resposta |
|---|---|
| O app coleta ou compartilha algum tipo de dado obrigatório? | **Sim** |
| Todos os dados são criptografados em trânsito? | **Sim** (HTTPS/TLS, Firestore e Auth) |
| O app oferece exclusão de dados? | **Sim** — exclusão no app (despesas, acertos, grupo pelo dono, saída do grupo) e por e-mail (`mabesiapps@gmail.com`) |
| O app usa dados para publicidade ou marketing? | **Sim** (AdMob, anúncio recompensado opcional) |

## 2. Tipos de dados

| Categoria (Play) | Tipo | Coletado | Compartilhado | Obrigatório | Finalidade | Observações |
|---|---|---|---|---|---|---|
| Informações pessoais | Nome | Sim | Não | Sim | Funcionalidade do app | Nome/apelido digitado; sem e-mail, telefone ou nome real |
| Fotos e vídeos | Fotos | Sim | Não | Não | Funcionalidade do app | Ícone do grupo (miniatura base64 no Firestore, até ~200 KB); o dono escolhe |
| Atividade no app | Outro conteúdo gerado pelo usuário | Sim | Não | Sim | Funcionalidade do app | Nome do grupo, descrições/valores de despesas, acertos e divisão entre membros |
| Localização | Localização aproximada | Sim | Sim | Não | Publicidade | Inferida pelo AdMob a partir do IP; confirmar a redação atual do SDK |
| IDs de dispositivo ou outros | IDs de dispositivo ou outros | Sim | Sim | Sim | Funcionalidade do app + Publicidade | Firebase Installation ID (app) e ID de publicidade do AdMob (anúncios) |

**Não coletados:** e-mail, telefone, endereço, contatos, calendário, SMS,
mensagens, áudio, arquivos/documentos, histórico de navegação, saúde,
informações financeiras (não há meios de pagamento no app), dados de
localização precisa, dados de falhas/analytics (não há Crashlytics/Analytics).

### Detalhes por tipo (para o formulário)

- **Nome** — coletado; não compartilhado; obrigatório; finalidade
  "Funcionalidade do app"; não efêmero; criptografado em trânsito; exclusão
  possível (remover membro/excluir grupo ou solicitar por e-mail).
- **Fotos** — coletado; não compartilhado; opcional; finalidade
  "Funcionalidade do app"; pode ser excluído trocando a imagem ou excluindo o
  grupo.
- **Outro conteúdo gerado pelo usuário** — coletado; não compartilhado;
  obrigatório; finalidade "Funcionalidade do app"; exclusão pelo app/e-mail.
- **Localização aproximada** — coletado; compartilhado com o Google (AdMob);
  opcional (o anúncio é opcional); finalidade "Publicidade ou marketing".
- **IDs de dispositivo** — coletado; compartilhado com o Google (AdMob pode
  receber o ID de publicidade; Firebase usa o installation ID no backend);
  obrigatório; finalidades "Funcionalidade do app" e "Publicidade ou
  marketing"; exclusão por solicitação (o ID anônimo não é exibido ao usuário).

## 3. Práticas de segurança

| Pergunta | Resposta |
|---|---|
| Dados criptografados em trânsito | Sim |
| Usuário pode solicitar exclusão | Sim — `mabesiapps@gmail.com`; no app: excluir despesas, sair do grupo, o dono exclui o grupo |
| Exclusão de conta | Não há conta com login; a sessão é anônima. Exclusão dos dados por e-mail ou excluindo o grupo |
| Revisão de segurança independente | Não |
| Dados usados para publicidade | Sim (AdMob) |

## 4. Retenção

- Dados permanecem enquanto o grupo estiver em uso.
- `lastActivityAt` é renovado ao abrir o grupo (no máximo 1x a cada 28 dias);
  `expiresAt = lastActivityAt + 12 meses`.
- Grupos sem atividade por 12 meses **podem** ser excluídos (varredura mensal
  com `scripts/purge-expired-groups.ts`).
- A política publicada descreve "podem ser excluídos automaticamente"; a
  exclusão é manual/mensal. Ajustar o texto no fim do projeto, se necessário.

## 5. Onde isso aparece na loja

- **App content → Data safety**: usar a tabela acima.
- **App content → Ads**: "Contains ads" = **Sim** (recompensado, opcional).
- **App content → Privacy policy**: `https://apps.mabesi.dev/mysplit/privacy_policy.html`.
- **Store listing**: capturas sem dados reais de terceiros.

## Pendências antes de enviar

- [ ] Confirmar a redação atual do AdMob sobre localização aproximada e ID de
      publicidade.
- [ ] Decidir se "IDs de dispositivo" fica como obrigatório (Firebase) mesmo
      com anúncios desligados.
- [ ] Definir a URL/ e-mail de exclusão de dados na ficha (o e-mail já consta
      na política).
