# Release notes — Play Console

Fonte de verdade dos **nomes de versão** e das **notas** publicadas na faixa de
teste. O Play Console mostra o nome da versão (ex.: `MySplit 1.0.0`); o
`versionName` do AAB deve ser o mesmo número para o app não reportar outra
versão em Ajuda/Configurações.

## Como manter

- Uma seção por versão, **da mais nova para a mais antiga**.
- **Não editar** uma entrada já publicada; correções entram na próxima versão.
- Cada bloco em `<pt-BR>`, `<en-US>` e `<es-ES>`. Limite da Play Console:
  **500 caracteres por idioma**.
- O `versionCode` é gerenciado pelo EAS (`appVersionSource: remote`,
  `autoIncrement`); não é escrito à mão em `app.config.ts`.
- Depois de publicar, troque `status` para `publicado` e registre a data.

---

## MySplit 1.0.1 — próximo

| Campo | Valor |
|---|---|
| versionName | 1.0.1 |
| versionCode | 8 (EAS remoto 7 + autoIncrement) |
| Status | **publicado no teste fechado (2026-12-02)**; aguardando testadores |
| Build | 8: EAS `ed63f093` (descartado) · 9: EAS `43a2c327` |
| AAB 9 | https://expo.dev/artifacts/eas/N5TTFzAyK8cqNWSv2i37hktOMy9jrRCVvbjMVoeY6uk.aab |
| Correção | R8 desligado no release (`plugins/withMinifyDisabled.js`) — WorkManager/Room do AdMob quebrava na inicialização |
| Verificação | Instalado pela Play no `0082022511`: 1.0.1/9, assinatura `68:56:…:7A:1F`, link do domínio **verified**, app abre e o deep link preenche o token |

<pt-BR>
Novidades desta versão:
• Edite despesas até que exista um acerto posterior (criador ou dono).
• Convites agora são um link clicável, com validade e limite de usos; revogue quando quiser.
• Use o app offline: tudo sincroniza quando a conexão volta.
• Saldos mostram +R$ (a receber) e −R$ (a pagar).
• Despesas agrupadas por dia, com subtotal.
• Melhorias de acessibilidade, contraste e teclado.
Obrigado pelo feedback!
</pt-BR>

<en-US>
What's new:
• Edit expenses until a later settlement exists (creator or owner).
• Invites are now a clickable link with expiry and a usage limit; revoke anytime.
• Use the app offline — everything syncs when the connection returns.
• Balances show + (to receive) and − (to pay).
• Expenses grouped by day with a daily subtotal.
• Better accessibility, contrast and keyboard handling.
Thanks for the feedback!
</en-US>

<es-ES>
Novedades:
• Edita gastos hasta que exista una liquidación posterior (creador o administrador).
• Las invitaciones ahora son un enlace clicable, con validez y límite de usos; revócalas cuando quieras.
• Usa la app sin conexión: todo se sincroniza al volver la conexión.
• Los saldos muestran + (a recibir) y − (a pagar).
• Gastos agrupados por día con subtotal.
• Mejoras de accesibilidad, contraste y teclado.
¡Gracias por tus comentarios!
</es-ES>

---

## MySplit 1.0.0 — publicado (teste interno)

| Campo | Valor |
|---|---|
| versionName | 1.0.0 |
| versionCode | 4 (build de 2025-12-04) |
| Status | publicado no teste interno |
| Data | 2025-12 |
| Build | 1.0.0 / versionCode 4 (EAS, 2025-12-04) |

<pt-BR>
Lançamento da primeira versão para testes internos!
Funcionalidades principais: Criação de grupos, registro de despesas, cálculo de saldos e geração de relatórios PDF.
Agradecemos seu feedback para melhorias futuras.
</pt-BR>

<en-US>
First release for internal testing!
Main features: creating groups, tracking expenses, calculating balances and generating PDF reports.
We appreciate your feedback for future improvements.
</en-US>

<es-ES>
¡Primera versión para pruebas internas!
Funciones principales: crear grupos, registrar gastos, calcular saldos y generar informes PDF.
Agradecemos tus comentarios para futuras mejoras.
</es-ES>

> **Nota de histórico:** o texto de 1.0.0 (já publicado) cita "relatórios PDF".
> O app atual **não tem** geração de PDF; o recurso não deve ser prometido nas
> próximas notas nem na ficha da loja. As traduções en/es de 1.0.0 são de
> referência (a publicação original foi só em pt-BR).
