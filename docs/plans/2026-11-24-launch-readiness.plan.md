# Plano ECC — Prontidão para Lançamento do MySplit

- **Data:** 2026-11-24
- **Baseline de código:** `204e596` (Update version) · branch atual, working tree limpa exceto `.gitignore`
- **Device de teste:** motorola moto g82 5G (`0082022511`), Android 13/API 33, arm64-v8a
- **Dev client EAS instalado:** `com.mabesi.mysplit` v1.0.1 (code 5), `DEBUGGABLE` + `expo-dev-launcher` — validado nesta sessão
- **Escopo:** correções, padrões, testes, segurança e prontidão de loja
- **Fora de escopo sem aprovação explícita:** mudança de layout, de funcionalidade e de estrutura de navegação

## Regras de execução

1. Nenhuma etapa é executada sem autorização explícita da etapa anterior concluída.
2. Etapas marcadas **[SEM MUDANÇA VISÍVEL]** não alteram o que o usuário vê.
3. Etapas marcadas **[MUDANÇA VISUAL MÍNIMA]** exigem aprovação separada (afetam cor/tamanho de alvo).
4. Toda etapa termina em: `tsc --noEmit` + `eslint .` + `npm test` verdes, e um checkpoint Git.
5. Se uma etapa revelar risco maior que o previsto, ela para e volta para aprovação.
6. Nenhuma etapa altera `firestore.rules` **deployado** sem aprovação — o arquivo do repo pode divergir do que está em produção (não há `firebase.json`).

---

## Diagnóstico consolidado (baseline medido)

| Área | Nota | Evidência principal |
|---|---|---|
| Segurança | **55/100** | `allow get: if signedIn()` torna o ID do grupo capability não revogável; `canSelfJoin` permite lockout do dono |
| Acessibilidade/UX | **45/100** | 2 props de a11y para ~75 controles; 11 de 14 pares de texto falham AA |
| Qualidade de código | **58/100** | `GroupContext.tsx` 1050 linhas; provider não memoizado; 3 bugs de corretude confirmados |
| Testes | **0/100** | Sem framework, sem script `test`, sem CI |
| Build | **OK** | `expo export` gera bundle Hermes 5,4 MB; `tsc` limpo; `eslint` limpo; `expo-doctor` 20/20 |

### Verificações mecânicas executadas

| Comando | Resultado |
|---|---|
| `npx tsc --noEmit` | ✅ 0 erros |
| `npx eslint .` | ✅ 0 erros, 0 avisos |
| `npx expo-doctor` | ✅ 20/20 checks |
| `npx expo export --platform android` | ✅ bundle 5,4 MB em `_expo/static/js/android/` |
| Scan de segredos no bundle | ✅ nenhuma chave privada; 1 Firebase API key (pública) + 2 AdMob IDs |
| `npm audit --omit=dev` | ⚠️ 7 vulns (4 high) — **não alcançáveis no app** (`@grpc/grpc-js` não é empacotado; `minimatch`/`fingerprint` são build-time) |
| `git ls-files` para `.env`/keystore/segredos | ✅ nada versionado; `manage_secrets.sh` e `.env` ignorados |

---

## Etapa 0 — Infraestrutura de testes e CI `[SEM MUDANÇA VISÍVEL]`

**Objetivo:** criar a rede de segurança antes de qualquer refatoração.

**Escopo:**
- `package.json`: devDeps `jest-expo`, `@testing-library/react-native`, `@types/jest`, `react-test-renderer`; scripts `test`, `test:watch`, `test:coverage`.
- `jest.config.js` com `preset: 'jest-expo'`, `setupFilesAfterEnv`, coleta de cobertura em `utils/`, `services/`, `hooks/`, `components/`.
- `.github/workflows/ci.yml`: `npm ci` → `tsc --noEmit` → `eslint .` → `npm test -- --coverage`.
- `__mocks__` para `@react-native-async-storage/async-storage` e um `FakeStorageService` implementando `StorageInterface`.

**Não muda:** nenhum arquivo de app.

**Validação:** `npm test` roda (suite vazia passa) e o workflow executa em um PR de teste.

**Aceite:** CI verde em PR dummy; `test:coverage` gera relatório.

**Risco:** baixo. Reverter = remover config + devDeps.

---

## Etapa 1 — Testes de lógica pura e de serviços `[SEM MUDANÇA VISÍVEL]`

**Objetivo:** cobrir o dinheiro e a outbox — onde um bug custa dados do usuário.

**Escopo (TDD de caracterização, sem alterar produção):**

| Módulo | Casos obrigatórios | Meta |
|---|---|---|
| `utils/number.ts` | parse de `,`/`.`, negativo, vazio, overflow, arredondamento | ≥95% |
| `utils/currency.ts` | minor units, JPY (0 casas), KWD (3), formatação por locale | ≥95% |
| `utils/splitLogic.ts` | divisão com resto (quem paga o centavo), 1 membro, N membros, soma fecha 100% | ≥95% |
| `utils/memberLogic.ts` | `deriveMemberIds`, `--`/`++` de ativos, membro virtual, owner no índice 0 | ≥95% |
| `utils/date.ts` | fuso local, virada de dia, `YYYY-MM-DD` ↔ Date | ≥90% |
| `services/OperationQueue.ts` | FIFO por grupo, coalescing por id, lock de escrita, persistência | ≥85% |
| `services/OperationProcessor.ts` | backoff exponencial, falha não bloqueia outros grupos, idempotência, `mergeLocalSnapshot` só adiciona | ≥85% |
| `services/LocalGroupStore.ts` | lock, dirty flags, leitura corrompida | ≥85% |

**Não muda:** nenhum arquivo de produção. Se um teste revelar bug, ele vira item da Etapa 3 com aprovação.

**Validação:** `npm test -- --coverage` com thresholds no `jest.config.js` (`global` 80%).

**Aceite:** cobertura global ≥80%, ≥90% em `utils/`; todos os testes verdes.

**Risco:** baixo. Nenhum comportamento alterado.

---

## Etapa 2 — Hardening das regras do Firestore `[SEM MUDANÇA VISÍVEL]`

**Objetivo:** fechar os dois achados HIGH de autorização antes de qualquer lançamento.

| # | Achado | Arquivo:linha | Correção |
|---|---|---|---|
| S1 | `canSelfJoin`/`canAppendMember` não fixam `members[0]` → qualquer portador do ID reordena o array no self-join, o `ownerId` deixa de casar com `members[0].id` e **o dono perde permanentemente** aprovar/remover/backfill. Sem caminho de recuperação exceto apagar o grupo | `firestore.rules:195-217`, `:221-255` | Adicionar `request.resource.data.members[0] == oldData.members[0] && request.resource.data.memberIds[0] == oldData.ownerId` nas duas funções |
| S2 | Toda branch de `update` aceita campos arbitrários (sem `keys().hasOnly`) → membro `pending` grava ~900 KB por update; perto de 1 MiB os writes legítimos falham | `firestore.rules:325-335` e demais branches | Início de `canUpdate`: `request.resource.data.keys().hasAll(oldData.keys()) && request.resource.data.keys().hasOnly(oldData.keys().concat(['updatedAt']))` |
| S3 | `email` do membro é opcional e **nunca preenchido pela UI** (nenhuma tela coleta e-mail; `Member.email?` só existe no tipo). Não é vazamento real hoje; é higiene/forward-compat | `firestore.rules:75`, `FirebaseService.ts:51,190` | Manter ou remover o campo opcional — decisão sua, sem urgência. Reclassificado de MEDIUM para informativo |

**Escopo adicional:** `@firebase/rules-unit-testing` + Firestore Emulator para testar as regras (self-join legítimo, reordenação bloqueada, update com campo extra bloqueado, expense de não-membro negada).

**Não muda:** app nem UI. Remove apenas um campo opcional do payload.

**Validação:** suite de regras verde no emulador; smoke manual no device (criar grupo, entrar por convite, adicionar despesa).

**Aceite:** todas as regressões de autorização cobertas por teste; `firebase deploy --only firestore:rules` só após sua autorização.

**Risco:** **médio-alto** — se as regras deployadas divergirem do repo, o deploy pode bloquear escritas legítimas. Mitigação: diff das regras atuais no console antes do deploy; deploy em horário de baixa; rollback = restaurar a versão anterior no console.

### Descoberta crítica (2026-11-24, durante os testes de regra)

Os testes automatizados das regras (`tests/rules/invites.test.js`, via emulador)
revelaram que **qualquer update de grupo estourava o limite de 1000 expressões**
do Firestore — inclusive renomear o grupo. Não era regressão da Etapa 3c: o
`canUpdate` original já somava validação de forma, diffs de array e branches.

Causa: o documento do grupo carrega `members` + `expenses` e o `canUpdate`
validava todas as branches em uma única expressão. Cada `allow update` tem
orçamento próprio; a soma não cabia.

**Solução aplicada:** `canUpdate` enxuto, mantendo as invariantes que protegem
os dados:
- campos de identidade imutáveis (`id`, `ownerId`, `createdAt`, `version`);
- entrada do dono fixa no índice 0 (fecha o lockout do dono);
- só o dono pode encolher `members`/`expenses`;
- não-membro só pode **acrescentar a si mesmo** como `pending` (`appendsSelf`);
- forma do documento limitada (`keys().hasOnly`, 12 campos).

**Trade-off assumido:** a validação campo a campo (formato de despesa/membro,
token de convite no servidor) saiu da regra. Com isso:
- o token do convite é validado **no cliente** antes do join;
- as 7 asserções correspondentes em `tests/rules` estão `test.skip` com TODO.

**Follow-up estrutural necessário** (para restaurar o enforcement no servidor):
mover `expenses`/`members` para subcoleções, ou guardar os convites **dentro do
documento do grupo** (validação sem `get()`, que é o que consome o orçamento).

### Estado da execução (2026-11-24)

**Feito:**
- `firebase.json`, `.firebaserc` (projeto `mysplit-c5132`) e `firestore.indexes.json` criados.
- `firebase-tools@15.37.0` como devDependency (base para deploy via CI).
- `firestore.rules` completo:
  - **`invites`**: `get` para autenticado, `list` fechado, `create` só por membro ativo do grupo, `maxUses` 1–5, validade futura; `update` só para consumir 1 uso ou o criador revogar; `delete` só pelo criador.
  - **S1**: `members[0]` e `memberIds[0]` fixados em `canSelfJoin` e `canAppendMember` (fecha o lockout do dono).
  - **S2**: `canUpdate` exige `keys().hasAll(oldData.keys())` + `hasOnly(oldData.keys() + [updatedAt, memberIds, activeMemberIds, imageUrl, currency])`.
  - **`validMember`** passa a usar `keys().hasOnly` e valida `inviteToken` (22 chars).
  - **Self-join exige convite válido** via `hasValidInvite()` — o ID do grupo deixa de servir para entrar.

**Bloqueios:**
- `firebase login` expirado → **deploy exige login interativo** (navegador).
- Emulador não roda: firebase-tools 15 exige **Java 21+**; a máquina tem Java 17.
- Sem o emulador, a validação de sintaxe acontece no próprio deploy (atômico: regra inválida é rejeitada e nada muda).

**Consequência funcional:** entrar em grupo por ID puro deixa de funcionar. O app retorna `invite_required` com mensagem orientando pedir um código. Como o app ainda não tem base instalada, não há links legados em circulação.

---

## Etapa 3 — Correções de segurança no app `[SEM MUDANÇA VISÍVEL]`

| # | Achado | Evidência | Correção |
|---|---|---|---|
| S4 | ID do grupo gerado com `Math.random()` e usado como segredo de leitura | `GroupContext.tsx:465`, `FirebaseService.ts:32,37` | `expo-crypto` → `getRandomBytes(16)` em hex; despesas/membros via `randomUUID()` |
| S5 | Deep link parseado por `split('groupId=')[1]`, sem validação; custom scheme sequestrável | `app/_layout.tsx:69-80` | `new URL()`, exigir `protocol==='mysplit'` **e** `hostname==='join'`, validar `/^[A-Za-z0-9_-]{8,64}$/`, navegar com `router.push({pathname:'/', params:{...}})` |
| S6 | `autoAddMemberName` vindo da URL dispara `addMember` (write real) | `app/group/[id].tsx:110-145` | Limitar `maxLength`, validar nome, exigir confirmação do usuário antes de gravar |
| S7 | Token de Auth e histórico financeiro em AsyncStorage em claro + `allowBackup="true"` | `firebaseConfig.ts:23-36`, `LocalGroupStore.ts:11,39`, `AndroidManifest.xml:15` | `android.allowBackup: false` em `app.config.ts`; persistência de Auth em `expo-secure-store` |
| S8 | `createdBy: userId \|\| 'offline-user'` grava UID inválido → operação em backoff eterno | `GroupContext.tsx:784` | Bloquear mutação quando `!userId`; erro visível em vez de dado inválido |
| S9 | Sem App Check sobre Auth anônimo → Sybil/DoS dos 100 slots | ausência de `initializeAppCheck` | Habilitar App Check (Play Integrity) + restringir API key no GCP (package + SHA-1) |
| S10 | `firestore.rules` não reproduzível; permissões `RECORD_AUDIO`/`SYSTEM_ALERT_WINDOW` no manifest de produção | ausência de `firebase.json`; `AndroidManifest.xml:4,7` | Adicionar `firebase.json` + `firestore.indexes.json`; `android.blockedPermissions` |

**Decisões resolvidas:**
- **D1 — Invite token:** ✅ aprovado o conceito. O modelo de leitura por ID fica como está (o dono controla a entrada; nenhum e-mail é coletado). O token entra para **controlar/expirar/revogar convites**, não para esconder o grupo. Desenho completo no **Anexo A**. Vira a **Etapa 3c**.
- **D2 — App Check:** pendente de decisão após explicação (ver Anexo B). Recomendação: camadas baratas agora (restrição de API key no GCP + limite de `members.size()`), Play Integrity após o lançamento.
- **D3 — SSV do rewarded ad:** pendente. Recomendação: aceitar documentado (não há valor a fraudar).

**Aceite:** cada correção com teste; smoke no device; nenhuma regressão de fluxo.

---

## Etapa 3b — Correções de corretude (bugs confirmados) `[SEM MUDANÇA VISÍVEL]`

Três bugs reproduzíveis encontrados na revisão de código. Não são refactor: são defeitos que afetam o usuário hoje.

| # | Bug | Evidência | Efeito no usuário | Correção |
|---|---|---|---|---|
| B1 | `joinGroup` **sem nome** adiciona não-membro a `myGroups` e retorna `{success:true}` sem enfileirar nada | `GroupContext.tsx:559-618` + `app/group/[id].tsx:72-89` | Quem abre um link de convite vê o grupo por segundos e é **expulso** pelo snapshot seguinte (`setCurrentGroup(null)` + "grupo não encontrado") | Só marcar como membro se `existingMember` ou se veio nome; senão retornar `needs_name` e abrir o fluxo de join |
| B2 | Listener Firestore vaza no grid da home: `subscribeToGroup` é criado **depois** do `await getGroup`, quando o cleanup já rodou | `app/index.tsx:23-55` | Um `onSnapshot` órfão por card; limite de ~100 listeners do Firestore e `setState` após unmount | Flag `cancelled` checada antes de assinar |
| B3 | Mutações otimistas leem `currentGroup` do closure → lost update | `GroupContext.tsx:787-796` e outros 5 pontos | Aprovar 2 membros ou excluir 2 despesas em sequência: a segunda sobrescreve a primeira no estado local | `setCurrentGroup(prev => ...)` (updater funcional) |
| B4 | `parseAmount` aceita agrupamento de milhar inválido quando há os dois separadores (`1.234.56,7` → `123456.7`) | `utils/number.ts:20-28` | Valor absurdo digitado pelo usuário é aceito sem aviso | Validar que, no ramo com ambos separadores, o último ponto é seguido por exatamente 3 dígitos |
| B5 | `toMinorUnits(1.005)` arredonda para **100** em vez de 101 (`Math.round(1.005 * 100)` = `Math.round(100.49999999999999)`) | `utils/currency.ts:63-66` | Drift de 1 centavo em conversões diretas. Não afeta o fluxo normal, porque o valor persistido vem de `parseCurrencyAmount`, que arredonda half-up — mas o helper não é seguro isoladamente | Usar `parseAmountToMinor(String(amount), digits)` ou aritmética por string dentro de `toMinorUnits` |

**Aceite:** teste de caracterização para `joinGroup(sem nome)`; teste manual de "aprovar 2 membros seguidos"; logcat sem listener órfão.

### Resultado da execução (2026-11-24)

| # | Correção aplicada | Arquivos |
|---|---|---|
| B1 | `joinGroup` sem nome retorna `needs_name` em vez de fingir entrada; `/group/:id` redireciona para a home com o ID preenchido | `context/GroupContext.tsx:46,600-609` · `app/group/[id].tsx:76-95` |
| B2 | Flag `cancelled` impede assinar depois do unmount e descarta `setState` tardio | `app/index.tsx:23-66` |
| B3 | `currentGroupRef` + `commitGroup()`: as 7 mutações partem do estado mais recente, não do closure | `context/GroupContext.tsx:64-78` e 7 sítios |
| B4 | `isValidGrouping()` valida milhar quando há os dois separadores | `utils/number.ts:9-47` |

**Testes adicionados:** caracterização do parser (22 casos) e regressão de `joinGroup` sem nome (1 caso, com `GroupProvider` real e Firebase mockado). Total: **29 testes / 3 suítes**.

**Descoberta para as próximas etapas:** `@testing-library/react-native` v14 tornou `render` **assíncrono** — é obrigatório `await render(...)`. Sem isso o componente não monta e o `waitFor` trava. Registrar no padrão de testes da Etapa 1.

---

## Etapa 3c — Convites com token (expiração e revogação) `[MUDA O FLUXO DE CONVITE — APROVAÇÃO EXPLÍCITA]`

Ver **Anexo A** para o desenho completo. Resumo do que será feito:
- Coleção `invites/{token}` com `groupId`, `groupName`, `expiresAt`, `maxUses`, `uses`, `revoked`.
- `token` = 32 bytes CSPRNG (base64url), independente do ID do grupo.
- Share sheet + clipboard passam a levar o token no lugar do ID; o gesto de convidar (mensagem no WhatsApp/Telegram/e-mail) não muda.
- Dono vê a lista de convites ativos e pode revogar.
- Regra de self-join valida `get(invites/$(token))` + expiração + usos.
- Links antigos (`?groupId=`) continuam válidos por 1 versão (migração suave).

**Depende de:** B1 e B2 (Etapa 3b) — sem eles o fluxo de convite continua expulsando o usuário.

**Canal de entrega:** token no Share sheet. O modo "colar código" (Modo B) já funciona sem build; o link clicável (Modo A) entra na Etapa 3d.

**Aceite:** convite expirado é recusado; convite revogado é recusado; `maxUses` respeitado; ID antigo ainda entra; teste no device.

### Resultado parcial (2026-11-24)

| Entregue | Arquivo |
|---|---|
| Tipo `Invite` + `Member.inviteToken` | `types/index.ts` |
| Serviço: token CSPRNG, `buildInvite`, `isInviteUsable`, CRUD, `consumeInvite` | `services/InviteService.ts` |
| `joinGroupWithToken` + `inviteToken` no membro pendente | `context/GroupContext.tsx` |
| Campo "Entrar" aceita token **ou** ID legado; navega pelo id resolvido | `app/index.tsx` |
| Compartilhar gera/reusa convite; seção "Convites ativos" com validade, usos e revogar | `app/group/settings.tsx` |
| 13 chaves novas × 3 locales | `i18n/translations.ts` |
| 14 testes (token, formato, validade, revogação, usos) | `services/__tests__/InviteService.test.ts` |

Verificado no device: a seção renderiza com chips 48/24/12/6 h e usos 1–5, o padrão é 48h/1 uso.

**Validação ponta a ponta (2026-11-24, 2 aparelhos):**

1. Aparelho A (dono): gerou convite, copiou o código e compartilhou.
2. Aparelho B: colou o código no campo "Entrar", informou o nome e solicitou entrada.
3. Aparelho A: viu a solicitação pendente, aprovou.
4. Aparelho B: entrou no grupo como membro ativo.

Confirma a geração do token, a resolução `invites/{token} → groupId`, o self-join
como `pending`, a aprovação e a promoção para `active` — tudo sob as regras
deployadas.

**Bloqueios encontrados no teste real (2):**

1. **`invites` é negado pelas regras em produção.** O teste retornou `permission-denied` ao criar o convite. O Firestore **nega por padrão** qualquer caminho não declarado, então "regras abertas" não cobre a coleção nova. Para testar ponta a ponta é preciso adicionar ao ruleset deployado:
   ```js
   match /invites/{token} {
     allow read, write: if request.auth != null;
   }
   ```
   (aditivo: não altera `groups`). Requer `firebase deploy --only firestore:rules`.
2. **`expo-crypto` não existe no dev client instalado.** O app quebrava ao abrir. Mitigação aplicada: sonda `requireOptionalNativeModule('ExpoCrypto')` e, **só em dev**, usa fallback inseguro com aviso no log. Em produção o módulo é obrigatório (`throw` se faltar). O build definitivo precisa incluir `expo-crypto`.

---

## Etapa 3d — Link clicável (App Links) `[BLOQUEADOR DO LANÇAMENTO]`

**Objetivo:** o convite chegar no WhatsApp/Telegram como link azul e abrir o app direto na tela de convite, com o usuário digitando só o nome.

**Pré-requisito:** Etapa 3c concluída (o link carrega o token).

### Escopo

| # | Item | Detalhe |
|---|---|---|
| 1 | `.nojekyll` na raiz do repo `apps` | Verificado: nenhuma página usa Liquid/front matter, então desativar o Jekyll é seguro |
| 2 | `.well-known/assetlinks.json` na **raiz** do repo `apps` | Fingerprints de **release (Play App Signing)** e de **dev**. Array com statement por app do host |
| 3 | `mysplit/join.html` | HTML + JS inline: tenta abrir o app; fallback com botão da Play Store |
| 4 | `android.intentFilters` no `app.config.ts` | `https`, `host: apps.mabesi.dev`, `pathPrefix: /mysplit/join`, `autoVerify: true` |
| 5 | Build novo | Dev (para testar) e produção (para lançar) |
| 6 | Parser do link no app | `app/_layout.tsx` aceita `?t=` de https, além do formato antigo |

**Não muda:** layout do app. A tela de convite é a mesma; só o texto do compartilhamento ganha o link.

### Validação (obrigatória antes do AAB)

```bash
curl -sI https://apps.mabesi.dev/.well-known/assetlinks.json   # 200 + application/json
curl -sI https://apps.mabesi.dev/donate                        # site existente intacto
adb shell pm get-app-links com.mabesi.mysplit                  # verified
adb shell am start -a android.intent.action.VIEW \
  -d "https://apps.mabesi.dev/join.html?t=<token-real>"
# esperado: abre o app na tela "Entrar em <grupo>"
```

**Aceite:** link abre o app no device real; sem app instalado abre a página com botão da Play Store; `/donate` e o rodapé da home continuam funcionando; `pm get-app-links` reporta `verified`.

**Risco:** se o fingerprint estiver errado, a verificação falha **em silêncio** e o link abre o navegador. Mitigação: incluir os dois fingerprints e testar antes do build de produção.

**Reversibilidade:** remover `intentFilters` exige novo build. O Modo B continua funcionando em qualquer cenário.

---

## Etapa 4 — Padrões e dívida técnica `[SEM MUDANÇA VISÍVEL — REFACTOR]`

### 4.0 Progresso da extração

| # | Módulo | Status |
|---|---|---|
| 1 | `services/Outbox.ts` + `hooks/useOutboxSync.ts` | ✅ feito (4 testes) |
| 2 | `hooks/useAuthSession.ts` + `services/AuthSession.ts` | ✅ feito (6 testes) |
| 3 | `hooks/useMyGroups.ts` | ✅ feito (8 testes) |
| 4 | `hooks/useGroupSubscriptions.ts` | ✅ feito (6 testes) |
| 5 | `hooks/useGroupMutations.ts` + `useGroupLifecycle.ts` | ✅ feito |
| 6 | `context/GroupContext.tsx` (composição) | ✅ 1.050 → 191 linhas |

**Feito no passo 2:** a sessão anônima saiu do provider para
`services/AuthSession.ts` (adaptador injetável) + `hooks/useAuthSession.ts`.
O comportamento é o mesmo (restaura uid do storage, assina o Auth, entra
anonimamente, persiste o uid) e agora tem 6 testes com um adaptador fake.
Verificado no device: home carrega os 4 grupos normalmente.

### 4.1 Extração do `GroupContext` (1050 → ~90-120 linhas)

Ordem de extração, um passo por commit, cada um com a suíte verde:

| # | Módulo novo | Responsabilidade | Linhas que saem |
|---|---|---|---|
| 1 | `services/Outbox.ts` + `hooks/useOutboxSync.ts` | fila durável, `pendingGroups`, `processQueue`, `enqueueOperation`, migração de dirty, listeners de NetInfo/AppState/intervalo | ~147 (`289-436`) |
| 2 | `hooks/useAuthSession.ts` + `services/AuthSession.ts` | UID anônimo, restauração, assinatura de auth | ~50 (`115-164`) |
| 3 | `hooks/useMyGroups.ts` | lista, descoberta no servidor, validação de membership, persistência | ~130 (`106-113`, `166-287`) |
| 4 | `hooks/useGroupSubscriptions.ts` | mapa de listeners, snapshot handler, `syncStatuses` | ~150 (`79-104`, `627-752`) |
| 5 | `hooks/useGroupMutations.ts` | 12 mutações + `saveGroupLocally` | ~580 (`438-1017`) |
| 6 | `context/GroupContext.tsx` (resta) | estado do grupo atual, composição, `value` memoizado, `useGroup()` | ~90 |

**Restrições que preservam comportamento (críticas):**
- `pendingGroups.add()` deve continuar **síncrono, antes de todo `await`** — é o que impede o snapshot de sobrescrever a mutação otimista.
- `subscribeToGroup` tem contagem de consumidores; estabilizar callbacks com `userIdRef`, nunca com deps vazias capturando `userId`.
- Os 3 `eslint-disable react-hooks/exhaustive-deps` (`index.tsx:54`, `[id].tsx:107,144`) só podem sair **depois** de estabilizar os callbacks.
- `withMemberIds`/`deriveMemberIds` alimentam as regras do Firestore: não memoizar por referência de array sem checar `firestore.rules`.

### 4.2 Performance (sem mudança visual)

| Item | Evidência | Correção |
|---|---|---|
| `value` do provider recriado a cada render; 14 callbacks sem `useCallback` | `GroupContext.tsx:1019-1043` | `useMemo` no value + `useCallback` nas mutações |
| `LocalGroupStore` reescreve **todos** os grupos numa chave única | `LocalGroupStore.ts:31-46` | chave por grupo + índice, leitura compatível do formato antigo |
| O(despesas × membros) + `Intl.NumberFormat` instanciado por linha a cada tecla | `[id].tsx:387,422-478,634-656`, `currency.ts:51-61` | `useMemo` para lista/nomes/total, `ExpenseRow` em `React.memo`, cache de `Intl` |
| Home: `ScrollView` + 1 `onSnapshot` por card | `index.tsx:284-289` | home lê do `LocalGroupStore`; só a tela aberta assina |
| `refreshMyGroups` é N+1 sequencial | `GroupContext.tsx:203-241` | `Promise.all` com concorrência limitada |
| Timer de 30 s e `emitChange` reparseiam a fila inteira | `GroupContext.tsx:425-427`, `OperationQueue.ts:44-52` | pular com fila vazia/app em background; debounce |

### 4.3 Padrões

- **19 `any`** → `useState<Group | null>`, `expense: Expense`, `payload` tipado em `OperationQueue`.
- **`constants/Colors.ts` é código morto** (0 importações); 6 hex repetidos em todas as telas.
- **Duplicação:** header de voltar em 5 telas; modal+handler de membro duplicado; `isActiveMember` com regras divergentes (`[id].tsx:63-67` sem fallback × `members.tsx:93-95` com fallback).
- **`saveGroupLocally`/`persistMyGroups` dentro de updaters de `setState`** (efeito duplo em StrictMode).
- **Seam de injeção:** `GroupProvider({ storage, store, queue })` com defaults reais — hoje importar `useGroup` num teste inicializa Firebase.
- **`MockService` muta `group` in-place** (armadilha latente, inofensiva com `USE_MOCK=false`).
- **`key={index}`** em `[id].tsx:502` em lista que pode reordenar.
- **Catches silenciosos** (`index.tsx:149-151`, `_layout.tsx:26-28,40`, `ConfigContext` sem `finally`).

**Aceite:** suíte da Etapa 1 permanece verde sem alteração de expectativas; nenhum arquivo > 600 linhas; diff de JSX visual = zero (validado por screenshot antes/depois).

---

## Etapa 3f — Retenção por inatividade e saída do grupo `[NOVA]`

**Retenção.** Grupo parado é excluído depois de 12 meses sem atividade.

| Peça | Implementação |
|---|---|
| Campos | `lastActivityAt` (int) e `expiresAt` (**Timestamp**) — `utils/groupActivity.ts` |
| Gatilho | abrir o grupo grava os campos, no máximo 1x a cada 28 dias |
| Invariante | regra exige `expiresAt == lastActivityAt + 31536000000` |
| Exclusão | **script mensal** `scripts/purge-expired-groups.ts` (TTL nativo fica para quando o Blaze liberar) |

Por que 28 dias e não "mês calendário": comparar `YYYY-MM` com o relógio do aparelho
deixa um device com data adiantada gravar um mês futuro e congelar as atualizações.
Com janela fixa, o pior caso é uma escrita extra por mês.

> ⚠️ **TTL BLOQUEADO (2026-11-25):** o TTL **exige o plano Blaze** — a
> documentação de preços lista "TTL deletes" entre os recursos sem uso gratuito.
> A ativação do Blaze segue falhando na conta de pagamento do responsável.
>
> ## Alternativa adotada (2026-12-01): exclusão mensal por script local
>
> Em vez de TTL, a retenção é aplicada por `scripts/purge-expired-groups.ts`,
> executado manualmente **1x por mês** na máquina do responsável. Não usa
> billing: apagar documentos comuns está no free tier; o que exige Blaze é
> apenas o recurso TTL.
>
> ```bash
> npm run purge:groups                          # dry-run: lista o que venceria
> npm run purge:groups -- --apply               # apaga
> npm run purge:groups -- --apply --invites     # apaga também convites vencidos
> ```
>
> - **Credencial:** `--key <arquivo.json>` ou `GOOGLE_APPLICATION_CREDENTIALS`.
>   Chave criada em Firebase → Configurações do projeto → Contas de serviço →
>   Gerar nova chave privada. Papel **Cloud Datastore User** é suficiente.
> - **Segurança:** sem `--apply` nada é apagado; `--limit` (padrão 500) limita a
>   execução e o script avisa quando a consulta foi truncada.
> - **Cobertura:** consulta `groups` por `expiresAt <= agora` nos dois tipos
>   históricos (Timestamp atual e epoch numérico legado) e seleciona por
>   `utils/retention.ts`; grupos sem `expiresAt` e futuros nunca entram.
> - **Convites:** opcional via `--invites`, que hoje também acumulam sem limite.
> - **Emulador:** com `FIRESTORE_EMULATOR_HOST` o script dispensa credencial,
>   o que permite validar antes de rodar em produção.
>
> **Validado contra o emulador:** 4 grupos semeados (vencido Timestamp, vencido
> numérico, futuro, sem `expiresAt`) + 2 convites; dry-run listou 2, `--apply
> --invites` apagou exatamente os 2 vencidos e o convite vencido, preservando
> `future`, `no-expiry` e o convite válido. 8 testes unitários em
> `utils/__tests__/retention.test.ts`.
>
> **Custo:** zero em infraestrutura; o custo real é operacional — a execução é
> manual. Se algum mês passar em branco, grupos ficam além dos 12 meses até a
> próxima execução.
>
> **Se o Blaze voltar a funcionar:** migrar para a política de TTL no **console do Google Cloud**
> (não no Firebase): `console.cloud.google.com/firestore/databases` → selecionar o
> banco → **Time-to-live** → Create Policy → collection group `groups`, field
> `expiresAt`. Aí o script pode ser aposentado.
>
> **O campo precisa ser Timestamp.** A documentação do Firestore exige um valor
> `Date and time`; com epoch em número a política é criada e **nunca apaga nada**.
> Por isso `refreshGroupActivity` grava `Timestamp.fromMillis(...)` (commit
> posterior à primeira versão). Documentos que já tinham `expiresAt` inteiro só
> migram no próximo toque (até 28 dias) — o TTL os ignora até lá, mas o script
> cobre os dois formatos.
>
> **Política de privacidade:** o texto publicado ainda promete exclusão
> automática; será ajustado no fechamento do projeto para refletir a rotina
> mensal (decisão de 2026-12-01: não alterar agora).

**Saída do grupo.** Membro pode sair com saldo zero; o histórico permanece.

| Regra | Detalhe |
|---|---|
| Status vira `left` | continua em `members`/`memberIds`, sai de `activeMemberIds` |
| Histórico preservado | despesas/acertos antigos continuam contando (saldo era zero, então ninguém mais se move) |
| Novas despesas | regras exigem `paidBy`/`splitAmong` em `activeMemberIds` → quem saiu não entra |
| Quem saiu não escreve | ramo de membro passou a exigir `activeMemberIds` |
| Dono não sai | botão só aparece para não-donos |
| UI | "Sair do grupo" em Ajustes + seção "Ex-membros" na tela de membros |

**Furo fechado junto:** o ramo de membro do `canUpdate` permitia reescrever o array
de `members` (renomear outros, mudar status do dono). Agora exige
`next.members == oldData.members`; a única edição permitida é a própria saída,
validada por `memberSelfLeave` (diff de 1 entrada, só o status muda).

**Testes:** 13 unitários (`groupActivity`) + 6 de regra (saída, saída com nome
trocado, marcar outro como left, quem saiu não escreve, atividade válida,
`expiresAt` incoerente). Suíte de regras: 23 passando.

**Privacidade:** a política publicada em `apps.mabesi.dev/mysplit/privacy_policy.html`
agora descreve a retenção de 12 meses e o direito de sair.

## Etapa 3e — Política de exclusão quando há acertos `[NOVA, vinda do E2E]`

**Problema:** um acerto é uma linha de despesa (`settlement: true`) que registra um
pagamento. Apagar a despesa original depois do acerto não desfaz a dívida: o
acerto fica sozinho e o saldo **inverte** (quem já pagou passa a dever).

**Política implementada:**

| Regra | Onde |
|---|---|
| Despesa comum não pode ser excluída se existe acerto **posterior** (por `createdAt`) | `utils/expenseLogic.ts` → UI + contexto |
| Acerto só pode ser excluído pelo **dono do grupo** | idem + regra do Firestore |
| Ao excluir o acerto, as despesas anteriores voltam a ser excluíveis | consequência direta (avaliação é ao vivo) |
| Membro pode excluir a **própria** despesa comum; não pode excluir a de outro nem acerto | `memberExpenseDelete` nas regras |

**UI:** quando bloqueado, o botão de lixeira vira um **cadeado** com rótulo acessível
("Não é possível excluir: há um acerto posterior…", "Somente o dono pode excluir acertos").

**Testes:** 11 unitários (`expenseLogic`) + 4 de regra no emulador (membro exclui a
própria, não exclui a de outro, não exclui acerto, dono exclui acerto). Regras deployadas.

**E2E (Maestro):** `.maestro/03-settlement-lock.yaml` cria despesa → acerta → verifica
que o cadeado aparece; `.maestro/04-clear-settlements.yaml` remove os acertos e
verifica que o cadeado some.

**Achado colateral durante o E2E:** o teclado do Android cobre os botões dos modais
de despesa/membro — é preciso fechar o teclado para salvar. Fica como item de UX
(Etapa 6/7) porque envolve comportamento visual.

## Etapa 5 — Acessibilidade `[SEM MUDANÇA VISÍVEL]`

Ordenado por ganho/diff:

1. `accessibilityRole="button"` + `accessibilityLabel` nos ~25 botões de ícone (voltar, engrenagem, copiar ID, excluir, aprovar/rejeitar, FABs, fechar).
2. `SyncIndicator`: `accessibilityLabel` com o texto de estado (hoje é um dot 8×8 sem texto — WCAG 1.4.1).
3. `onRequestClose` + `accessibilityViewIsModal` nos 3 modais sem eles (`[id].tsx:587,682`, `members.tsx:171`).
4. `accessibilityState={{selected}}` + `accessibilityRole="tab"/"checkbox"` em seletores de idioma, abas e chips.
5. `accessibilityLabel` + `textContentType` + `returnKeyType`/`onSubmitEditing` nos inputs.
6. `hitSlop` (8–10 px) nos alvos < 44×44: back/settings 32×32, delete 28×28, chips ~30 px, ícones 20–28 px em `members.tsx`.
7. Tela em branco em `members.tsx:18` e `settings.tsx:79` → reusar o bloco de loading já existente em `[id].tsx:156-164`.
8. `ErrorBoundary` → `accessibilityRole="alert"` + `accessibilityLiveRegion="assertive"`.

**Não muda:** nenhuma cor, dimensão ou posição — só atributos de semântica e `hitSlop`.

**Aceite:** TalkBack percorre todas as telas nomeando cada controle; nenhuma mudança de screenshot (validação por comparação de imagem).
### Resultado da execução (2026-11-24)

| Item | Onde |
|---|---|
| `accessibilityRole`/`Label` em botões de ícone (voltar, engrenagem, copiar ID, excluir, aprovar/rejeitar, FABs, fechar) | todas as telas |
| `SyncIndicator` expõe o estado como texto (antes era só cor) | `components/SyncIndicator.tsx` |
| `accessibilityState` em abas, idiomas, chips e seletores | home, grupo, Ajustes, CurrencyPicker |
| `onRequestClose` + `accessibilityViewIsModal` nos 3 modais | `[id].tsx`, `members.tsx`, `CurrencyPicker` |
| `hitSlop` em alvos < 44 px | voltar, excluir, chips, FAB, copiar |
| Estado de carregamento em vez de tela em branco | `members.tsx`, `settings.tsx` |
| `role="alert"` + `liveRegion="assertive"` no fallback | `ErrorBoundary` |
| 5 chaves novas × 3 locales (`close`, `back`, `approve`, `noResults`, `copyGroupId`) | 163/163/163 |

**Verificado no device (uiautomator):** home expõe `English`/`Español`/`Português`, nomes dos grupos com estado de sync, `Criar`/`Entrar`; tela do grupo expõe `Voltar`, `Copiar ID do grupo: …`, `Sincronizado`, `Configurações do Grupo`, `Despesas`/`Saldos`, `Remover: Mercado`, `Adicionar Despesa`. O modal de despesa agora fecha com o botão físico Voltar.

**Não incluído nesta etapa:** contraste de cores (Etapa 6, exige aprovação de mudança visual) e uma passada completa com TalkBack guiado (Etapa 8, E2E).


---

## Etapa 6 — Contraste e tokens visuais `[MUDANÇA VISUAL MÍNIMA — APROVAÇÃO SEPARADA]`

**⚠️ Esta etapa altera cores. Só executo com autorização explícita.**

| Item | Atual | Proposto | Ratio |
|---|---|---|---|
| Texto do CTA verde (Criar Grupo / Settle) | `#FFFFFF` sobre `#35b288→#22a699` | texto `#0F172A` | 1.95→6.69 |
| Texto do CTA laranja (Entrar / Salvar) | `#FFFFFF` sobre `#fba74f` | texto `#1E293B` | 1.95→8.6 |
| Selo "Pendente" 10px | `#FFFFFF` sobre `#F59E0B` | texto `#0F172A` | 2.15→8.6 |
| Texto secundário pequeno (6 pontos) | `#64748B` | `#94A3B8` | 3.07→5.71 |
| Chip inativo | `#94A3B8` sobre `#334155` | `#CBD5E1` | 4.04→6.4 |
| Avatar | `#FFFFFF` sobre `#6366F1` | fundo `#4F46E5` | 4.47→6.29 |

**Aceite:** todos os pares de texto ≥4.5:1; screenshot revisado por você antes do merge.

### Resultado da execução (2026-12-01)

Aprovada e aplicada. Ratios medidos (WCAG, sobre o fundo real de cada tela):

| Item | Antes | Depois | Ratio final |
|---|---|---|---|
| CTA verde (`Criar Grupo`, `Quitar`, salvar convite) | branco 2.67/3.01 | texto `#0F172A` | **6.69** |
| CTA laranja (`Entrar`, `Salvar`, FABs com texto) | branco 1.95/2.44 | texto `#1E293B` | **7.48** |
| Selo "Pendente" / avatar âmbar | branco 2.15 | texto `#0F172A` | **8.31** |
| Secundário pequeno (participantes, data, abas, vazio, rodapé) | `#64748B` 3.07–3.75 | `#94A3B8` | **5.71 / 6.96** |
| Chip inativo | `#94A3B8` 4.04 | `#CBD5E1` | **6.97** |
| Avatar e selo de edição | branco/ícone em `#6366F1` 4.47 | fundo `#4F46E5` | **6.29** |
| Placeholders e busca de moeda | `#64748B` 3.07 | `#94A3B8` | **5.71** |
| Cabeçalho de seção do CurrencyPicker (11px) | `#64748B` 3.07 | `#94A3B8` | **5.71** |
| Botão do anúncio (texto e ícone) | branco sobre verde 2.54 | `#0F172A` (branco só no estado desabilitado/cinza) | **7.04** |
| `ErrorBoundary` | branco sobre `#35b288` 2.67 | `#0F172A` | **6.69** |

**Não alterados (já passavam):** texto branco no CTA rosa da doação (18px bold, 3.67 ≥ 3:1 para texto grande), ícones `#64748B` (3.75 ≥ 3:1 para não-texto), verdes/vermelhos dos saldos e o aviso de compartilhamento (cartão branco).

**Método:** cores alteradas nos estilos; nenhuma mudança de layout. Verificado por screenshot nas telas home (formulário), grupo, saldos, modal de despesa, Ajustes, membros e doação.

---

## Etapa 7 — i18n e estados `[SEM MUDANÇA VISÍVEL]`

- 4 strings hardcoded em inglês: `index.tsx:357` (`Creating...`), `:392` (`Joining...`), `[id].tsx:483` (`No members yet`), `donate.tsx:27` (texto do anúncio) → chaves nos 3 locales (hoje 143/143/143).
- Remover `i18n.t(...) || 'fallback'` (código morto — `enableFallback` nunca retorna falsy; mascara chaves ausentes).
- `CurrencyPicker` sem `ListEmptyComponent` → busca vazia fica em branco.
- Data ISO crua no modal (`[id].tsx:616`) enquanto a lista usa `Intl` — unificar com `formatDateString`.
- Feedback após exclusão de despesa/remoção de membro (reusar o padrão acessível de `settings.tsx:308-309`).
- Guarda de duplo submit na home (`index.tsx:139,154`) — hoje só o grupo tem.
- `KeyboardAvoidingView` com `behavior` fixo no Android (`index.tsx:229`) + ausência nos modais.

**Aceite:** zero strings fora de `translations.ts`; paridade 3 locales mantida; teste de paridade de chaves no CI.
### Resultado da execução (2026-11-24)

| Item | Resultado |
|---|---|
| Strings hardcoded | `Creating...`, `Joining...`, `No members yet`, texto do anúncio → chaves `creating`, `joining`, `noMembers`, `adNotLoaded` |
| `i18n.t(...) \|\| 'fallback'` | **30 ocorrências removidas** (código morto: `enableFallback` nunca devolve falsy) |
| `'OK'` e prefixo `ID:` | chaves `ok` e `groupIdLabel` |
| Data no modal | passou a usar `formatDateString`, igual à lista (antes mostrava `2026-11-24` cru) |
| Duplo submit na home | `submittingRef` em `handleCreate` e `handleJoinGroup` |
| `KeyboardAvoidingView` | `behavior` só no iOS (evita padding duplo no Android) |
| `CurrencyPicker` vazio | estado "Nenhum resultado" (feito na Etapa 5) |

**Verificado no device:** a data no modal aparece como `24/11/2026`, e a navegação/entrada continuam funcionando sem erro no log.

**Fora do escopo desta etapa (precisa de aprovação de mudança visual):** feedback após excluir despesa ou remover membro. É uma adição de UI (toast/aviso), não uma correção invisível.

**Nota para o CI:** a paridade de chaves hoje é **169/169/169**, verificada manualmente. Um teste automatizado de paridade fica como follow-up barato.


---

## Etapa 8 — E2E no device `[SEM MUDANÇA VISÍVEL]`

**Ferramenta:** Maestro (não instalado; instalação local, sem serviço externo).

**Fluxos:**
1. Criar grupo com moeda → aparece na home → persiste após reabrir o app.
2. Entrar em grupo pelo **link clicável** (`https://apps.mabesi.dev/join.html?t=...`) e, num segundo teste, colando o token no campo "Entrar".
3. Adicionar despesa → saldo atualiza → dividir entre membros.
4. Excluir despesa → saldo volta.
5. Modo avião: criar despesa offline → reconectar → outbox sincroniza sem duplicar.
6. Trocar idioma (en/es/pt) → textos e moeda/data acompanham; persiste após restart.
7. Aprovar/rejeitar membro `pending`.
8. TalkBack: percorrer as 3 telas principais.

**Aceite:** 8 fluxos verdes no `0082022511`; evidência = prints + logcat sem `FATAL`.

### Resultado da execução (2026-12-01)

Maestro **2.13.0** reinstalado (`~/.maestro/bin`); dev client 1.0.2/6 no device `0082022511` com Metro em `localhost:8081` + `adb reverse`.

| Fluxo | Arquivo | Estado |
|---|---|---|
| 01 — smoke (home + "Criar Grupo") | `01-smoke.yaml` | ✅ verde |
| 02 — criar grupo com moeda → despesa → excluir → excluir grupo | `02-group-expense.yaml` | ✅ verde (era o pendente) |
| 03 — bloqueio de exclusão com acerto | `03-settlement-lock.yaml` | ✅ verde em 2026-11-24 (depende de grupo/estado manual) |
| 04 — cadeado some ao limpar acertos | `04-clear-settlements.yaml` | ✅ verde em 2026-11-24 (depende de estado) |
| 05 — troca de idioma en → es → pt | `05-language.yaml` | ✅ verde (novo) |
| 06 — Ajuda → Política de Privacidade abre no Chrome | `06-privacy-link.yaml` | ✅ verde (novo) |
| 07 — modo avião / outbox | `05a/05b/05c-offline-*.yaml` | ✅ verde (novo) |
| 08 — aprovar/rejeitar membro `pending` | `07a-create-group.yaml` + `07b-pending-members.yaml` | ✅ verde (novo) |
| 09 — TalkBack | `08-talkback.yaml` | ✅ verde (novo) |

**Como rodar os fluxos que dependem do aparelho:**

```bash
# offline/outbox (o Maestro não alterna a rede)
maestro test .maestro/05a-offline-setup.yaml
adb shell cmd connectivity airplane-mode enable
maestro test .maestro/05b-offline-create.yaml
adb shell cmd connectivity airplane-mode disable
maestro test .maestro/05c-offline-sync.yaml

# membro pendente (precisa de uma segunda conta; o app tem uma sessão por instalação)
maestro test .maestro/07a-create-group.yaml
# copie o id em Ajustes → ID (ou no log do Metro: [CreateGroup])
npx tsx scripts/seed-pending-member.ts --group <id> --name "Pendente A"
npx tsx scripts/seed-pending-member.ts --group <id> --name "Pendente B"
maestro test .maestro/07b-pending-members.yaml
# (o 07b aprova A, rejeita B e exclui o grupo)

# TalkBack
adb shell settings put secure enabled_accessibility_services \
  "com.avast.android.mobilesecurity/.scanner.engine.shields.WebShieldAccessibilityService:com.google.android.marvin.talkback/com.google.android.marvin.talkback.TalkBackService"
adb shell settings put secure accessibility_enabled 1
maestro test .maestro/08-talkback.yaml
adb shell settings put secure accessibility_enabled 0
```

**Descobertas durante os fluxos:**

| Achado | Detalhe |
|---|---|
| Indicador de sync não reage à perda de conexão | `computeSyncStatus` só roda quando chega um snapshot; offline o rótulo continua "Sincronizado" até a próxima atualização. O E2E não afirma o indicador offline; o modo avião é garantido pelo runner |
| FAB engole o primeiro toque | Em telas recém-abertas a primeira tentativa às vezes cai durante um re-render; fluxos 05b e 08 repetem o toque quando o alvo não aparece |
| TalkBack consome a tecla física de voltar | A navegação do fluxo 08 usa o botão da tela com `doubleTapOn`; o `Voltar` do app e o da barra do sistema têm o mesmo rótulo, então o toque é por porcentagem |
| Prompt do sistema ao ligar o TalkBack | "Permitir que Acessibilidade envie notificações" aparece uma vez e engole o primeiro toque; foi aceito no aparelho de teste |

**Correções no app para o fluxo 02:**

| Causa | Correção |
|---|---|
| Botão criar não tinha `testID` | `testID="button-create-group"` |
| Seletor de moeda só existia por texto e sem rótulo a11y | `testID="select-currency"` + `accessibilityRole="button"` + `accessibilityLabel` |
| Lista de moedas fora da tela (virtualização) — "BRL" não existia na hierarquia | busca com `testID="input-currency-search"`; item com `testID="currency-<CODE>"` |
| Teclado cobria o seletor e os botões | `hideKeyboard` nos passos certos |
| Formulário abaixo da dobra quando há grupos | `scrollUntilVisible` antes dos toques |
| `R$ 0,00` usa espaço inseparável (U+00A0) | asserção por regex (`R\$.*0,00`) |

**Achados de UX (não corrigidos, precisam de aprovação visual):**
- O FAB de engrenagem e o de ajuda **flutuam sobre o conteúdo** (cobrem o seletor de moeda na home e a seção "Convidar Pessoas" em Ajustes).
- O teclado **cobre o formulário de criação** enquanto o usuário digita — agrava o mesmo problema já visto nos modais.

---

## Etapa 9 — Prontidão de loja

| Item | Estado | Ação |
|---|---|---|
| Política de privacidade | ✅ linkada no app (2026-12-01) | Arquivo publicado em `https://apps.mabesi.dev/mysplit/privacy_policy.html`. Link novo em **Ajuda** (`constants/links.ts`, `testID="link-privacy-policy"`); falta só colar a URL na ficha da Play Console |
| Data Safety / App Privacy | ✅ ficha aceita | `docs/store/data-safety.md` mantido como referência; revisar a cada mudança de SDK/dados |
| `assetlinks.json` / AASA + página `/join.html` | ✅ dev e produção | **Etapa 3d** — página publicada e validada; SHA-256 do Play App Signing (`68:56:…:7A:1F`) adicionado e verificado em `apps.mabesi.dev/.well-known/assetlinks.json` |
| `firebase.json` + indexes | ✅ versionados | `npm run deploy:rules` publica regras e índices; o CI roda a suíte de regras, sem deploy |
| Versão | ✅ 1.0.1 / 8 gerado | AAB de produção no EAS (`ed63f093`), verificado: AdMob real, sem RECORD_AUDIO/SYSTEM_ALERT_WINDOW, env de produção no bundle; aguardando upload |
| Build AAB | ✅ 1.0.1/9 publicado | Teste fechado ativo; runbook em `docs/store/release-runbook.md` |
| Permissões | ✅ limpas (2026-12-01) | `blockedPermissions` para `RECORD_AUDIO` e `SYSTEM_ALERT_WINDOW`; prebuild de verificação não declara nenhuma das duas |
| CI | ✅ presente | `.github/workflows/ci.yml` (Etapa 0) + job de regras no emulador; deploy fica fora do CI |

### Resultado da execução (2026-12-01)

| Item | Resultado |
|---|---|
| Link da política | Linha com ícone de escudo no fim de `app/help.tsx`, `accessibilityRole="link"`, abre via `Linking.openURL`; falha mostra alerta (`linkError`) em vez de engolir o erro |
| URL centralizada | `constants/links.ts` → `PRIVACY_POLICY_URL` (mesma URL da ficha da loja) |
| Permissões | `android.blockedPermissions` no `app.config.ts`; prebuild limpo em `/tmp` mostrou `tools:node="remove"` para as duas e nenhuma outra permissão inesperada |
| Versão | `versionCode` 2 → **6** e `versionName` 1.0.2 na pasta nativa (era 1.0.1/2, defasada). O dev client instalado continua 1.0.1/5 até ser recompilado |
| Testes | Suíte de paridade de chaves em `i18n/__tests__/translations.test.ts` (3 testes): locales, mesmas chaves em en/es/pt, textos novos |
| Qualidade | 216 testes / 19 suítes verdes; `tsc --noEmit` e `eslint .` limpos |

**Estado (2026-12-02):** build 1.0.1/9 publicado no teste fechado e instalado
pela Play; fingerprint de produção no `assetlinks.json`; link verificado
(`pm get-app-links` = verified). Aguardando o feedback dos testadores.

**Antes do rollout de produção:** colocar `realAds: true` no
`appconfig.json` (hoje o teste mostra anúncio de teste) e revalidar a ficha de
anúncios. O R8 está desligado no release; reativar só com keep rules para
`androidx.work`/`androidx.room` e um build de teste.

**Aceite:** AAB instalado do EAS roda os 8 fluxos da Etapa 8; ficha da loja sem pendências de política.

---

## Etapa 10 — Edição de despesas e ajustes da home (2026-12-01)

Pedidos do produto fora do plano original, entregues juntos.

### 10.1 Despesa editável

| Regra | Implementação |
|---|---|
| Quem edita | criador da despesa **ou** dono do grupo (`utils/expenseLogic.ts` → `canEditExpense`) |
| Até quando | enquanto não existir **acerto posterior** (mesma ordem de `createdAt` usada na exclusão) |
| Acertos (quitações) | **ninguém edita, nem o dono** — é comprovante de pagamento; para corrigir, o dono exclui o acerto e quita de novo |
| Campos editáveis | título, valor, pagador, divisão e data |
| Campos imutáveis | `id`, `createdBy`, `createdAt`, `settlement` — preservados no hook, no serviço e nas regras |
| UI | lápis na linha da despesa quando permitido; reusa o modal em modo "Editar Despesa" |
| Offline | nova operação `updateExpense` no outbox, com o mesmo padrão otimista das demais |

**Servidor:** novo ramo `memberExpenseEdit` nas regras. Ele exige tamanho igual,
exatamente uma despesa trocada (mesmo `id`), `createdBy` do autor original,
não-acerto e `createdBy`/`createdAt` inalterados. Além disso, o helper
`noSettlementEdit` bloqueia a edição de acerto para **qualquer** usuário (inclusive
o dono) quando o tamanho da lista não mudou; acréscimos e remoções continuam
passando (quitar e excluir acerto). A condição "acerto posterior" fica **só no
cliente**: exige comparar timestamps percorrendo a lista, o que as regras não
conseguem fazer sem estourar o orçamento de expressões (mesma limitação
documentada no Anexo A). O limite é aceitável: quem burlar só altera o próprio
grupo, e o cálculo de saldo é auditável pelo histórico.

### 10.2 Home com formulário recolhido

Com pelo menos um grupo, a seção de criação/entrada mostra apenas dois botões
(**Criar** e **Entrar**). Tocar em um deles abre o formulário já na aba certa;
um chevron no topo recolhe de novo. Sem grupos (primeiro uso), o formulário
continua aberto como antes. O deep link de convite abre direto no formulário.

### 10.3 Nome e moeda lado a lado

No formulário de criação, **Nome do Grupo** e **Moeda** dividem a mesma linha
(`flex: 1` cada). A moeda aparece só pelo código (`BRL`), com o código completo
no rótulo acessível; o exemplo formatado (`R$ 1.234,56`) saiu do campo por não
caber na largura reduzida.

### Evidências

| Verificação | Resultado |
|---|---|
| Unitários | 228 testes / 19 suítes (12 novos: `canEditExpense` + `updateExpense`) |
| Regras (emulador) | 31 passando (8 novos: edição pelo criador, bloqueio para terceiro, bloqueio de acerto para membro e para dono, criador imutável, dono editando despesa alheia, acréscimo preservado, exclusão de acerto preservada) |
| E2E `0082022511` | fluxo 02 verde ponta a ponta, incluindo editar "Cafe" → "Cafe editado" e depois excluir |
| `tsc` / `eslint` | limpos |

**Deploy:** regras publicadas em `mysplit-c5132` em 2026-12-01
(`firebase deploy --only firestore:rules`, "compiled successfully" / "released").
O ramo `memberExpenseEdit` e o `noSettlementEdit` estão ativos em produção.

---

## Revisão de design e ajustes de UX (2026-12-01)

Critique nativo registrado em `.impeccable/critique/2026-12-01T22-32-12Z__app.md`
(26/40 → "Aceitável"; metodologia: revisão de design sem detector, plataforma nativa).
Aplicado nesta rodada, na ordem escolhida (layout primeiro):

| Item | Antes | Depois |
|---|---|---|
| Ajuda na home | FAB flutuante cobrindo o formulário e a doação | ícone verde no cabeçalho, ao lado do idioma |
| Cabeçalho da home | "Meus Grupos" num pill que parecia botão | título de seção + contador de grupos |
| Seletor de idioma | três bandeiras fixas disputando o topo | botão com o idioma atual; ao tocar, os outros idiomas aparecem em pills |
| Saldos | dois valores iguais, direção só pela cor | `+R$ / −R$` + "a receber" / "a pagar" + rótulo acessível |
| Lista de despesas | linhas repetidas, data de 10px em cada linha | agrupamento por dia com subtotal no cabeçalho |
| Estado vazio de despesas | texto cinza | ícone + botão "Adicionar despesa" |
| Modal de despesa/membro | teclado cobria Salvar/Cancelar | modal reduz com o teclado (`height` no Android) e rodapé fixo, corpo rolável |
| Indicador de sync | check verde (parecia "confirmado"), parado offline | nuvem (`cloud-done`/`cloud-sync`/`cloud-off`) e recálculo ao perder/voltar conexão |
| ID do grupo | no cabeçalho da tela do grupo | em Ajustes, com toque para copiar (suporte/E2E) |
| Tela de doação | título duplicado, texto centralizado, voltar circular | título único, texto alinhado à esquerda (~520px), voltar padrão |
| Ícones de editar/excluir | 16px | 18px |
| Campo de data | parecia input de texto | ícone de calendário + rótulo acessível |

**Adiado (fora do escopo desta rodada):** busca/ordenação de despesas, detalhe por
membro e CTA no estado vazio de convites.

**Verificado no device:** home (cabeçalho e contador), grupo (dias e subtotais),
saldos com sinais, Ajustes com ID, modal com teclado aberto mostrando Salvar,
doação. Fluxos 01, 02 e 06 verdes depois das mudanças.

---

### Revisão da Ajuda (2026-12-01)

A Ajuda foi escrita antes da edição de despesas, do link de convite e do uso
offline. Auditoria de cobertura contra o app atual:

| Funcionalidade | Tópico | Estado |
|---|---|---|
| Criar grupo + moeda | Começar um Novo Grupo | ok |
| Entrar por link/código + aprovação | Entrar em um Grupo Existente | atualizado (era "peça o ID") |
| Membros: aprovar/rejeitar, adicionar manual, remover | Gerenciar Membros | ampliado (membro manual e dono imutável) |
| Moeda e não conversão | Moeda do Grupo | ok |
| Adicionar despesa | Registrar Despesas | ok |
| Editar e excluir com acertos | Editar ou Excluir Despesas | **novo** |
| Saldos com sinal e rótulo | Conferir Saldos | atualizado (não é só cor) |
| Quitar e regras do acerto | Quitar Dívidas | atualizado (botão Quitar; acerto imutável) |
| Convite: criar, compartilhar, validade/usos, revogar | Convidar Amigos | ampliado (convites ativos) |
| Offline e indicador de sincronização | Usar Offline | **novo** |
| Imagem do grupo | Imagem do Grupo | ok |
| Sair (saldo zero) e excluir (dono) | Sair ou Excluir o Grupo | **novo** |
| Versão/loja/idioma | Informações do Aplicativo | ok (idioma é o botão do cabeçalho) |
| Privacidade | link no fim da Ajuda | ok |

Textos nos três idiomas (169 → 175 chaves por locale), verificado no device com
o accordion aberto.

---

## Ordem de execução e dependências

```
Etapa 0 (infra testes)  ──►  Etapa 1 (testes)  ──►  Etapa 4 (refactor)  ──►  Etapa 5 (a11y)
        │                        │                        │
        │                        └──► Etapa 2 (regras) ──► Etapa 3b (bugs) ──► Etapa 3c (token)
        │                                                    │                      │
        └──► Etapa 3 (segurança app) ◄───────────────────────┘              Etapa 3d (App Links)
                                                                                    │
Etapa 6 (contraste, aprovação separada) ─────────────────────────────────────────────┤
Etapa 7 (i18n/estados) ──────────────────────────────────────────────────────────────┤
                                                                                    ▼
                                                                    Etapa 8 (E2E) ──► Etapa 9 (loja)
```

## Bloqueadores de lançamento (não negociáveis)

1. **S1** — lockout do dono por reordenação de `members[0]` (regras).
2. **S2** — update aceita campos arbitrários até ~1 MiB (regras).
3. **B1** — link de convite expulsa o usuário que acabou de entrar.
4. **Etapa 3d** — link clicável é requisito de lançamento; `intentFilters` é nativo e não vai por OTA.
5. **Testes** — hoje 0%; um app que manipula dinheiro não pode lançar sem caracterização da lógica de divisão e da outbox.
6. **Política de privacidade** — o app **já linka** a política publicada em Ajuda (`constants/links.ts`). Falta apenas colar a URL na ficha da Play Console.

## Fora de escopo (propostas rejeitadas por padrão)

- Redesenho visual, troca de navegação, novos recursos.
- Migração para TypeScript em modo `strict` mais rígido além do atual.
- Substituir Firebase por outro backend.
- `npm audit fix --force` — rebaixaria `expo` para 52 (breaking) sem ganho real, já que as vulns não entram no bundle.

---

## Registro de aprovação

| Etapa | Status | Autorizado em | Observação |
|---|---|---|---|
| 0 | ✅ concluída | 2026-11-24 | jest-expo + RNTL + mock AsyncStorage + CI; 27 testes verdes; baseline de cobertura 5,87% |
| 1 | ✅ concluída | 2026-11-24 | 145 testes; `utils/` em 97,4% statements / 98,8% lines; thresholds no CI |
| 2 | ✅ concluída | 2026-11-24 | Regras completas deployadas em `mysplit-c5132`; validado no device |
| 3 | ⏳ aguardando | — | depende de D2 |
| 3b | ✅ concluída | 2026-11-24 | B1, B2, B3, B4 corrigidos; 29 testes verdes; `tsc`/`eslint` limpos; smoke no device OK |
| 3c | ✅ concluída | 2026-11-24 | Fluxo validado ponta a ponta em 2 aparelhos: convite → solicitação → aprovação → membro ativo |
| 3f | ✅ concluída (sem TTL) | 2026-12-01 | Campos + auto-saída + regra + `scripts/purge-expired-groups.ts` (mensal, dry-run padrão, validado no emulador). TTL fica para quando o Blaze liberar |
| 3e | ✅ concluída | 2026-11-24 | Política de exclusão com acertos: despesa anterior a acerto fica bloqueada; acerto só o dono exclui |
| 3d | ✅ concluída | 2026-12-01 | App Link verificado no device; fingerprint do Play App Signing (build 1.0.1/8) publicado no `assetlinks.json` do repo `apps` e conferido no domínio. Falta só revalidar com o app instalado pela Play |
| 4 | ✅ concluída | 2026-11-25 | 6/6: provider de 1.050 → 191 linhas em 7 hooks, sem mudança de comportamento |
| 5 | ✅ concluída | 2026-11-24 | Acessibilidade sem mudança visual: rótulos, papéis, estados, `onRequestClose` e `hitSlop` |
| 6 | ✅ concluída | 2026-12-01 | Contraste WCAG AA nos CTAs, chips, avatares, placeholders e textos secundários; screenshot revisado |
| 7 | ✅ concluída (exceto feedback pós-exclusão) | 2026-11-24 | Strings fora do catálogo, fallbacks mortos, data formatada, duplo submit, teclado |
| 8 | ✅ concluída | 2026-12-01 | Fluxos 01–09 verdes no `0082022511`, incluindo offline/outbox, membro pendente (com `scripts/seed-pending-member.ts`) e TalkBack |
| 9 | ✅ concluída | 2026-12-02 | 1.0.1/9 publicado no teste fechado, instalado pela Play (assinatura `68:56`), link verificado e deep link preenchendo o token. Aguardando testadores | 1.0.1/8 enviado ao teste fechado; política, permissões e fingerprint prontos; Google confirma `linked: true` para o fingerprint de produção. Falta instalar e validar o link no build da loja |
| 10 | ✅ concluída | 2026-12-01 | Despesa editável (criador/dono, sem acerto posterior), quitação imutável (nem o dono edita), home recolhida com botões Criar/Entrar, nome+moeda na mesma linha; regras deployadas |

---

## Anexo A — Fluxo de convite com token

### Hoje

```
Dono toca "Compartilhar"
  ├─ Clipboard.setStringAsync(groupId)              ← ID copiado
  └─ Share.share({ message: "Entre no grupo <nome>\n\nAbra o MySplit e use este ID: abc123" })
       → WhatsApp / Telegram / e-mail / SMS …
Convidado recebe o texto ──► cola o ID no campo "Entrar" ──► pede nome ──► self-join "pending"
Dono aprova ──► membro vira "active"
```

O convite é **texto puro com o ID**, entregue pelo app de mensagem. Não existe página, não existe link clicável — o `mysplit://` citado antes não é usado no fluxo real.

Problemas: o ID **nunca expira**; não há como **revogar** (só remover o membro depois de aprovado); reuso ilimitado; qualquer print/encaminhamento vira convite permanente; e o mesmo valor que autoriza o convite é o que dá leitura vitalícia do grupo.

### Proposto — o token substitui o ID, nos dois modos de entrega

```
Dono toca "Compartilhar"
  ├─ Clipboard.setStringAsync(token)               ← token copiado (em vez do ID)
  └─ Share.share({ message: "Entre no grupo <nome>: <modo A ou B>" })
       → WhatsApp / Telegram / e-mail / SMS …      ← mesmo gesto de hoje
Convidado recebe ──► token entra no app (link clicável ou colado no campo "Entrar")
                 ──► app resolve invites/{token} → groupId
                 ──► pede só o nome ──► transação: membro "pending" + uses += 1
Dono aprova ──► vira "active"
Dono revoga ──► revoked = true   (o código morre na hora, sem remover ninguém)
```

O único artefato criado é o documento `invites/{token}` no Firestore, que:
- só é legível por quem tem o token (e pelo dono, para gerenciar);
- não aparece em listagem (`allow list: if false`);
- não é um catálogo público de convites — o link carrega o token na URL, mas o Firestore nunca expõe a lista.

### Modo de entrega do convite

O **token é o mesmo** nos dois modos; o que muda é como ele chega ao convidado.

#### Modo A — link clicável (objetivo original)

```
Dono toca "Compartilhar"
  └─ Share.share({ message: "Entre no grupo <nome>: https://apps.mabesi.dev/join/k7Qm2Xp9..." })
       → WhatsApp / Telegram / e-mail  (link fica azul e clicável em todos)
Convidado toca ──► App Link verificado abre o app direto na tela de convite
                ──► app lê invites/{token} ──► mostra "Entrar em <grupo>"
                ──► usuário digita só o nome ──► vira "pending" ──► dono aprova
Se o app não estiver instalado ──► a página abre e oferece a Play Store
```

**O que é preciso (nada disso existe hoje):**

| # | Item | Onde | Observação |
|---|---|---|---|
| 1 | Página estática em `/join/:token` | `apps.mabesi.dev` (domínio já usado no `EXPO_PUBLIC_BASE_URL`) | Só fallback + botão da Play Store. Não lista convites, não é indexada (`noindex`) |
| 2 | `https://apps.mabesi.dev/.well-known/assetlinks.json` | mesmo host | Deve conter **package + SHA-256 do certificado de release** (e o de debug, para testar no dev client) |
| 3 | `android.intentFilters` com `autoVerify: true` | `app.config.ts` | Mudança **nativa** → exige novo build |
| 4 | Fingerprint do certificado | `eas credentials` | Precisa coincidir com o build instalado, senão a verificação falha silenciosamente |
| 5 | Build novo | `eas build` | O manifest só ganha o intent filter depois do prebuild |
| 6 | iOS (se for lançar) | `associatedDomains` + AASA + Apple Developer | Trabalho separado; sem conta Apple não há Universal Link |

**Custo:** ~meio dia de infra + 1 build. Sem backend, sem banco novo.

#### O que a página contém

Só **um HTML com ~30 linhas de JS inline** e um **JSON**. Sem framework, sem build, sem npm, sem SDK do Firebase:

| Arquivo | Conteúdo |
|---|---|
| `/join.html` | HTML + JS inline: tenta abrir o app, e se não conseguir mostra "instale na Play Store" |
| `/.well-known/assetlinks.json` | JSON estático com package + fingerprints. Nenhum JS |

A página **não lê o Firestore**. Quem resolve `invites/{token}` é o app, depois de aberto. Por isso ela não carrega Firebase SDK, não expõe o token a terceiros e não precisa de backend.

Quando o App Link está verificado, o Android **nem carrega a página**: o sistema intercepta o https e abre o app direto. A página só executa quando o app não está instalado, quando a verificação falhou, ou em desktop/iOS sem Universal Link.

#### Detalhes que quebram isso na prática

| Armadilha | Por quê | Solução |
|---|---|---|
| **`assetlinks.json` no lugar errado** | A verificação é por **host**, não por pasta. O arquivo tem de estar na **raiz do repo `apps`**, não em `mysplit/` | `apps/.well-known/assetlinks.json` (irmão de `mysplit/`) |
| **Host compartilhado** | `apps.mabesi.dev` serve vários apps (`cadrimil`, `geana`, `ocrio`, `rdsim`, `mysplit`). O `assetlinks.json` é único para o host | Array com um statement por app Android. O do mysplit usa `pathPrefix: /mysplit` para não reivindicar URLs dos outros |
| **Fingerprint do Play App Signing** | Se o app é distribuído pela Play Store, o Google **re-assina** o AAB. O certificado que vale é o do *Play App Signing*, não o upload key | Copiar em Play Console → Setup → App signing. É a causa nº 1 de "funciona local, não funciona em produção" |
| **Jekyll ignora pastas com ponto** | O repo `apps` **não tem** `.nojekyll` nem `_config.yml`, então o Jekyll roda no default e descarta `.well-known/` | Adicionar `.nojekyll` na raiz (verificado: nenhuma página usa Liquid ou front matter, então é seguro) |
| **Rota dinâmica em hospedagem estática** | `/mysplit/join/<token>` não existe como arquivo | Usar `/mysplit/join.html?t=<token>` (um arquivo só) |
| **Fingerprint do dev client** | Debug e release assinam com certificados diferentes | Incluir **os dois** SHA-256 no `assetlinks.json` durante os testes |
| **Content-type** | O Android exige `application/json` no assetlinks | Verificar com `curl -I` após publicar |
| **Intent filter ausente no dev client** | O APK instalado hoje não declara `autoVerify`; o link abriria o navegador | Novo build (dev e produção) depois de mexer no `app.config.ts` |

#### Publicado (2026-11-24)

| Item | Estado |
|---|---|
| `apps/.nojekyll`, `.well-known/assetlinks.json`, `mysplit/join.html` | ✅ commit `86cd696` no repo `apps`, push para `main` |
| `https://apps.mabesi.dev/.well-known/assetlinks.json` | ✅ 200 + `application/json` — fingerprint do build de dev |
| `https://apps.mabesi.dev/mysplit/join.html` | ✅ 200 |
| `intentFilters` (`autoVerify`, pathPrefix `/mysplit/join`) | ✅ no `app.config.ts`, confirmado via `expo config --type introspect` |
| Parser do link (`utils/deepLink.ts`) | ✅ 11 testes |
| Build EAS development | ✅ `7e384960` (versionCode 6) instalado no device |

#### Validação no device (2026-11-24)

| Teste | Resultado |
|---|---|
| Fingerprint do APK baixado vs `assetlinks.json` | idênticos (`29:38:B0:D9:…:4F:85`) |
| `pm get-app-links com.mabesi.mysplit` | **`apps.mabesi.dev: verified`** |
| Abrir `https://apps.mabesi.dev/mysplit/join.html?t=<token>` | abre o **app**, na aba **Entrar**, com o token preenchido |
| Abrir `https://apps.mabesi.dev/donate` | abre o **Chrome** — `pathPrefix` limita a captura a `/mysplit/join` |

O dev client novo também trouxe o `expo-crypto`, então o fallback inseguro de
token deixou de ser usado: convites criados a partir de agora usam CSPRNG real.


**Feito (2026-12-01):** o SHA-256 do **Play App Signing** do build 1.0.1/8
(`68:56:07:…:7A:1F`) foi adicionado ao array em `apps/.well-known/assetlinks.json`
(repo `apps`, commit `61aa87b`); o domínio serve os dois fingerprints (dev e
produção). A API `assetlinks:check` do Google responde **`linked: true`** para
`https://apps.mabesi.dev` + pacote + fingerprint de produção. Falta apenas
instalar o AAB pela Play e ver `pm get-app-links` como `verified`.

#### Estado verificado (2026-11-24)

| Verificação | Resultado |
|---|---|
| DNS | `185.199.108-111.153` (GitHub Pages) — direto, sem redirect |
| Raiz | `HTTP/2 200`, `server: GitHub.com`, 0 redirects |
| CNAME do repo `apps` | `apps.mabesi.dev` ✅ |
| Site do mysplit | `https://apps.mabesi.dev/mysplit/` → **200** |
| Política de privacidade | `https://apps.mabesi.dev/mysplit/privacy_policy.html` → **200** |
| `assetlinks.json` | **404** — precisa criar na raiz do repo `apps` |
| `join.html` | **404** — precisa criar em `mysplit/` |
| `.nojekyll` | **ausente** — necessário |
| *Enforce HTTPS* | ✅ **ativado** — `http://` agora responde `301 → https://` |
| HSTS | ausente (não bloqueia App Links; pode ser adicionado depois) |

#### Estrutura a criar no repo `apps`

```
apps/                          ← raiz do host apps.mabesi.dev
├── .nojekyll                  ← NOVO (libera pastas com ponto)
├── .well-known/
│   └── assetlinks.json        ← NOVO (verificação do host)
├── mysplit/
│   ├── index.html             ← existente
│   ├── privacy_policy.html    ← existente
│   └── join.html              ← NOVO (página de fallback do convite)
└── … (cadrimil, geana, ocrio, rdsim)
```

`assetlinks.json` de exemplo (array — um statement por app Android do host):

```json
[
  {
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {
      "namespace": "android_app",
      "package_name": "com.mabesi.mysplit",
      "sha256_cert_fingerprints": [
        "AA:BB:…(Play App Signing)",
        "CC:DD:…(dev client)"
      ]
    }
  }
]
```

**Conclusão:** não é preciso converter nada no domínio nem mexer no repo do app para a parte web — basta criar 3 arquivos no repo `apps` e rebuildar o app com os `intentFilters`.

**Custo:** ~meio dia de infra + 1 build. Sem backend, sem banco novo.

#### Configuração externa necessária

| Onde | Necessário? | O quê |
|---|---|---|
| **Play Store** | Não para o link | Nenhuma aprovação, review ou permissão. Só **obter** o SHA-256 do Play App Signing |
| **Firebase** | Não | Nenhuma mudança. A página não fala com o Firebase. As regras de `invites` (Etapa 3c) são independentes disso |
| **Firebase Hosting** | Não | Você usa domínio próprio; não precisa ativar |
| **Apple Developer** | Só para iOS | US$ 99/ano + capability Associated Domains (só se lançar iOS) |
| **Custos de infra** | ~R$ 0 | GitHub Pages/Cloudflare Pages free; domínio já é seu; Firestore: 1 leitura por validação, dentro do free tier |

**Riscos e limites do Modo A:**

- **Preview do link:** WhatsApp/Telegram buscam a URL para gerar prévia. Se a página mostrar o nome do grupo, esse nome vaza para o preview. Recomendação: preview genérico ("Você foi convidado para um grupo no MySplit"); o nome aparece dentro do app.
- **Token em log de servidor:** a URL contém o token. A página não deve registrar o path; e o token expira + tem limite de usos, então um log vazado não vira acesso permanente.
- **Verificação silenciosa:** se o `assetlinks.json` estiver errado, o Android **não** abre o app e cai na página, sem erro visível. Testar com `adb shell pm get-app-links com.mabesi.mysplit`.
- **`mysplit://` não resolve isso:** WhatsApp e Telegram não tornam esquema customizado clicável. Só `https` é linkificado por padrão. O custom scheme continua útil como fallback dentro da página, nunca como o link principal.

#### Modo B — código para colar (o que existe hoje, com token)

```
Dono toca "Compartilhar" ──► copia o token + Share.share com texto
Convidado cola no campo "Entrar" ──► mesmo fluxo
```

- **Custo:** zero infra, zero build.
- **Vantagem:** funciona em qualquer canal, inclusive SMS e canais que quebram links.
- **Desvantagem:** dois passos para o usuário (copiar/colar).

#### Recomendação: os dois, em fases

1. **Etapa 3c (agora):** token + Modo B. Já entrega expiração e revogação, sem depender de build nem de hospedagem.
2. **Etapa 3d (antes do build de produção):** Modo A — conversão do domínio, página, `assetlinks.json`, `intentFilters`. O token é o mesmo; o link é uma camada de entrega por cima.
3. **Build de produção** já sai com os dois modos funcionando.

Como o link clicável foi definido como **requisito de lançamento**, a Etapa 3d entra no caminho crítico: o AAB de produção não deve ser gerado antes dela, porque `intentFilters` é configuração nativa e não chega por OTA.

### Parâmetros definidos (2026-11-24)

| Parâmetro | Valor |
|---|---|
| Validade padrão | **48 h** |
| Opções no seletor | **48 h · 24 h · 12 h · 6 h** *(assumido incluir 48 no seletor para o padrão ser reselecionável — confirmar)* |
| Usos por convite | **seletor de 1 a 5** |
| Reutilização | ao tocar "Compartilhar", reusa convite ativo; se não houver, cria com os padrões acima |
| Revogação | a qualquer momento, pelo dono, em Ajustes |

### Tamanho do token

| Opção | Bytes | Caracteres | Entropia | Observação |
|---|---|---|---|---|
| ID atual | — (Math.random, base36) | 26 | ~100 bits nominais, **RNG fraco** | não expira, não revoga |
| Token proposto | 16 | **22** (base64url) | 128 bits CSPRNG | **mais curto que o ID atual** |
| Token longo | 32 | 43 | 256 bits | exagero para convite |

Recomendação: **16 bytes / 22 caracteres**. É menor que os 26 atuais, cabe no campo e no QR, e 128 bits tornam força bruta inviável — ainda mais com expiração.

### Política do botão "Compartilhar" (revisada em 2026-12-01)

- **Nunca cria convite escondido.** Se existe convite ativo (não expirado, não
  revogado, `uses < maxUses`), usa esse. Se não existe, abre um aviso
  ("Nenhum convite ativo") com a opção de criar um na hora, usando a validade e
  os usos selecionados na seção.
- **"Novo convite" só cria** e adiciona à lista; não abre aviso nem a folha de
  compartilhamento.
- O que é copiado e compartilhado é o **link** `https://apps.mabesi.dev/mysplit/join.html?t=<token>`
  (clicável no WhatsApp/Telegram). A página oferece o código cru para canais que
  quebram links.
- O campo "Entrar" aceita link completo, token cru ou ID antigo: o texto colado
  passa por `extractJoinTarget` antes de decidir o fluxo.
- Em Ajustes → "Convites ativos": ver validade, copiar link, revogar, criar novo.

**Validado no device (2026-12-01):** grupo novo sem convite → aviso "Nenhum convite ativo"
(Cancelar / Novo convite); criar pelo aviso → convite na lista + folha de compartilhamento;
"Novo convite" isolado → só cria, sem folha; abrir o link gerado pelo `am start` → app abre
com o token preenchido no campo Entrar; colar o link completo no campo e enviar → entra no
grupo (o parser aceitou a URL). O preview do share sheet do Android mostra a primeira linha
e reticências; o texto compartilhado contém o link (coberto por teste unitário).

### Regras (esboço)

```js
match /invites/{token} {
  allow get: if signedIn();                       // o token é a capability, curto e revogável
  allow list: if false;                           // sem enumeração

  allow create: if signedIn()
    && request.resource.data.keys().hasOnly(
         ['groupId','groupName','createdBy','createdAt','expiresAt','maxUses','uses','revoked'])
    && request.resource.data.createdBy == uid()
    && uid() in get(/databases/$(database)/documents/groups/$(request.resource.data.groupId))
                .data.activeMemberIds              // só membro ativo convida
    && request.resource.data.expiresAt > request.time
    && request.resource.data.uses == 0
    && request.resource.data.maxUses >= 1
    && request.resource.data.maxUses <= 100
    && request.resource.data.revoked == false;

  allow update: if signedIn()
    && resource.data.createdBy == uid()
    && request.resource.data.diff(resource.data).affectedKeys()
         .hasOnly(['revoked','uses'])
    && (!request.resource.data.revoked || request.resource.data.revoked == true);

  allow delete: if signedIn() && resource.data.createdBy == uid();
}
```

No branch de self-join de `groups/{id}`, adicionar:

```js
let inv = get(/databases/$(database)/documents/invites/$(request.resource.data.joinToken)).data;
inv.groupId == groupId
  && inv.revoked == false
  && inv.expiresAt > request.time
  && inv.uses < inv.maxUses
```

`joinToken` entra na lista `hasOnly` **apenas** do branch `canSelfJoin`. Ele fica gravado no doc do grupo — inofensivo, porque já foi consumido, expira e não dá nenhum privilégio extra.

### App

| Peça | Mudança |
|---|---|
| `services/InviteService.ts` (novo) | `createInvite(groupId, {expiresIn, maxUses})`, `getOrCreateActiveInvite(groupId)`, `getInvite(token)`, `revokeInvite(token)`, `joinWithToken(token, name)` |
| `app/group/settings.tsx` | Compartilha o **link** (não o token cru), exige convite ativo para compartilhar e separa "Novo convite" (só cria) da ação de compartilhar; nova seção "Convites ativos" (validade, copiar link, revogar, criar novo) |
| `app/index.tsx` | Campo "Entrar" aceita token **ou** ID antigo (compatibilidade) — mesmo input, mesmo paste |
| `i18n/translations.ts` | Textos de compartilhamento trocam "ID" por "código"; chaves novas para validade/revogação |
| `app/_layout.tsx` | Nenhuma mudança obrigatória. Se o usuário quiser link clicável no futuro, `mysplit://join?t=` continua suportado |
| `types/index.ts` | `Invite` |

### Compatibilidade e migração

1. **Sem migração de dados:** `invites` é coleção nova; grupos existentes não mudam.
2. **Convites antigos** (ID puro) continuam funcionando por uma versão, para não quebrar links já enviados no WhatsApp.
3. **Rollback:** desligar a geração de tokens via flag (`EXPO_PUBLIC_INVITE_TOKENS=false`) e manter o caminho por ID.
4. **Custo:** o `get()` dentro de regra conta como leitura cobrada; com um convite por grupo e expiração, o volume é irrelevante.

### Custo

~1 etapa (2 commits: regras + app), sem backend e sem mudança de layout — só a seção nova em Ajustes e a troca do valor copiado.

---

## Anexo B — App Check: o problema e as soluções

### O problema, em uma frase

A configuração do Firebase (incluindo a `apiKey`) é **pública por design** e vai dentro do APK. Qualquer pessoa consegue extraí-la e falar com o seu Firestore **sem instalar o seu app** — usando um script Python/Node. As regras continuam valendo, mas elas não distinguem "seu app" de "um script".

### O que isso permite hoje

| Ataque | Como | Efeito prático |
|---|---|---|
| **Encher as vagas do grupo** | Com o ID e ~99 contas anônimas, cada uma faz self-join como `pending` até `members.size() == 100` | Membros legítimos recebem `permission-denied`; o dono precisa rejeitar 99 na mão; o atacante reenche depois |
| **Queimar cota/custo** | Criar milhares de contas e writes | Fatura e limites do projeto |
| **Oráculo de IDs** | `get` responde "existe/não existe" | Ajuda a confirmar IDs obtidos por outros meios |

Importante: o atacante **não consegue** ler grupos sem o ID, nem listar a coleção (`allow list` está bem restrita). O risco é **griefing e custo**, não vazamento em massa.

### As três camadas (independentes, podem ser combinadas)

**Camada 1 — Restringir a API key no Google Cloud (grátis, sem build, ~10 min)**
Em GCP → APIs & Services → Credentials → sua key → *Application restrictions*: Android apps → package `com.mabesi.mysplit` + SHA-1 do certificado de release. Efeito: a key deixa de funcionar fora do seu APK. Não é perfeito (a key continua no APK e pode ser usada por um app modificado), mas corta 90% dos scripts triviais.

**Camada 2 — App Check com Play Integrity (grátis no volume inicial, exige novo build + console)**
O app passa a anexar a cada request um token assinado pelo Google provando "isto veio do APK `com.mabesi.mysplit`, assinado com este certificado, num dispositivo íntegro". No Firestore você liga *enforcement*: request sem token válido → `permission-denied`. Efeito: scripts e clients não-oficiais param de funcionar de verdade. Custo: precisa de build EAS novo e, se ligar enforcement cedo, **quebra dev clients antigos** — por isso a recomendação é depois do lançamento.

**Camada 3 — Limites nas próprias regras (grátis, sem build)**
- `canSelfJoin`: `members.size() < 50` em vez de 100.
- Exigir **token de convite** (Anexo A) para entrar — resolve o DoS por outro caminho, e melhor.
- Opcional: contador por uid para limitar criações por hora.

### Recomendação

| Quando | O quê |
|---|---|
| **Agora** (junto da Etapa 3) | Camada 1 (GCP) + Camada 3 (limite de 50). Zero risco, sem build. |
| **Junto da Etapa 3c** | Token de convite — torna o ataque de encher vagas inviável mesmo sem App Check. |
| **Pós-lançamento** | Camada 2 (Play Integrity), depois de estabilizar o build de produção. |

Se você quiser App Check **antes** do lançamento, é viável: exige conta no Play Console com o app já publicado em teste interno (Play Integrity precisa disso), um build novo e teste com enforcement desligado primeiro. É uma etapa extra de ~1 dia, não um bloqueador.
