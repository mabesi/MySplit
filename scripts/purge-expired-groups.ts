/// <reference types="node" />
/**
 * Exclusão de grupos inativos (retenção de 12 meses).
 *
 * O TTL nativo do Firestore exige o plano Blaze; enquanto isso, este script
 * roda a mesma política por fora. Ele NÃO é automático: é para ser executado
 * mensalmente na máquina do responsável (ver docs/plans, Etapa 3f).
 *
 * Segurança: o padrão é dry-run. Nada é apagado sem `--apply`.
 *
 * Uso:
 *   npm run purge:groups                    # lista o que venceria
 *   npm run purge:groups -- --apply         # apaga de verdade
 *   npm run purge:groups -- --apply --invites
 *   npm run purge:groups -- --limit 50 --project mysplit-c5132
 *   npm run purge:groups -- --key ./service-account.json
 *
 * Credenciais: `--key <arquivo.json>` ou a variável de ambiente
 * GOOGLE_APPLICATION_CREDENTIALS apontando para a chave da service account
 * (papel "Cloud Datastore User" basta; não precisa de billing).
 *
 * O que é apagado: documentos de `groups` cujo `expiresAt` (última atividade
 * + 12 meses) já passou. Com `--invites`, também os convites vencidos.
 */

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { applicationDefault, cert, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';

import {
    formatExpiry,
    selectExpiredGroups,
    type RetentionCandidate,
} from '../utils/retention';

const DEFAULT_PROJECT = 'mysplit-c5132';
const DEFAULT_LIMIT = 500;
const BATCH_SIZE = 400;

interface Options {
    apply: boolean;
    invites: boolean;
    limit: number;
    project: string;
    keyPath?: string;
    help: boolean;
}

function parseArgs(argv: string[]): Options {
    const options: Options = {
        apply: false,
        invites: false,
        limit: DEFAULT_LIMIT,
        project: process.env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT,
        help: false,
    };

    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];

        switch (arg) {
            case '--apply':
                options.apply = true;
                break;
            case '--invites':
                options.invites = true;
                break;
            case '--help':
            case '-h':
                options.help = true;
                break;
            case '--limit': {
                const value = Number(argv[index + 1]);
                if (!Number.isFinite(value) || value <= 0) {
                    throw new Error('--limit precisa de um número maior que zero');
                }
                options.limit = Math.floor(value);
                index += 1;
                break;
            }
            case '--project': {
                const value = argv[index + 1];
                if (!value) throw new Error('--project precisa de um ID');
                options.project = value;
                index += 1;
                break;
            }
            case '--key': {
                const value = argv[index + 1];
                if (!value) throw new Error('--key precisa do caminho do JSON');
                options.keyPath = value;
                index += 1;
                break;
            }
            default:
                throw new Error(`Argumento desconhecido: ${arg}`);
        }
    }

    return options;
}

function printHelp() {
    console.log(`Exclusão de grupos inativos (retenção de 12 meses)

Uso:
  npm run purge:groups -- [opções]

O separador -- é obrigatório: sem ele o npm consome as opções e o script não as vê.
Alternativa sem npm: npx tsx scripts/purge-expired-groups.ts [opções]

Opções:
  --apply             Apaga de verdade (sem isto, apenas lista)
  --invites           Também apaga convites vencidos
  --limit <n>         Máximo de exclusões por execução (padrão ${DEFAULT_LIMIT})
  --project <id>      Projeto Firebase (padrão ${DEFAULT_PROJECT})
  --key <arquivo>     JSON da service account
                      (alternativa: GOOGLE_APPLICATION_CREDENTIALS)
  --help              Esta ajuda

Sem credencial válida o script para antes de qualquer leitura.
`);
}

function defaultAdcPath(): string {
    if (process.platform === 'win32' && process.env.APPDATA) {
        return join(process.env.APPDATA, 'gcloud', 'application_default_credentials.json');
    }
    return join(homedir(), '.config', 'gcloud', 'application_default_credentials.json');
}

/**
 * Falhar antes de tocar no Firestore: sem credencial o SDK do gRPC estoura
 * num callback fora do nosso try/catch e derruba o processo com stack trace.
 */
function findCredentialSource(options: Options): string | null {
    if (options.keyPath) return options.keyPath;
    if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
        return process.env.GOOGLE_APPLICATION_CREDENTIALS;
    }
    const adc = defaultAdcPath();
    return existsSync(adc) ? adc : null;
}

/**
 * Duas consultas porque o campo convive com dois tipos históricos:
 * Timestamp (formato atual) e número em ms (documentos legados).
 */
async function collectCandidates(
    db: Firestore,
    limit: number
): Promise<{ groups: RetentionCandidate[]; truncated: boolean }> {
    const [timestamps, numbers] = await Promise.all([
        db.collection('groups').where('expiresAt', '<=', Timestamp.now()).limit(limit).get(),
        db.collection('groups').where('expiresAt', '<=', Date.now()).limit(limit).get(),
    ]);

    const byId = new Map<string, RetentionCandidate>();
    for (const doc of [...timestamps.docs, ...numbers.docs]) {
        byId.set(doc.id, {
            id: doc.id,
            name: doc.get('name'),
            expiresAt: doc.get('expiresAt'),
            lastActivityAt: doc.get('lastActivityAt'),
        });
    }

    return {
        groups: [...byId.values()],
        truncated: timestamps.size >= limit || numbers.size >= limit,
    };
}

async function deleteGroups(db: Firestore, groups: RetentionCandidate[]): Promise<number> {
    let deleted = 0;

    for (let start = 0; start < groups.length; start += BATCH_SIZE) {
        const chunk = groups.slice(start, start + BATCH_SIZE);
        const batch = db.batch();

        for (const group of chunk) {
            batch.delete(db.collection('groups').doc(group.id));
        }

        try {
            await batch.commit();
            deleted += chunk.length;
            console.log(`  Excluídos ${deleted}/${groups.length}...`);
        } catch (error) {
            console.error(`  Falha ao excluir o lote ${start / BATCH_SIZE + 1}:`, error);
        }
    }

    return deleted;
}

async function purgeInvites(db: Firestore): Promise<number> {
    const snapshot = await db
        .collection('invites')
        .where('expiresAt', '<=', Date.now())
        .limit(1000)
        .get();

    if (snapshot.empty) return 0;

    let deleted = 0;
    for (let start = 0; start < snapshot.docs.length; start += BATCH_SIZE) {
        const chunk = snapshot.docs.slice(start, start + BATCH_SIZE);
        const batch = db.batch();
        for (const doc of chunk) batch.delete(doc.ref);

        try {
            await batch.commit();
            deleted += chunk.length;
        } catch (error) {
            console.error('  Falha ao excluir convites:', error);
        }
    }

    return deleted;
}

async function main() {
    const options = parseArgs(process.argv.slice(2));

    if (options.help) {
        printHelp();
        return;
    }

    // Permite validar o script contra o emulador sem service account.
    const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
    let credentialPath: string | null = null;

    if (!emulatorHost) {
        credentialPath = findCredentialSource(options);
        if (!credentialPath) {
            console.error('Credencial não configurada. Nada foi lido do Firestore.\n');
            console.error('Escolha uma das opções:');
            console.error('  1. --key <arquivo.json>');
            console.error('  2. export GOOGLE_APPLICATION_CREDENTIALS=<arquivo.json>');
            console.error('  3. gcloud auth application-default login\n');
            console.error(
                'Para gerar a chave: Firebase → Configurações do projeto → Contas de serviço → ' +
                    'Gerar nova chave privada (papel Cloud Datastore User; não precisa de billing).'
            );
            process.exitCode = 2;
            return;
        }
        if (!existsSync(credentialPath)) {
            console.error(`Credencial não encontrada: ${credentialPath}`);
            process.exitCode = 2;
            return;
        }
    }

    const app = initializeApp({
        ...(emulatorHost
            ? {}
            : {
                credential: options.keyPath || process.env.GOOGLE_APPLICATION_CREDENTIALS
                    ? cert(JSON.parse(readFileSync(credentialPath as string, 'utf8')))
                    : applicationDefault(),
            }),
        projectId: options.project,
    });
    const db = getFirestore(app);

    console.log(`Projeto: ${options.project}`);
    if (emulatorHost) console.log(`Emulador: ${emulatorHost}`);
    console.log(`Modo: ${options.apply ? 'EXCLUSÃO' : 'dry-run (nada será apagado)'}\n`);

    const { groups: candidates, truncated } = await collectCandidates(db, options.limit);
    const expired = selectExpiredGroups(candidates, Date.now(), options.limit);

    if (expired.length === 0) {
        console.log('Nenhum grupo vencido. Nada a fazer.');
    } else {
        console.log(`Grupos vencidos (${expired.length}):`);
        for (const group of expired) {
            console.log(
                `  - ${group.id}  "${group.name ?? '(sem nome)'}"  vencido em ${formatExpiry(group.expiresAt)}`
            );
        }
    }

    if (truncated) {
        console.warn(
            `\nAviso: a consulta atingiu o teto de ${options.limit}; podem existir mais grupos. ` +
                `Rode novamente (ou aumente --limit) até não sobrar nenhum.`
        );
    }

    if (!options.apply) {
        if (expired.length > 0) {
            console.log('\nDRY-RUN: nada foi apagado. Rode com --apply para excluir.');
        }
        return;
    }

    if (expired.length > 0) {
        console.log('');
        const deleted = await deleteGroups(db, expired);
        console.log(`\nGrupos apagados: ${deleted}/${expired.length}`);
        if (deleted < expired.length) {
            process.exitCode = 1;
        }
    }

    if (options.invites) {
        const invites = await purgeInvites(db);
        console.log(`Convites vencidos apagados: ${invites}`);
    }
}

main().catch((error) => {
    console.error('Falhou:', error instanceof Error ? error.message : error);
    if (error instanceof Error && /credential|Could not load the default credentials/i.test(error.message)) {
        console.error(
            '\nConfigure uma credencial: --key <arquivo.json> ou GOOGLE_APPLICATION_CREDENTIALS.\n' +
                'Console: Firebase → Configurações do projeto → Contas de serviço → Gerar nova chave privada.'
        );
    }
    process.exitCode = 1;
});
