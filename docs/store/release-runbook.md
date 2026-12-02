# Runbook — publicação na Play Store

Passo a passo do build de produção até a ficha aprovada. Referências:
`docs/store/data-safety.md`, Etapa 9 do plano e Anexo A (convites).

## 0. Pré-requisitos

- [ ] Conta Expo/EAS logada (`npx eas-cli login`) com acesso ao projeto
      `6700bc3f-20b2-4d7d-8364-a04fdf881a2e`.
- [ ] Acesso ao Play Console do app `com.mabesi.mysplit`.
- [ ] Acesso aos secrets do repositório `apps` (domínio `apps.mabesi.dev`).
- [ ] A ficha da Play Console **já existe e está preenchida**; esta rodada só
      atualiza o que mudou (ver seção 4).
- [ ] Variáveis de produção conferidas no EAS:
      `EXPO_PUBLIC_FIREBASE_*`, `EXPO_PUBLIC_ADMOB_ANDROID_APP_ID`,
      `EXPO_PUBLIC_ADMOB_REWARDED_ID`, `EXPO_PUBLIC_BASE_URL`,
      `EXPO_PUBLIC_CONFIG_URL`.
      Sem os IDs reais do AdMob o build usa os IDs de teste do Google.
      Conferir com `npx eas-cli env:list --environment production`.

## 1. Build do AAB

```bash
npx eas-cli build --platform android --profile production
```

- Perfil `production`: `buildType: app-bundle`, `autoIncrement: true`,
  `appVersionSource: remote` (o EAS decide o próximo `versionCode`).
- O app está em `versionName 1.0.1`. A Play Console está na release
  `MySplit 1.0.0`; a próxima é `MySplit 1.0.1`. O `versionCode` remoto do EAS
  está em 7, então o build sai com **8**. `versionCode` não fica mais no
  `app.config.ts` (era ignorado e gerava aviso).
- As notas por idioma estão em `docs/store/release-notes.md` (histórico, com o
  texto pronto para colar).
- O build gera um AAB assinado com a **upload key** do EAS; o Google re-assina
  com a **Play App Signing key**.

## 2. Upload no teste fechado existente

A faixa de teste já existe; não é preciso recriar o app nem a ficha.

1. Play Console → **Test and release → Closed testing → Create new release**.
2. Envie o `.aab` baixado do EAS (substitui a versão anterior).
3. Na nota da versão, use o bloco de `docs/store/release-notes.md`
   (`MySplit 1.0.1`, em pt-BR/en-US/es-ES).
4. Envie para revisão e instale pelo link do teste.
5. Rode o smoke:

| Fluxo | Esperado |
|---|---|
| 01 smoke | Home abre e o formulário aparece |
| 02 grupo + despesa | Criar grupo, adicionar/editar/excluir despesa |
| 03 acerto | Quitar e ver o cadeado na despesa anterior |
| Convite | Compartilhar link, abrir no mesmo aparelho, token preenchido |

## 3. Fingerprint do Play App Signing (obrigatório para o App Link)

O App Link de produção só funciona depois que o SHA-256 do **Play App Signing**
estiver no `assetlinks.json` do domínio.

1. Play Console → **Release → Setup → App integrity → App signing key
   certificate** → copie o **SHA-256**.
   O fingerprint do build 1.0.1/8 (`68:56:07:…:7A:1F`) já foi publicado no
   repositório `apps`; refaça este passo apenas se a chave do Play mudar.
2. No repositório `apps` (fora deste projeto), adicione o fingerprint ao
   statement do MySplit em `.well-known/assetlinks.json` (mantenha os
   fingerprints existentes; é um array):
   ```json
   {
     "relation": ["delegate_permission/common.handle_all_urls"],
     "target": {
       "namespace": "android_app",
       "package_name": "com.mabesi.mysplit",
       "sha256_cert_fingerprints": ["AA:BB:…", "CC:DD:…"]
     }
   }
   ```
3. Publique o domínio (commit + push no repo `apps`).
4. Verifique no aparelho com o app **de produção** instalado:
   ```bash
   adb shell pm get-app-links com.mabesi.mysplit
   # Status deve ser "verified" para apps.mabesi.dev
   adb shell am start -a android.intent.action.VIEW \
     -d "https://apps.mabesi.dev/mysplit/join.html?t=<token>"
   ```
   Se o Chrome abrir a página em vez do app, o `assetlinks.json` está errado ou
   ainda não propagou (pode levar alguns minutos). A página continua
   funcionando como fallback com o botão "Abrir o MySplit".

## 4. Ficha da loja

### App content (atualizar o que mudou)

A ficha já está preenchida; confira apenas os pontos afetados por esta versão:

- [ ] **Privacy policy**: `https://apps.mabesi.dev/mysplit/privacy_policy.html`
      (continua válida; o app agora linka para ela em Ajuda)
- [ ] **Data safety**: os tipos de dado não mudaram (nome, fotos, conteúdo do
      grupo, localização aproximada/IDs do AdMob). Conferir contra
      `docs/store/data-safety.md` e reenviar se o console pedir revisão.
- [ ] **Ads**: "Contains ads" = Sim (recompensado, opcional) — inalterado.
- [ ] **Permissions**: `RECORD_AUDIO` e `SYSTEM_ALERT_WINDOW` foram removidas;
      a ficha pode pedir uma revisão de permissões após o upload.
- [ ] **Data deletion**: e-mail `mabesiapps@gmail.com` (sem conta com login).

### Store listing (atualizar capturas)

- [ ] **App abre** (o build 8 passou no upload e travava na abertura; valide o
      novo build instalado pela Play antes de liberar).
- [ ] **Capturas**: a home, o cabeçalho do grupo (ID removido, dias agrupados),
      os saldos (+/− e "a receber/a pagar") e o menu de idioma mudaram. Usar
      dados de exemplo, nunca reais.
- [ ] Descrição: mencionar edição de despesas e convite por link, se quiser.
- [ ] Nome, ícone, feature graphic, categoria e país já estão definidos.

## 4.1 Conferências no AAB (antes de publicar)

> **Regressão conhecida (build 8):** o release com R8 ligado
> (`android.enableMinifyInReleaseBuilds=true`, padrão do Expo SDK 58) travava na
> abertura com `Failed to create an instance of androidx.work.impl.WorkDatabase`
> — WorkManager 2.7 vem do `play-services-ads` e o Room gerado era removido pelo
> R8. O plugin `plugins/withMinifyDisabled.js` força a propriedade para `false`.
> **Sempre instale o AAB e abra o app** antes de liberar para testadores.
>
> Sem gastar um `versionCode` da Play, dá para validar a abertura localmente:
> ```bash
> java -jar bundletool.jar build-apks --bundle=app.aab --output=app.apks --mode=universal \
>   --ks=android/app/debug.keystore --ks-key-alias=androiddebugkey \
>   --ks-pass=pass:android --key-pass=pass:android
> unzip -o app.apks universal.apk && adb install -r universal.apk
> ```
> O APK fica assinado com a debug key: serve só para o teste de crash (o link
> do domínio não verifica e alguns antivírus dão falso positivo). Desinstale
> antes de instalar o build da Play.

```bash
# ID do AdMob realmente embutido (público, não é segredo)
unzip -p build.aab base/manifest/AndroidManifest.xml | strings | grep -i "admob\|APPLICATION_ID"
# Permissões que não devem existir
unzip -p build.aab base/manifest/AndroidManifest.xml | strings | grep -E "RECORD_AUDIO|SYSTEM_ALERT_WINDOW" || echo "permissões limpas"
```

- Se `EXPO_PUBLIC_ADMOB_ANDROID_APP_ID` não estiver no build, o app usa o ID de
  teste do Google — confira o meta-data acima.
- O app guarda a última config válida em disco. Se `appconfig.json` falhar
  (offline, timeout de 5s, HTTP de erro ou JSON inválido), usa esse cache; sem
  cache, cai no padrão `realAds: false` (anúncio de teste) e datas fixas de
  fallback.
- `appconfig.json` (`realAds`) decide **qual unidade** o app usa: com `false`
  (estado atual em `https://apps.mabesi.dev/appconfig.json`) a tela de doação
  mostra o botão com a unidade de **teste** do Google ("Anúncio de teste");
  com `true` usa `EXPO_PUBLIC_ADMOB_REWARDED_ID`. Antes de abrir o rollout,
  mude para `true` — produção não deve exibir anúncio de teste.

## 5. Release de produção

1. **Test and release → Production → Create new release** com o mesmo AAB.
2. Rollout gradual (ex.: 20% → 50% → 100%).
3. Acompanhar crash/ANR no Play Console e o Firestore (erros de permissão).
4. Depois do rollout, repetir o teste do App Link no app instalado pela loja.

## 6. Pós-publicação

- [ ] Rodar `npm run purge:groups -- --key <chave>` mensalmente (retenção).
- [ ] Revisar `docs/store/data-safety.md` a cada mudança de SDK/dados.
- [ ] Atualizar o `assetlinks.json` se a chave de assinatura mudar.
- [ ] Publicar regras alteradas manualmente (`npm run deploy:rules`); o CI
      roda os testes de regra, mas não faz deploy.

## Rollback

- Play Console: pausar o rollout e publicar a versão anterior (o AAB anterior
  continua disponível no histórico de releases).
- Regras do Firestore: `git revert` do commit e `npm run deploy:rules`.
