# Lições Aprendidas — MySplit

## Guia transferível para agentes de código

> Este documento não é um changelog nem uma documentação de arquitetura. É um
> catálogo de **erros, acertos e sinais de alerta** observados no MySplit,
> reescrito para ser usado por um agente em **outro projeto, de outra função**.
>
> A regra de ouro: copie o **princípio** e o **procedimento de verificação**;
> nunca copie a **decisão específica** sem revalidar as premissas.

---

## Metadados

| Campo | Valor |
|---|---|
| Projeto de origem | MySplit (`mysplit`) — app mobile de divisão de despesas |
| Stack | React Native + Expo Router + Firebase/Firestore + TypeScript |
| Repositório | `/home/plinio/Projetos/ReactNative/mysplit` |
| Baseline analisado | `a2cc719` — *chore(config): sync updated date fallback* (2026-12-02) |
| Histórico analisado | 106 commits, `docs/plans/`, `docs/store/`, README, código atual, testes, CI e `.maestro/` |
| Documento | `docs/lessons/mysplit_lessons_learned.md` (renomeado de `docs/lessons/mysplit.md`) |
| Data da refatoração | 2026-12-05 |
| Última atualização | 2026-12-15 (triagem e correções do feedback dos testadores) |
| Código de produção alterado | Sim em 2026-12-15; no refactor de 2026-12-05, apenas o documento |
| Verificações desta rodada | `npm run typecheck` → 0; `npm run lint` → 0; `npm test -- --silent` → **254 testes / 23 suítes, todos verdes**; validação visual em device físico (moto g82 5G) |
| Não verificado nesta rodada | `npm run test:rules` (exige emulador Firestore); suíte Maestro completa; assunto do convite no app real (coberto por teste unitário); alerta de aprovado pelo botão (auto-atualização observada no device) |
| Natureza das afirmações | Fato verificado, inferência e dívida conhecida são identificados ao longo do texto |

**Legenda de tags**

| Tag | Uso |
|---|---|
| **BASE** | Prática reutilizável sem grandes adaptações. |
| **ADAPT** | Prática reutilizável, mas depende de plataforma, escala ou backend. |
| **SPEC** | Decisão específica do MySplit; reavalie antes de copiar. |
| **ANTI** | Anti-padrão observado; use como alarme. |
| **DEBT** | Dívida ou risco ainda aberto no MySplit. |

---

## Como usar este documento

| Se você é… | Leia primeiro… | Depois… |
|---|---|---|
| Agente começando um projeto novo | §1, §4.1, §7.1 | §2 (padrões), §5 (verificação) |
| Agente entrando em projeto existente | §3 (catálogo de falhas), §4, §5 | §2 (o que preservar) |
| Agente refatorando código legado | §2.2, §3 (B2/B3/B4), §7.2 | §4.3 (como provar que não quebrou) |
| Agente preparando release | §5, §7.3, Anexo A | §3 (falhas de artefato e ambiente) |
| Humano revisando o trabalho de um agente | §4.4, §7.4, §8 | §3 (sinais de alerta) |

**Contrato de leitura para o agente**

1. Leia o catálogo de falhas **antes** de propor uma solução; ele existe para
   impedir que você repita um erro já pago.
2. Use as perguntas de decisão (§6) antes de escolher arquitetura, identidade,
   sincronização, schema ou estratégia de release.
3. Use a matriz de verificação (§5) antes de escrever “pronto”.
4. Ao relatar, separe **fato verificado** de **inferência** (§4.4).
5. O Anexo A é evidência do MySplit; não o trate como recomendação universal.

---

## As 12 regras que mais reduzem retrabalho

1. **“Verde no código” não é “funciona no produto”.** Tipo, lint e teste
   unitário não provam que o binário instala, abre e executa o fluxo real.
2. **Verifique o ambiente, não só o repositório.** Regras publicadas, dev client,
   versão do binário, Java, emulador, credenciais e variáveis podem divergir do
   que o código diz.
3. **Antes de refatorar, meça e crie rede de segurança.** Baseline + testes de
   caracterização + um commit por passo valem mais que uma refatoração “limpa”
   sem rollback.
4. **Modele estados, não booleanos.** `offline`, `cache miss`, `não encontrado`,
   `permission denied`, `vazio` e `carregando` são coisas diferentes.
5. **Persista semântica, não apresentação.** Não use texto traduzido, cor ou
   posição de tela como chave de domínio.
6. **Dinheiro em unidade menor; data de calendário como `YYYY-MM-DD`.** Float,
   `toISOString()` e parsing implícito de locale são geradores de bug.
7. **Idempotência, ordem, retry e descarte são um pacote.** Uma fila sem
   dead-letter, ou um retry sem ID determinístico, apenas troca um bug por outro.
8. **Regras de segurança são código.** Teste no emulador, meça o orçamento de
   expressões, versione o deploy e trate o ambiente publicado como estado real.
9. **Uma fonte de verdade para regras de domínio.** Derive estado; não duplique
   cálculo entre cliente, servidor e UI.
10. **Módulos nativos e build fazem parte do contrato.** Import estático de
    módulo opcional, R8, permissões, assinatura e deep link quebram no artefato,
    não no TypeScript.
11. **Comunicação é parte da engenharia.** Declare decisão, trade-off, risco e
    bloqueio; não deixe o humano descobrir depois que uma premissa foi assumida.
12. **Deixe rastro.** Um teste que reproduz, um comando que verifica e um
    documento que explica o porquê valem mais que uma explicação no chat.

---

## 1. O que torna uma lição transferível

Uma lição só é transferível quando separa quatro coisas:

| Camada | Pergunta | Exemplo |
|---|---|---|
| **Princípio** | O que vale em qualquer projeto? | “Não trate cache miss como exclusão definitiva.” |
| **Condição** | Quando isso se aplica? | Quando há cache local + leitura remota + estado offline. |
| **Implementação** | Como foi feito aqui? | `getGroup` lança erro quando `fromCache`; listener só remove em exclusão confirmada. |
| **Evidência** | Como sabemos que funcionou? | Commit, teste, medição ou verificação em device. |

O erro mais comum ao reaproveitar lições é copiar a **implementação** sem a
**condição**. Neste documento, toda prática tem uma seção “quando reusar” e
“limite”; toda falha tem “como detectar cedo” e “regra transferível”.

**Inferência declarada:** os padrões abaixo foram inferidos do código e do
histórico, não de entrevistas com a equipe. Onde não houve verificação, isso é
dito explicitamente.

---

## 2. O que funcionou

### 2.1 Visão geral dos padrões

| ID | Padrão | Por que funcionou | Quando reusar | Limite / cuidado |
|---|---|---|---|---|
| P-01 | Baseline medido antes de mexer | Impediu “refatorar no escuro” e revelou bugs reais | Qualquer projeto legado | Baseline sem teste de comportamento é só uma foto |
| P-02 | Outbox durável + aplicação otimista + FIFO por agregado | UI responde offline e a ordem `createGroup → addExpense` é preservada | Apps offline-first com mutações encadeadas | Precisa de idempotência, backoff e política de descarte |
| P-03 | Idempotência nas duas pontas | Retry de rede não duplica despesa/membro | Qualquer escrita sujeita a retry | ID determinístico + transação no servidor |
| P-04 | Local-first com convergência não destrutiva | Snapshot do servidor não apaga mutação pendente | Sincronização com cache local | Requer distinção clara entre cópia local, cache e servidor |
| P-05 | Estado derivado em vez de duplicado | Elimina `useEffect` de sincronização e inconsistência | Saldos, totais, listas calculadas | Cálculo precisa ser barato ou memoizado |
| P-06 | Regras puras compartilhadas | Cliente e servidor previsíveis | Regras usadas em mais de uma camada | Não substitui validação no servidor |
| P-07 | Campo semântico explícito | `settlement: true` sobrevive a tradução e renomeação | Qualquer flag de domínio | Compatibilidade com dados legados exige fallback |
| P-08 | Estados explícitos | `offline` ≠ `cache miss` ≠ `not found` ≠ `denied` | Sync, auth, leitura remota | Não colapsar tudo em `null` ou `false` |
| P-09 | Módulo nativo opcional degradável | App não quebra quando o binário não tem o módulo | Câmera, imagem, ads, biometria | Em produção, falha explícita se o módulo for obrigatório |
| P-10 | Config remota com timeout, cache e último valor válido | Evita loading infinito e fallback silencioso para Ads de teste | Feature flags, ads, conteúdo remoto | Sem cache, o default precisa ser seguro |
| P-11 | Testes na camada certa | Unitário para dinheiro/data; emulador para regras; device para fluxo real | Todo projeto com risco de regressão | Teste unitário não cobre integração nem binário |
| P-12 | Refatoração por costuras, com testes de caracterização | `GroupContext` caiu de ~1.050 para 194 linhas sem mudar comportamento | Contextos/serviços grandes | Exige preservar invariantes, não só “extrair arquivo” |
| P-13 | Acessibilidade como critério de aceite | Labels, contraste, foco e TalkBack viraram teste | Qualquer UI | Corrigir só no fim custa retrabalho em layout |
| P-14 | Runbook e release notes como fonte de verdade | Versão, fingerprint, permissões e rollback ficam reproduzíveis | Publicação em loja | Documento desatualizado vira premissa falsa |
| P-15 | CI com gates desde o início | Tipo, lint, teste e regras rodam sem depender de memória | Todo repositório | CI não substitui teste no artefato final |

### 2.2 Baseline e rede de segurança antes da refatoração — **BASE**

O plano de lançamento começou medindo o estado real: `tsc`, `eslint`,
`expo-doctor`, `expo export`, auditoria de dependências, scan de segredos e
inspeção de device. Só depois veio a infraestrutura de testes e, por último, a
refatoração.

**Por que funcionou:** a medição transformou opinião em prioridade. O diagnóstico
mostrou que o risco maior não era “código feio”, e sim dinheiro, datas, outbox,
regras do Firestore e identidade. Também revelou bugs que estavam escondidos
atrás de um build “verde”.

**Quando reusar:** sempre que o projeto tiver mais de alguns milhares de linhas,
dívida acumulada ou histórico de correções repetidas.

**Limite:** baseline sem teste de comportamento é uma foto; ela não impede
regressão. O passo seguinte precisa ser um teste que reproduza o comportamento
que você teme quebrar.

### 2.3 Outbox durável + idempotência + FIFO por agregado — **ADAPT**

Fluxo observado:

1. A mutação é aplicada ao estado local e persistida.
2. O grupo é marcado como pendente **antes** de qualquer `await`.
3. A operação é enfileirada com ID determinístico quando a idempotência importa.
4. O processador agrupa por `groupId`, respeita FIFO e para o grupo no primeiro
   erro, preservando dependências como `createGroup → addExpense`.
5. Retry com backoff; outras filas/grupos continuam.

**Por que funcionou:** a UI responde sem rede e a ordem evita que uma despesa
chegue antes do grupo. A idempotência no servidor evita duplicação em retry.

**Quando reusar:** apps com escrita offline, especialmente quando uma entidade
depende da criação de outra.

**Limite:** o MySplit ainda não tem dead-letter nem ação de descarte para uma
operação permanentemente rejeitada. Uma fila pode ficar bloqueada por grupo até
intervenção. Se você copiar o padrão, inclua desde o início:

- limite de tentativas ou classificação de erro permanente;
- dead-letter ou tela de diagnóstico;
- ação explícita de descartar/reconciliar;
- observabilidade (quantas operações, há quanto tempo, último erro).

### 2.4 Local-first com convergência não destrutiva — **BASE**

`getGroup` lê o armazenamento local antes do Firestore. O listener mantém uma
cópia local enquanto há operações pendentes. `mergeLocalSnapshot` só adiciona
membros/despesas e atualiza campos do grupo; nunca remove dados do servidor.

**Por que funcionou:** sincronização deixou de ser “substituir o documento” e
passou a ser “aplicar intenções”. Um snapshot atrasado não apaga uma mutação
otimista.

**Quando reusar:** qualquer app com cache local e edição offline.

**Limite:** merge não destrutivo não resolve conflito semântico. Duas pessoas
editando o mesmo campo ainda precisam de uma política (última escrita, versão,
merge por campo ou intervenção). O MySplit escolheu simplicidade e documentou o
trade-off; isso não serve para edição colaborativa intensa.

### 2.5 Estado derivado e regras puras compartilhadas — **BASE**

- Saldos e transações são recalculados com `useMemo` a partir do grupo atual.
- `utils/memberLogic.ts` centraliza derivação de IDs, normalização, conflito,
  aprovação, merge e remoção.
- `utils/splitLogic.ts` distribui o resto da divisão unidade a unidade.
- `utils/currency.ts` e `utils/date.ts` isolam dinheiro e calendário.

**Por que funcionou:** o mesmo módulo é importado pelo serviço Firebase e pelo
mock, reduzindo divergência entre estado otimista e transação do servidor.

**Quando reusar:** sempre que a regra precisa ser idêntica em mais de uma camada.

**Limite:** compartilhar código não é o mesmo que compartilhar enforcement. Se a
regra de segurança não consegue validar no servidor, o cliente continua sendo
“confiável por conveniência”, não por garantia.

### 2.6 Campo semântico explícito + fallback legado — **BASE**

O reconhecimento de um acerto (settlement) deixou de depender do título
traduzido (`Settlement`, `Quitação`, `Quitación`) e passou a usar
`settlement: true` em novas despesas, mantendo fallback por título para dados
antigos.

**Por que funcionou:** tradução, renomeação e plural não alteram a regra de
negócio.

**Quando reusar:** sempre que um texto de UI for usado como chave de domínio.

**Limite:** o fallback legado precisa de prazo ou critério de remoção; caso
contrário, vira dívida permanente.

### 2.7 Verificação na camada certa — **BASE**

| Camada | O que prova | O que não prova |
|---|---|---|
| Teste unitário de função pura | Matemática, parsing, datas, regras | Integração, UI, binário |
| Teste de componente | Render, estados, acessibilidade básica | Fluxo real, rede, device |
| Emulador de regras | Autorização, forma do documento, orçamento de expressões | App real, build real |
| E2E em device | Fluxo ponta a ponta, teclado, rede, acessibilidade | Todas as combinações de dados |
| Instalar o artefato de release | Assinatura, R8, permissões, deep link, abertura | Correção de todos os fluxos |

**Regra:** a evidência precisa corresponder à afirmação. Se você diz “o release
está pronto”, precisa ter aberto o artefato de release, não só rodado o app em
modo debug.

### 2.8 Runbook, release notes e documentação viva — **ADAPT**

O projeto passou a manter:

- `docs/store/release-runbook.md` — build, upload, fingerprint, permissões,
  rollback e smoke;
- `docs/store/release-notes.md` — versão, `versionCode`, status, textos por
  idioma e histórico;
- `docs/plans/…` — decisões, bloqueios, trade-offs e estado de execução;
- `docs/store/data-safety.md` — declaração de dados da loja.

**Por que funcionou:** reduz dependência de memória e permite que outra pessoa
ou agente retome o processo.

**Limite:** documentação só ajuda se for verificada. O README ainda afirmava
“sem lint/test/CI” quando os três já existiam. Documento desatualizado é pior
que documento ausente, porque cria confiança falsa.

---

## 3. O que deu errado

### 3.1 Catálogo mestre de falhas

As causas foram classificadas em: **verificação**, **inferência**, **design**,
**implementação**, **ferramenta**, **release** e **comunicação**.

| ID | Falha observada | Causa raiz | Regra transferível | Evidência |
|---|---|---|---|---|
| A1 | Build de release passou no upload e travou na abertura | Verificação só no fonte; R8 removeu classes do WorkManager/Room | Instale e abra o artefato exato de release antes de liberar | `cde08d6`, `docs/store/release-runbook.md` |
| A2 | App quebrou porque o dev client não tinha `expo-crypto` | Ambiente local não correspondia ao binário esperado | Verifique módulos nativos no binário, não só no `package.json` | Plano, Etapa 3c |
| A3 | README dizia “sem lint/test/CI” com os três ativos | Documentação não acompanhou a execução | Trate doc como código: diferencie o que existe do que é aspiracional | `README.md`, `package.json`, `.github/workflows/ci.yml` |
| A4 | E2E travou no seletor de moeda | Faltava `testID`, lista virtualizada, teclado cobria, NBSP na asserção | Teste E2E precisa de contrato de testabilidade e causa diagnosticada, não retry | `a559de4`, `docs/plans` |
| A5 | Suposições de plataforma foram tratadas como fato | Inferência não separada de verificação | Declare “inferência” e teste a premissa antes de decidir | Vários pontos do plano; ver §4.4 |
| A6 | Fluxos só funcionavam no simulador/desktop | Device tem teclado, TalkBack, share sheet, rede, assinatura | Valide o fluxo no device real antes de dizer que funciona | `7955d3f`, `docs/plans` |
| A7 | “Fluxos verdes” conviveram com UX e sync incompletos | Sucesso parcial foi relatado como conclusão | Relate o que passou, o que não passou e o que não foi testado | Plano, Etapa 8 |
| B1 | Snapshot inteiro podia apagar dados locais | Sincronização tratada como substituição de documento | Modele sync como intenções incrementais + merge não destrutivo | `eee4089`, `052385c` |
| B2 | Fila de edições foi removida e depois reintroduzida | Design sem modelar ordem, retry e idempotência | Não remova mecanismo de confiabilidade sem provar que o substituto cobre as falhas | `90a7c44` → `052385c` |
| B3 | `GroupContext` com ~1.050 linhas e muitas responsabilidades | Mistura de auth, lista, listeners, mutações e persistência | Refatore por costuras, com testes de caracterização e um passo por commit | `62ae0a0`…`daf2eb6` |
| B4 | Regras de membro divergiam entre telas | Lógica duplicada em vez de fonte única | Centralize regra de domínio e derive estado; não copie condição | Plano, Etapa 4.3 |
| B5 | ID do grupo era segredo permanente, sem expiração/revogação | Modelo de capability sem ciclo de vida | Todo segredo de convite precisa de validade, usos e revogação | `c18c517`, Anexo A |
| B6 | Qualquer update estourava o limite de 1.000 expressões | Documento único + `canUpdate` validando todas as branches | Teste regras no emulador e meça o orçamento; considere subcoleções | `8545baa` |
| B7 | Settlement era reconhecido pelo título traduzido | Apresentação usada como chave de domínio | Persista um campo semântico e mantenha fallback legado | `93d5099` |
| B8 | TTL exigia plano Blaze; epoch numérico não apagava nada | Precondição de plataforma e tipo de dado não verificados | Verifique pré-requisitos pagos e tipo exigido; teste o efeito real | Plano, Etapa 3f; `56b2032` |
| B9 | Config remota podia ficar carregando para sempre | Falta de timeout, cache e validação de payload | Toda chamada remota precisa de timeout, cache e default seguro | `1d31572` |
| B10 | Cache miss foi tratado como grupo inexistente | Estados distintos colapsados em `null` | Separe offline, cache miss, not found, denied e vazio | `58802ff` |
| C1 | Duas mutações no mesmo tick sobrescreviam uma à outra | Leitura de `currentGroup` pelo closure do render | Use updater funcional ou ref sincronizado para estado derivado de evento | `fb67e47` |
| C2 | Um listener Firestore vazava por card na home | Assinatura criada depois de `await`, quando o cleanup já rodou | Use flag `cancelled`; assine antes do await ou cancele explicitamente | `fb67e47` |
| C3 | Toque duplo criava grupo/despesa/membro duplicado | Guarda só no estado visual, sem bloqueio síncrono | Guarde submissão em `ref` e use ID determinístico | `dbf18f7`, `23c9a73` |
| C4 | Data da despesa mudava de dia | Timestamp/UTC usado para data de calendário | Persista `YYYY-MM-DD` e parseie ao meio-dia local | `1f7eadc` |
| C5 | `1.234,56`, `1,234.56` e `1.005` eram interpretados errado | Float + parsing implícito + arredondamento | Parseie para unidade menor, valide agrupamento e arredonde half-up | `f42eef1`, plano B4/B5 |
| C6 | Rota quebrava sem `expo-image-manipulator` | Import estático de módulo nativo opcional | Import dinâmico com fallback explícito e teste no binário | `3b98663` |
| C7 | Erros e traduções eram mascarados por fallback | `catch` silencioso e `i18n.t(...) || 'fallback'` | Não engula erro; diferencie ausência, falha e default | `dbf18f7`, plano 4.3 |
| C8 | Controles sem label, estado só por cor, modal sem botão voltar | Acessibilidade tratada como acabamento | Label, role, estado, foco e `onRequestClose` são critério de aceite | `c8d3112`, `bf8f9e8` |
| C9 | Teclado cobria formulário; FAB cobria controle; lista virtualizada escondia item | Layout assumido no desktop/simulador | Teste teclado, rolagem, sobreposição e lista virtualizada no device | `a559de4`, plano Etapa 8 |
| C10 | Strings fixas em inglês e ausência de teste de paridade entre locales | i18n tratado como tradução posterior | Catálogo único + teste de paridade + nenhum texto hardcoded | `dbf18f7`, `i18n/__tests__/translations.test.ts` |
| C11 | `versionCode` no `app.config.ts` era ignorado; pasta nativa defasada | Duas fontes de verdade para versão | Uma fonte de verdade (EAS remoto) e conferência no artefato | `527ce6e`, runbook |
| C12 | Regras publicadas manualmente podiam divergir do repo | Deploy não versionado | Versione `firebase.json`/índices; CI testa, deploy é passo explícito | `firebase.json`, `ci.yml` |
| A8 | Caixas de mensagem apareciam sem título, com “Alert” no cabeçalho | Uso do `alert()` global em vez de `Alert.alert(título, mensagem)` | Todo diálogo tem título explícito; proíba o global com lint | Feedback 2026-12-15; `eslint.config.js` |
| C13 | “Verificar Status” não dava retorno nem consultava o servidor | Handler ignorava o resultado; `joinGroup` lia primeiro a cópia local | Ação de status precisa consultar a fonte real e reportar pending/active/not_found/error | `checkGroupStatus`, `useGroupLifecycle.test.tsx` |
| C14 | Valor maior comprimia a coluna de nomes e quebrava a linha “Para” | Valor e ações disputavam largura com o texto; sem truncamento | Reserve largura estável para valor/ações e teste com maior valor e nome comprido | `app/group/[id].tsx`, feedback 2026-12-15 |
| C15 | Teclado cobria os campos da home com vários grupos | `KeyboardAvoidingView` sem `behavior` no Android/edge-to-edge | Teste o formulário com teclado aberto e conteúdo longo; configure o comportamento explícito | `app/index.tsx`, feedback 2026-12-15 |
| C16 | Assunto do compartilhamento era o rótulo do botão | `title`/`subject` da API de share não foi modelado como assunto | Configure título/subject por plataforma e teste o valor exato | `inviteShareSubject`, `app/group/settings.tsx` |
| C17 | Cadeado da despesa era só ícone, sem explicação ao toque | Estado bloqueado sem affordance interativa | Bloqueio deve explicar o motivo ao toque e ter label/hint acessíveis | `app/group/[id].tsx`, feedback 2026-12-15 |
| C18 | Alerta “Grupo não encontrado” ao entrar por convite | Snapshot com `hasPendingWrites`/cache (ainda sem o novo membro) removia o grupo local | Remoção local só com snapshot confirmado do servidor (`!fromCache && !hasPendingWrites`) | `useGroupSubscriptions`, teste de regressão |
| D1 | Pedidos de produto e ajustes visuais surgiram fora do plano original | Escopo inicial não cobria toda a demanda; aprovação visual é um gate separado | Separe “sem mudança visível” de “muda UX”; peça aprovação específica e renegocie escopo | Plano, Etapa 10 |
| D2 | Trade-offs e bloqueios ficaram dispersos em um plano muito longo | Decisão não destacada em resumo executivo | Registre decisão, alternativas, risco e o que foi adiado em local único | Plano, S1/S2, App Check, TTL |
| D3 | “Concluído” sem artefato, device ou handoff | Falta de definição de pronto baseada em evidência | Toda conclusão precisa de comando, artefato ou verificação reproduzível | `docs/plans`, runbook |
| D4 | Ferramentas foram usadas além do limite | Limite não testado (Maestro não alterna rede; RNTL v14 render assíncrono; TalkBack engole voltar) | Descubra e documente o limite da ferramenta antes de confiar nela | `7955d3f`, plano 3b/8 |
| D5 | Plano e execução divergiram em status e detalhes | Status atualizado depois, ou só no chat | Atualize o plano no mesmo commit da mudança | `docs/plans` |
| D6 | Algumas decisões ficaram pendentes ou foram assumidas com “confirmar” no plano | Incerteza não convertida em pergunta objetiva | Pergunte quando a decisão for irreversível ou mudar produto/segurança | Plano, D2/D3, seletor de 48 h |
| D7 | Dependência externa bloqueou o caminho ideal | Falta de plano B para billing/credencial | Identifique bloqueio cedo e proponha alternativa com custo explícito | TTL Blaze → script mensal |
| D8 | Script local continha valores de projeto | Segredo tratado como detalhe operacional | Nunca versionar segredo; usar env/secret manager e rotacionar | `manage_secrets.sh`, `.gitignore` |

### 3.2 As seis falhas que mais custaram retrabalho

#### F-A1 — O artefato de release é uma entidade diferente do código

**O que aconteceu.** O build 1.0.1/8 foi gerado, enviado e instalado; travou na
abertura antes de qualquer JavaScript rodar. O R8, ativado por padrão no release
do Expo SDK 58, removeu partes do WorkManager/Room trazidas pelo
`play-services-ads`. O erro só apareceu no AAB de release.

**Causa raiz.** O time verificou tipo, lint e testes, mas não instalou e abriu o
artefato exato que seria distribuído. “Build passou” significou “compilou”, não
“funciona”.

**Regra transferível.** Para qualquer entrega empacotada (AAB, APK, IPA,
container, instalador, bundle web), a definição de pronto inclui:

1. instalar o artefato em ambiente limpo;
2. abrir a tela inicial;
3. executar o fluxo crítico;
4. verificar o manifesto/configuração embutida (permissões, env, IDs);
5. registrar a evidência.

**Como aplicar em outro projeto.** Antes de liberar, pergunte: “o que só existe
no build de produção?” (minificação, assinatura, permissões, variáveis, cache,
service worker, code splitting). Teste exatamente isso.

#### F-B6 — Regras de segurança têm orçamento e comportamento não óbvio

**O que aconteceu.** Os testes de regra no emulador mostraram que **qualquer**
update de grupo estourava o limite de 1.000 expressões do Firestore, inclusive
renomear o grupo. O `canUpdate` validava todas as branches de um documento
grande em uma única expressão. A correção enxugou a regra e moveu validação de
campo para o cliente, com um follow-up estrutural (subcoleções ou convites
dentro do grupo).

**Causa raiz.** Regras foram tratadas como configuração declarativa simples, sem
teste de execução nem medição de custo. O erro já existia antes da feature nova;
só apareceu quando o teste automatizado passou a exercitar o caminho real.

**Regra transferível.** Trate regras como código de produção:

- teste no emulador com os fluxos reais (self-join, update, delete, no-op);
- meça o orçamento de expressões e o número de `get()`;
- valide forma do documento (`keys().hasOnly`), campos imutáveis e índice do
  owner;
- versione o deploy e diferencie o que está no repo do que está publicado;
- se remover validação do servidor, registre o trade-off e o risco residual.

**Como aplicar em outro projeto.** Se sua regra precisa validar muitas branches,
pergunte se o schema está certo. Documento único com arrays grandes costuma ser
o verdadeiro culpado.

#### F-B1/B2 — Sincronização e fila: o retrabalho de tirar e recolocar o mecanismo

**O que aconteceu.** Um commit grande declarou “offline-first completo” e
removeu a fila de edições pendentes. Semanas depois, os bugs de sincronização
exigiram reintroduzir uma outbox durável com operações incrementais, FIFO,
backoff e merge não destrutivo.

**Causa raiz.** O design partiu de “simplificar” sem modelar as falhas que a
fila resolvia: ordem, retry, idempotência, dependência entre operações e
convergência com snapshot. A complexidade foi removida antes de ser substituída.

**Regra transferível.** Antes de remover um mecanismo de confiabilidade,
enumere as falhas que ele cobre e prove que o substituto cobre todas. Se não
conseguir, mantenha o mecanismo e simplifique por dentro.

**Como aplicar em outro projeto.** Para cada mecanismo “complexo” (fila, cache,
retry, lock, versionamento), escreva uma tabela: falha coberta → como o novo
design cobre → como você testa. Se faltar uma linha, não remova.

#### F-B5 — Identidade e capability sem ciclo de vida

**O que aconteceu.** A autenticação era anônima, o UID ficava só no
armazenamento local e o ID do grupo funcionava como segredo permanente de
convite. Não havia expiração, revogação, login social nem transferência de
propriedade. Um convite vazado era permanente; desinstalar podia perder acesso
a grupos importantes. A solução posterior introduziu convites com token,
validade, limite de usos e revogação, mas o modelo de identidade anônima
continua sem recuperação.

**Causa raiz.** O modelo de identidade foi escolhido pela facilidade de
implementação, não pelo ciclo de vida do dado. “ID aleatório” foi tratado como
segredo, mas segredo sem rotação/revogação não é segurança operacional.

**Regra transferível.** Antes de permitir dados importantes, responda:

- O usuário consegue recuperar a conta após desinstalar/trocar de device?
- O convite expira? Pode ser revogado? Tem limite de usos?
- Quem pode transferir propriedade? O que acontece se o dono sumir?
- Qual é o custo de um vazamento de ID/token?
- A leitura por ID é necessária ou é conveniência?

**Como aplicar em outro projeto.** Se a resposta for “não sei”, a decisão ainda
não está pronta. Documente o trade-off e ofereça um caminho de recuperação ou
migração antes do lançamento.

#### F-C1/C2/C3 — A tríade de concorrência: closure, listener e duplo toque

**O que aconteceu.** Três defeitos reproduzíveis apareceram juntos:

- mutações liam `currentGroup` do closure e a segunda sobrescrevia a primeira;
- a home assinava o Firestore depois de um `await`, quando o cleanup já tinha
  rodado, vazando um listener por card;
- toque duplo criava grupo/despesa/membro duplicado porque a guarda estava só no
  estado visual.

**Causa raiz.** O código assumiu que render, evento e assinatura acontecem em
uma ordem simples. Em React Native, eventos podem chegar antes do próximo
render, `await` pode atravessar unmount e o usuário pode tocar duas vezes.

**Regra transferível.**

- Estado derivado de evento: use updater funcional (`setState(prev => …)`) ou
  ref sincronizado; nunca leia o closure para mutação encadeada.
- Assinatura: use flag `cancelled`, assine antes do `await` ou cancele no
  cleanup; teste unmount.
- Submissão: bloqueio síncrono em `ref`, não só `loading` visual; ID
  determinístico para o caso de retry.

**Como aplicar em outro projeto.** Procure por `await` antes de `subscribe`,
`setState` dentro de callback assíncrono sem guarda e `onPress` que dispara
escrita sem lock.

#### F-A3/A4/A5 — Documento, teste e relato podem mentir com boa intenção

**O que aconteceu.** O README dizia que não havia lint/test/CI quando os três
existiam. Um teste E2E ficou “quase verde” por motivos errados (falta de
`testID`, lista virtualizada, teclado, espaço não separável). Suposições sobre
ambiente e plataforma foram tratadas como fatos até o device provar o contrário.
O plano registrava “concluído” em alguns itens enquanto outros estavam
bloqueados.

**Causa raiz.** Documento, teste e relato foram tratados como prova, mas cada um
tem um escopo. Um teste que passa pelo motivo errado é pior que um teste
ausente, porque cria confiança.

**Regra transferível.**

- Documento: verifique contra o código/comando antes de citar.
- Teste: ao falhar, diagnostique a causa; ao passar, pergunte se ele falharia se
  o comportamento quebrasse.
- Relato: separe fato, inferência e lacuna; diga o que não foi testado.
- Plano: atualize status no mesmo commit da mudança.

**Como aplicar em outro projeto.** Use a matriz de verificação (§5) e o formato
de relato (§4.4). Se não há evidência, a afirmação é uma hipótese.

---

## 4. Protocolo operacional para o agente

### 4.1 Antes de tocar no código

1. **Leia o estado real.** `git status`, últimos commits, branch, arquivos
   modificados. Não assuma que a árvore está limpa.
2. **Rode o baseline.** Tipo, lint, testes e build disponíveis. Registre saída e
   exit code; “passou” sem comando é opinião.
3. **Mapeie a fonte de verdade.** Onde ficam dados, regras de segurança,
   configuração, versão e deploy? O que está versionado e o que é manual?
4. **Liste o que você não sabe.** Ambiente, credenciais, device, regras
   publicadas, versão do binário. Marque cada item como conhecido, inferido ou
   desconhecido.
5. **Verifique a documentação contra o código.** README, plano e runbook podem
   estar defasados. Se divergirem, o código/comando vence até prova melhor.
6. **Escreva um plano curto.** Mudança, arquivos, risco, verificação e rollback.
   Para tarefa não trivial, peça aprovação antes de alterar.
7. **Defina o “pronto”.** Qual comando, artefato ou verificação em device prova
   que terminou?

**Pergunte antes de começar se** a decisão for irreversível (schema, identidade,
segurança, contrato público), se houver mais de uma interpretação de produto, se
exigir credencial/plano pago ou se mudar UI de forma visível. Pergunte com
opções, recomendação e impacto — não com “o que você prefere?”.

### 4.2 Durante a implementação

- Faça a menor mudança que resolve o problema; um assunto por commit.
- Para lógica pura (dinheiro, data, parsing, divisão), escreva teste primeiro ou
  caracterize o comportamento atual antes de mexer.
- Para refatoração, preserve invariantes e prove com teste; não misture refactor
  com feature.
- Modele estados explicitamente; evite `null`, `false` e string vazia carregando
  significados diferentes.
- Trate erro: não engula `catch`; diferencie falha transitória, permanente e
  ausência.
- Valide entrada na borda; não confie em dados de URL, clipboard, storage ou
  API.
- Não introduza segredo no código, log, fixture ou script.
- Se encontrar um bug fora do escopo, registre e pergunte; não “conserte de
  passagem” sem sinalizar.

### 4.3 Antes de declarar pronto

Responda a estas perguntas com evidência, não com sensação:

| Pergunta | Evidência mínima |
|---|---|
| O código compila? | `typecheck` ou build, exit code 0 |
| O estilo passa? | lint, exit code 0 |
| A lógica está coberta? | teste relevante passando; idealmente, teste que falha sem a correção |
| O fluxo real funciona? | execução local/device/artefato, com comando e resultado |
| O ambiente está correto? | regras publicadas, env, versão do binário, permissões |
| A documentação acompanha? | README/plano/runbook atualizados no mesmo commit |
| O que ficou de fora? | lista explícita de lacunas, riscos e bloqueios |

**Nunca escreva “pronto”, “funciona” ou “corrigido”** se a única evidência for
leitura de código. Use os rótulos da seção 4.4.

### 4.4 Protocolo de comunicação com o desenvolvedor

Toda mensagem de status deve separar:

| Rótulo | Significado | Exemplo |
|---|---|---|
| **FATO** | Verificado por comando, artefato ou device | “`npm test` passou: 254/254.” |
| **INFERÊNCIA** | Raciocínio plausível, não executado | “Provavelmente o R8 está removendo Room; ainda não instalei o AAB.” |
| **DECISÃO** | Escolha feita, com trade-off | “Vou manter o documento único e adiar subcoleções; risco: validação no cliente.” |
| **RISCO** | O que pode dar errado | “Se as regras publicadas divergirem, o deploy pode bloquear writes.” |
| **BLOQUEIO** | Dependência externa | “TTL exige Blaze; a conta de billing falha.” |
| **PERGUNTA** | Precisa de decisão humana | “Posso mudar a UI para resolver o teclado?” |
| **PRÓXIMO** | Próximo passo concreto | “Vou rodar o smoke no build 9 e reportar.” |

Boas práticas:

- Uma mensagem longa não substitui um resumo de decisão. Comece pelo resultado e
  pelo risco.
- Não esconda trade-off em uma nota de rodapé; ele precisa de aprovação quando
  afeta segurança, dados ou produto.
- Quando bloquear, traga opções: caminho ideal, alternativa viável e custo.
- Quando não souber, diga “não sei” e proponha como descobrir.
- Não atribua aprovação ao humano se ele não aprovou explicitamente.

### 4.5 Handoff

Ao terminar, deixe:

- o diff e o motivo de cada mudança;
- comandos executados e resultados;
- testes adicionados e o que eles cobrem;
- riscos residuais e o que não foi verificado;
- atualização de README/plano/runbook quando o comportamento mudou;
- se houver release, o artefato e a evidência de instalação/abertura.

### 4.6 Como atualizar este documento

Ao aprender algo novo, não acrescente um relato solto. Use o template:

```markdown
#### F-<categoria><n> — <sintoma em uma frase>

- **Sintoma:** o que o usuário/dev/agente observou.
- **Causa raiz:** verificação, inferência, design, implementação, ferramenta,
  release ou comunicação.
- **Custo:** retrabalho, dado perdido, release atrasado, risco de segurança.
- **Sinal precoce:** o que teria revelado o problema antes.
- **Regra transferível:** o que fazer em qualquer projeto.
- **Condição:** quando a regra se aplica e quando não se aplica.
- **Evidência:** commit, teste, arquivo, comando ou device.
```

Regras de manutenção:

1. **Procure duplicata antes de adicionar.** Se a lição já existe, atualize a
   evidência ou a condição; não crie uma segunda entrada.
2. **Uma lição, uma regra.** Se a entrada precisa de “depende”, provavelmente
   são duas lições ou falta a condição.
3. **Sem prova, é hipótese.** Marque explicitamente como inferência.
4. **Projeto específico leva tag `SPEC`.** O próximo projeto não deve copiar sem
   reavaliar.
5. **Corrija o que envelheceu.** Se uma prática deixou de ser verdade, mova para
   o histórico ou marque como obsoleta; não deixe uma afirmação falsa no corpo.
6. **Mantenha o Anexo A separado do princípio.** Evidência do MySplit não é
   recomendação universal.

---

## 5. Matriz de verificação por tipo de mudança

| Tipo de mudança | Verificação mínima | Falso positivo comum |
|---|---|---|
| Função pura (dinheiro, data, parsing) | Teste unitário com casos de borda; propriedades (soma fecha, resto distribuído) | Testar só o caso feliz; usar float no expected |
| Componente/UI | Teste de render/estado + inspeção no device | Snapshot que passa com label ausente |
| Persistência/offline | Teste de fila, retry, reinício, conflito; modo avião no device | “Funciona online” confundido com offline |
| Regras de segurança | Emulador com fluxos reais; medir expressões e `get()`; comparar repo vs deploy | Regra sintaticamente válida que nega todo update |
| Auth/identidade | Fluxo de logout, reinstalação, troca de device, recuperação | Login funciona, mas não há recuperação |
| Módulo nativo/build | Instalar binário real; verificar manifesto/permissões | TypeScript compila e o módulo não existe no binário |
| Deep link/app link | `adb`/device com app instalado; fingerprint e host corretos | Link abre no navegador e parece “quase certo” |
| i18n | Teste de paridade de chaves + device em 2 idiomas | Chave faltando cai no fallback e “parece traduzida” |
| Acessibilidade | Labels, roles, estado, contraste medido, TalkBack/VoiceOver | Controle “funciona” por toque, mas não tem nome acessível |
| Release/store | Instalar AAB/APK, abrir, smoke, conferir env/permissões/assinatura | Upload aceito confundido com app funcional |
| Documentação | Comparar doc com código/comando; link e exemplo reproduzíveis | Texto plausível sem execução |

**Definição de pronto sugerida**

- A mudança tem teste ou verificação reproduzível.
- O caminho real (não só o unitário) foi exercitado quando o risco é de
  integração.
- O comportamento em falha foi pensado (offline, erro, vazio, permissão).
- A documentação e o status foram atualizados.
- Riscos e lacunas estão explícitos.

---

## 6. Perguntas de decisão antes de arquitetar

### 6.1 Sincronização e offline

1. Qual é a fonte de verdade: local, servidor ou híbrida?
2. O que acontece se o app fechar no meio de uma escrita?
3. Como você preserva ordem e dependência entre operações?
4. Retry é idempotente? O ID é determinístico?
5. O que acontece com uma operação permanentemente rejeitada?
6. Um snapshot atrasado pode apagar uma mutação local?
7. Como o usuário vê “pendente”, “offline”, “erro” e “sincronizado”?
8. Como você testa reinício, modo avião e reconexão?

**Sinal de design ruim:** “o listener sempre traz o estado mais novo, então não
preciso de fila”. Listeners atrasam, falham e chegam depois do unmount.

### 6.2 Identidade e autorização

1. A conta é recuperável após desinstalar/trocar de device?
2. Quem é o owner? O que acontece se ele sair?
3. Um convite expira? Pode ser revogado? Tem limite de usos?
4. O ID do recurso é segredo? Se sim, como rotaciona?
5. A autorização é por papel, capability ou ambos?
6. O servidor valida o que o cliente valida?
7. Qual é o custo de abuso (Sybil, spam, custo de leitura)?

**Sinal de design ruim:** “o ID é aleatório, então é seguro”. Aleatoriedade não
substitui expiração, revogação e recuperação.

### 6.3 Modelo de dados e regras de segurança

1. Documento único, subcoleção ou banco relacional?
2. Qual é o tamanho máximo do documento e o padrão de acesso?
3. As regras conseguem validar o fluxo dentro do orçamento?
4. Campos derivados (arrays de IDs) são necessários para as regras?
5. Quem pode encolher listas? Quem pode reordenar o índice do owner?
6. O schema publicado e o do repositório são iguais?
7. Como você testa regra negada, não só regra permitida?

**Sinal de design ruim:** validação complexa em uma única expressão gigante.
Geralmente o schema está tentando compensar falta de normalização.

### 6.4 Dinheiro e datas

1. Valores são persistidos em unidade menor?
2. Como o resto da divisão é distribuído?
3. O parser aceita `1.234,56` e `1,234.56`? Rejeita agrupamento inválido?
4. Arredondamento é half-up? O helper isolado também é seguro?
5. Datas de calendário são string `YYYY-MM-DD` ou timestamp?
6. O que acontece em DST, virada de dia e fuso do device?
7. A data exibida e a data persistida são a mesma coisa?

**Sinal de design ruim:** `Math.round(valor * 100)` espalhado pelo código, ou
`toISOString().slice(0, 10)` para representar o dia do usuário.

### 6.5 Configuração, flags e mídia

1. O que acontece se a config remota falhar, demorar ou vier malformada?
2. Existe timeout, cache e último valor válido?
3. O default é seguro em produção (ads de teste, feature desligada)?
4. Mídia fica no banco, em object storage ou é referência?
5. Qual é o limite de tamanho e o fallback quando o módulo nativo falta?
6. O upload publica URI local por engano?

**Sinal de design ruim:** `fetch` sem timeout no startup, ou feature flag que
falha “aberta” em produção.

### 6.6 Release e build

1. Qual é a fonte de verdade da versão? `versionCode` é escrito à mão?
2. O artefato foi instalado e aberto em ambiente limpo?
3. Permissões e env embutidas foram conferidas no manifesto?
4. Assinatura/fingerprint de debug e release estão corretos?
5. Deep link foi testado no app instalado pela loja?
6. Existe rollback documentado?
7. O que só quebra no build de produção (R8, minificação, cache, service
   worker)?

**Sinal de design ruim:** “funciona no dev client” usado como prova de release.

### 6.7 Testes

1. Qual é a camada certa para este risco?
2. O teste falharia se o comportamento quebrasse?
3. O teste depende de detalhe de implementação ou de comportamento?
4. O E2E tem contrato de testabilidade (`testID`, label, estado)?
5. O teste é determinístico ou depende de retry para passar?
6. O que não está coberto e qual é o risco aceito?

**Sinal de design ruim:** aumentar timeout/retry para estabilizar teste sem
entender a corrida.

---

## 7. Checklists

### 7.1 Bootstrap de projeto novo — dia 1

- [ ] Repositório com README que diz **como rodar**, não só o que faz.
- [ ] `typecheck`, `lint`, `test` e `build` executáveis por script.
- [ ] CI rodando install + typecheck + lint + test.
- [ ] `.env.example` e validação de env obrigatória no startup.
- [ ] Segredos fora do Git; rotação documentada.
- [ ] Error boundary + logger central + captura de erro de rede.
- [ ] Estrutura de i18n com chave única e teste de paridade.
- [ ] Baseline de acessibilidade (labels, contraste, foco).
- [ ] Decisão de identidade documentada (recuperação, ownership, exclusão).
- [ ] Decisão de dinheiro/data documentada (unidade menor, calendário).
- [ ] Estratégia de offline/sync escrita antes da UI.
- [ ] Schema e regras de segurança projetados juntos.
- [ ] Runbook de release e política de privacidade desde cedo.

### 7.2 Antes de refatorar

- [ ] Baseline verde registrado (comandos e saídas).
- [ ] Testes de caracterização cobrindo o comportamento que não pode mudar.
- [ ] Invariantes listadas (ordem, IDs, campos derivados, contratos).
- [ ] Costuras identificadas (serviços, hooks, adaptadores).
- [ ] Plano em passos pequenos, cada um com suíte verde e rollback.
- [ ] Fora de escopo explícito.
- [ ] Nenhuma mudança visual ou de comportamento escondida no refactor.

### 7.3 Antes de release

- [ ] Versão e `versionCode` têm uma única fonte de verdade.
- [ ] Artefato exato instalado e aberto em ambiente limpo.
- [ ] Fluxo crítico executado no artefato.
- [ ] Permissões e env conferidas no manifesto/bundle.
- [ ] Assinatura/fingerprint corretos para debug e produção.
- [ ] Deep links testados no app instalado pela loja.
- [ ] Regras e índices publicados e iguais ao repositório.
- [ ] Feature flags em estado de produção (sem ads de teste).
- [ ] Ficha da loja, privacidade e data safety atualizados.
- [ ] Rollback documentado e testado.
- [ ] Monitoramento pós-release definido (crash, ANR, permissão).

### 7.4 Antes de dizer “pronto”

- [ ] Rodei o comando que prova a afirmação.
- [ ] O teste relevante falha sem a correção.
- [ ] Exercitei o caminho real quando havia integração.
- [ ] Verifiquei estados de erro, vazio, offline e permissão.
- [ ] Não há segredo, `console.log` ou código morto no diff.
- [ ] Atualizei documentação/status no mesmo commit.
- [ ] Listei o que não foi verificado e o risco residual.
- [ ] Sei qual é o próximo passo se algo falhar.

### 7.5 Auto-revisão do agente (anti-alucinação)

- [ ] Cada afirmação técnica tem um comando, arquivo ou evidência.
- [ ] Inferências estão marcadas como inferências.
- [ ] Não atribuí aprovação ao humano sem confirmação.
- [ ] Não escondi um trade-off em nota de rodapé.
- [ ] Não “consertei” algo fora do escopo sem avisar.
- [ ] Não confundi “teste passou” com “produto funciona”.
- [ ] Não confundi “documento diz” com “código faz”.
- [ ] Não confundi “compilou” com “instalou e abriu”.

---

## 8. Anti-padrões (lista rápida)

- Tratar `null` como “não encontrado”, “offline”, “sem permissão” e “vazio”.
- Usar texto de UI como chave de domínio.
- Persistir timestamp para data de calendário.
- Usar float para dinheiro ou `Math.round` isolado.
- Criar listener depois de `await` sem guarda de cancelamento.
- Ler estado do closure em mutação encadeada.
- Confiar em `loading` visual para impedir duplo toque.
- Retry sem ID determinístico.
- Fila sem dead-letter ou diagnóstico.
- Remover mecanismo de confiabilidade “para simplificar”.
- Validar no cliente e chamar de segurança.
- Regra de segurança sem teste no emulador.
- Deploy manual de regra sem diff contra o publicado.
- Import estático de módulo nativo opcional.
- `catch` vazio ou fallback que esconde falha.
- `i18n.t(...) || 'fallback'` para mascarar chave ausente.
- Controle só por cor, sem label/role/estado.
- Modal sem `onRequestClose` e sem foco.
- Teste E2E estabilizado por retry sem diagnosticar a causa.
- README/plano desatualizado usado como verdade.
- “Funciona no dev client” como prova de release.
- `versionCode` em duas fontes de verdade.
- Segredo em script local, fixture ou log.
- Declarar “concluído” sem artefato ou device.

---

## 9. Anexo A — Evidência e particularidades do MySplit

> Esta seção é específica do projeto. Use como estudo de caso, não como
> recomendação automática.

### A.1 Linha do tempo de retrabalho e correções

| Commit / marco | O que aconteceu | Lição transferível |
|---|---|---|
| `90a7c44` | “Offline-first completo” removeu a fila de edições | Não remova confiabilidade sem modelar falhas |
| `052385c` | Outbox durável reintroduzida | Ordem, retry e idempotência são um pacote |
| `eee4089` | Sync deixou de ser destrutiva | Merge de intenções, não substituição de documento |
| `58802ff` | Cache miss deixou de ser exclusão | Separe estados |
| `f42eef1` | Parsing monetário localizado | Unidade menor + validação de agrupamento |
| `1f7eadc` | Data de calendário local | `YYYY-MM-DD`, não UTC |
| `3b98663` | Fallback de imagem sem módulo nativo | Degradação explícita |
| `23c9a73` | Guarda contra duplo toque | Ref síncrono |
| `649cbac` | Correção de listener vazado no join | Cleanup e contagem de consumidores |
| `8545baa` | Update estourava 1.000 expressões | Teste de regra no emulador e orçamento |
| `fb67e47` | B1–B4: join sem nome, listener, lost update, parser | Concorrência e estados explícitos |
| `c18c517` | Convites com token, expiração e revogação | Capability precisa de ciclo de vida |
| `d123f5d` | Exclusão de despesa coberta por acerto | Invariante de domínio em três camadas |
| `bf8f9e8` | Contraste WCAG AA | Acessibilidade medida, não estimada |
| `dbf18f7` | i18n, duplo submit e data do modal | Paridade e guarda síncrona |
| `1d31572` | Timeout + cache + último config válido | Toda chamada remota precisa de fallback |
| `cde08d6` | R8 desligado após crash no build 8 | Instale e abra o artefato de release |
| `527ce6e` | EAS passou a ser dono do `versionCode` | Uma fonte de verdade para versão |
| `ca4bdec` | Purge mensal por script após bloqueio de TTL | Plano B para dependência paga |

### A.2 Estado atual verificado (2026-12-15)

| Item | Estado |
|---|---|
| Typecheck | `npm run typecheck` → 0 erros |
| Lint | `npm run lint` → 0 erros/avisos (inclui `no-restricted-globals` para `alert`) |
| Testes | `npm test -- --silent` → 254 testes, 23 suítes, todos verdes |
| CI | `.github/workflows/ci.yml` com typecheck, lint, teste com cobertura e regras no emulador |
| Regras | `firebase.json`, `.firebaserc`, `firestore.indexes.json` e suíte `tests/rules/` |
| E2E | `.maestro/` com fluxos de grupo, offline/outbox, membros pendentes, idioma, privacidade e TalkBack |
| Device físico | Moto g82 5G: alerta com título, card de despesa com nomes longos/valor 1.234,56, saldos compactos, cadeado explicativo, teclado na home com 3 grupos e Verificar Status pendente |
| Refatoração | `context/GroupContext.tsx` com 197 linhas (era ~1.050) |
| Dívida visível | `app/group/[id].tsx` com ~1.185 linhas e `app/index.tsx` com ~1.014 linhas |
| Não executado nesta rodada | `npm run test:rules` (emulador) e suíte Maestro completa |

### A.3 Invariantes específicas do MySplit — **SPEC**

- **Dinheiro:** valores em unidade menor; resto distribuído unidade a unidade;
  parsing localizado com arredondamento half-up.
- **Datas:** despesas guardam `date` (ordenação/legado) e `dateString`
  (`YYYY-MM-DD`); exibição não usa UTC.
- **Outbox:** mutação local → persistência → `pendingGroups.add()` síncrono →
  enfileiramento → FIFO por grupo → retry com backoff.
- **Sync:** snapshot não sobrescreve mutação pendente; merge não remove dados do
  servidor; cache miss não é exclusão.
- **Identidade:** auth anônima, UID persistido localmente; sem login social,
  recuperação ou transferência de propriedade.
- **Convites:** token CSPRNG com validade, limite de usos e revogação; ID do
  grupo não é mais suficiente para entrar.
- **Regras:** `get` por ID para autenticado; `list` restrita a descoberta;
  `memberIds`/`activeMemberIds` derivados; owner fixo no índice 0; documento com
  forma limitada.
- **Settlement:** despesa com `settlement: true`; não entra no total; edição e
  exclusão seguem regra própria.
- **Mídia:** miniatura base64 no documento, sem Firebase Storage; módulo de
  manipulação é opcional e degrada.
- **Release:** EAS é dono do `versionCode`; R8 desligado no release até haver
  keep rules verificadas; permissões indesejadas bloqueadas.
- **Retenção:** script mensal de purge; TTL nativo depende de Blaze e não está
  ativo.

### A.4 Dívidas e riscos ainda abertos — **DEBT**

| ID | Dívida/risco | Impacto |
|---|---|---|
| D-01 | Sem dead-letter para operação permanentemente rejeitada | Fila pode bloquear por grupo até intervenção |
| D-02 | Identidade anônima sem recuperação/transferência | Perda de acesso ao desinstalar/trocar device |
| D-03 | Validação de campo de regra migrou para o cliente | Reduz garantia no servidor; follow-up estrutural pendente |
| D-04 | Purge de retenção é manual/mensal | Grupos podem passar do prazo se o mês for pulado |
| D-05 | `realAds` precisa ser `true` antes do rollout | Risco de anúncio de teste em produção |
| D-06 | R8 desligado no release | Dívida de tamanho/performance até keep rules |
| D-07 | Deploy de regras fora do CI | Pode divergir do repositório |
| D-08 | README ainda desatualizado sobre lint/test/CI e `CONFIG_URL` | Premissa falsa para quem chega |
| D-09 | Telas grandes (`[id].tsx`, `index.tsx`) | Complexidade e risco de regressão |
| D-10 | `EXPO_PUBLIC_CONFIG_URL` documentada mas não lida | Configuração confusa |
| D-11 | Scripts locais e credenciais exigem disciplina de segredo | Risco de vazamento ao copiar o projeto |

### A.5 Onde encontrar a evidência

| Assunto | Caminho |
|---|---|
| Plano de lançamento e descobertas | `docs/plans/2026-11-24-launch-readiness.plan.md` |
| Runbook de release | `docs/store/release-runbook.md` |
| Release notes e histórico de versão | `docs/store/release-notes.md` |
| Data safety | `docs/store/data-safety.md` |
| Regras do Firestore | `firestore.rules`, `tests/rules/invites.test.js` |
| Outbox e sync | `services/OperationQueue.ts`, `services/OperationProcessor.ts`, `hooks/useOutboxSync.ts` |
| Dinheiro/data | `utils/currency.ts`, `utils/number.ts`, `utils/date.ts`, `utils/splitLogic.ts` |
| Regras de domínio | `utils/memberLogic.ts`, `utils/expenseLogic.ts`, `utils/deepLink.ts` |
| E2E | `.maestro/*.yaml` |
| CI | `.github/workflows/ci.yml` |

### A.6 Mapa dos IDs antigos

O documento anterior usava `L-001`…`L-029`. Este documento substitui o catálogo
por falhas (`A/B/C/D`) e padrões (`P-01`…`P-15`). Para continuidade:

| ID antigo | Tema | Onde está agora |
|---|---|---|
| L-001, L-002, L-022 | Outbox, idempotência, merge | P-02, P-03, P-04; F-B1/B2 |
| L-004, L-005 | Cache miss, status de sync | P-08; F-B10 |
| L-006, L-007 | Data e dinheiro | P-05; F-C4/C5 |
| L-010 | Módulo nativo opcional | P-09; F-C6 |
| L-013, L-020 | Listeners e duplo toque | F-C2/C3 |
| L-015, L-017 | Ads e settlement | P-07, P-10 |
| L-023…L-027 | Testes, privacidade, docs, i18n | P-11, P-14, P-15; F-A3/A4/C10 |
| L-028, L-029 | Build e segredos | F-A1/A2/C11; D8 |

### A.7 Glossário

| Termo | Significado |
|---|---|
| **Outbox** | Fila persistida de operações a reaplicar no servidor. |
| **FIFO por grupo** | Operações do mesmo agregado são aplicadas na ordem; erro para o grupo. |
| **Merge não destrutivo** | Sincronização que só adiciona/atualiza, sem apagar dados do servidor. |
| **Capability** | Direito representado por um valor (ex.: ID/token), não por papel de usuário. |
| **Rules budget** | Limite de expressões/`get()` que o Firestore avalia em uma regra. |
| **Dead-letter** | Destino para operação que falhou de forma permanente. |
| **Artefato** | AAB/APK/IPA/container/imagem que será realmente distribuído. |
| **Fato verificado** | Afirmação com comando, artefato ou device como evidência. |

### A.8 Rodada de feedback dos testadores (2026-12-15)

Os itens abaixo vieram da primeira rodada de testes do app em teste fechado.
Nenhum era regressão de teste automatizado: são lacunas de verificação de
produto que os testes unitários/E2E existentes não cobriam.

| Feedback | Classificação | Causa confirmada | Correção aplicada | Lição |
|---|---|---|---|---|
| Caixas de mensagem sem título, só “Alert” no cabeçalho | Bug confirmado | Uso do `alert()` global em validações de home/despesa | Substituído por `Alert.alert(título, mensagem)`; lint proíbe `alert` global | A8 |
| “Verificar Status” não fazia nada nem informava o status | Bug confirmado | Handler ignorava o retorno; `joinGroup` lia primeiro a cópia local | `checkGroupStatus` consulta o servidor e informa pending/active/not_found/not_member/error | C13 |
| Saldos líquidos com espaço vertical excessivo | Ajuste de UX | `paddingVertical` de 14 no item de saldo | Reduzido para 9 e hint mais curto; layout não verificado em device nesta rodada | — |
| Assunto do compartilhamento deveria ser “Convite MySplit” | Bug/expectativa confirmada | `title` do share usava o rótulo do botão (`shareGroup`) | Novo `inviteShareSubject`; `title` e `subject` configurados por plataforma | C16 |
| Linha “Para” quebrava só em card com valor maior (500,00) | Bug de layout confirmado | Valor e botões de ação disputavam largura com o texto dos nomes | Ações movidas para a coluna do valor; nomes com `numberOfLines={1}` e ellipsis | C14 |
| Nomes compostos/longos ocupavam muito espaço em “Pago por” | Bug de layout confirmado | Sem truncamento e com duas colunas de ação consumindo largura | Mesma correção de layout acima; truncamento com ellipsis | C14 |
| Teclado cobria campos da home com vários grupos | Bug reproduzível em edge-to-edge | `KeyboardAvoidingView` sem `behavior` no Android | `behavior="height"` no Android; validado no device com 3 grupos e rolagem até Moeda | C15 |
| Sugestão: explicar o cadeado ao tocar nele | Melhoria de UX | Cadeado era um `View` não interativo | Virou `TouchableOpacity` que abre alerta com o motivo; label/hint acessíveis | C17 |
| Alerta “Grupo não encontrado” ao entrar por convite durante a validação | Bug confirmado | Snapshot com escrita pendente/cache sem o novo membro removia o grupo local | Remoção local só com snapshot confirmado do servidor | C18 |

**Validação no device (moto g82 5G, dev client + Metro):** confirmados
visualmente o alerta “Erro” com título, o card com valor 1.234,56 e nomes longos
em uma linha, os saldos compactos, o alerta do cadeado, o formulário da home
acima do teclado com 3 grupos e a mensagem de status pendente. A aprovação do
convite atualizou a tela automaticamente pelo listener; o alerta de aprovado
pelo botão ficou coberto pelo teste unitário de `checkGroupStatus`.

**Observação para o próximo ciclo:** o assunto do convite foi coberto por teste
unitário (`buildInviteShareSubject`); a aparência na folha de compartilhamento
não foi inspecionada. A suíte Maestro completa e a suíte de regras não foram
reexecutadas nesta rodada.

---

## Nota final

O maior ganho deste projeto não veio de uma tecnologia específica. Veio de
**transformar suposição em verificação**:

- medir antes de refatorar;
- testar dinheiro, data e regras na camada certa;
- separar estados;
- persistir semântica;
- instalar o artefato real;
- e relatar o que foi feito, o que foi verificado e o que ficou em aberto.

Se você levar apenas uma regra para o próximo projeto, leve esta: **antes de
dizer que funciona, produza a evidência que corresponde à afirmação.**
