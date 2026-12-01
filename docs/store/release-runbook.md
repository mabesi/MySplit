# Runbook — publicação na Play Store

Passo a passo do build de produção até a ficha aprovada. Referências:
`docs/store/data-safety.md`, Etapa 9 do plano e Anexo A (convites).

## 0. Pré-requisitos

- [ ] Conta Expo/EAS logada (`npx eas-cli login`) com acesso ao projeto
      `6700bc3f-20b2-4d7d-8364-a04fdf881a2e`.
- [ ] Acesso ao Play Console do app `com.mabesi.mysplit`.
- [ ] Acesso aos secrets do repositório `apps` (domínio `apps.mabesi.dev`).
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
- O app está em `versionName 1.0.2`; o primeiro build de produção deve sair
  com `versionCode >= 6`.
- O build gera um AAB assinado com a **upload key** do EAS; o Google re-assina
  com a **Play App Signing key**.

## 2. Primeiro upload (teste interno)

1. Play Console → **Test and release → Internal testing → Create new release**.
2. Envie o `.aab` baixado do EAS.
3. Preencha a nota da versão e envie para revisão (teste interno é rápido).
4. Instale pelo link de teste e rode o smoke:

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

### App content

- [ ] **Privacy policy**: `https://apps.mabesi.dev/mysplit/privacy_policy.html`
- [ ] **Data safety**: usar `docs/store/data-safety.md`
- [ ] **Ads**: "Contains ads" = Sim (recompensado, opcional)
- [ ] **Content rating**: questionário IARC; sem conteúdo sensível, com anúncios
- [ ] **Target audience**: definir faixa (o app não é infantil)
- [ ] **Data deletion**: e-mail `mabesiapps@gmail.com` (não há conta com login)
- [ ] **App access**: informar que o app é anônimo e não exige login

### Store listing

- [ ] Nome, descrição curta/longa, ícone 512×512, feature graphic 1024×500
- [ ] Capturas de telefone (mínimo 2; usar dados de exemplo, não reais)
- [ ] Categoria: Finanças ou Produtividade
- [ ] País/regiões e preço (grátis)

## 5. Release de produção

1. **Test and release → Production → Create new release** com o mesmo AAB.
2. Rollout gradual (ex.: 20% → 50% → 100%).
3. Acompanhar crash/ANR no Play Console e o Firestore (erros de permissão).
4. Depois do rollout, repetir o teste do App Link no app instalado pela loja.

## 6. Pós-publicação

- [ ] Rodar `npm run purge:groups -- --key <chave>` mensalmente (retenção).
- [ ] Revisar `docs/store/data-safety.md` a cada mudança de SDK/dados.
- [ ] Atualizar o `assetlinks.json` se a chave de assinatura mudar.
- [ ] Manter o `FIREBASE_TOKEN` do workflow `firebase-rules.yml` válido para o
      deploy automático das regras.

## Rollback

- Play Console: pausar o rollout e publicar a versão anterior (o AAB anterior
  continua disponível no histórico de releases).
- Regras do Firestore: `git revert` do commit e `npm run deploy:rules`
  (ou rode o workflow `Firestore rules` em **Run workflow**).
