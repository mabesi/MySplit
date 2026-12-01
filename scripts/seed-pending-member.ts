/// <reference types="node" />
/**
 * Cria um pedido de entrada pendente num grupo, para o E2E de aprovar/rejeitar.
 *
 * O app só mantém uma sessão anônima por instalação; para testar o fluxo de
 * aprovação em um único aparelho é preciso uma segunda conta. Este script faz
 * isso sem service account: entra anonimamente na Auth REST e usa as mesmas
 * regras do Firestore que um convidado usaria (append de si mesmo como
 * `pending`).
 *
 * Uso:
 *   npx tsx scripts/seed-pending-member.ts --group <groupId> --name "Pendente A"
 *   npx tsx scripts/seed-pending-member.ts --group <groupId> --name "Pendente B" --token <convite>
 *
 * O `groupId` aparece em Ajustes do grupo, na linha com ícone de digital (toque para copiar).
 * Ferramenta de teste: cria uma conta anônima real no projeto e um pedido que
 * deve ser aprovado/rejeitado (e o grupo excluído) ao fim do fluxo.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_NAME = 'Pendente E2E';

interface Options {
    groupId?: string;
    name: string;
    token?: string;
    project: string;
    apiKey: string;
    help: boolean;
}

/** Lê uma chave `EXPO_PUBLIC_*` do ambiente ou do .env do repo. */
function readEnv(name: string): string | undefined {
    if (process.env[name]) return process.env[name];

    const envPath = join(ROOT, '.env');
    if (!existsSync(envPath)) return undefined;

    const line = readFileSync(envPath, 'utf8')
        .split('\n')
        .find((entry) => entry.trim().startsWith(`${name}=`));
    return line?.slice(line.indexOf('=') + 1).trim();
}

function parseArgs(argv: string[]): Options {
    const options: Options = {
        name: DEFAULT_NAME,
        project: readEnv('EXPO_PUBLIC_FIREBASE_PROJECT_ID') ?? '',
        apiKey: readEnv('EXPO_PUBLIC_FIREBASE_API_KEY') ?? '',
        help: false,
    };

    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        const next = () => {
            const value = argv[index + 1];
            if (!value) throw new Error(`${arg} precisa de um valor`);
            index += 1;
            return value;
        };

        switch (arg) {
            case '--group':
                options.groupId = next();
                break;
            case '--name':
                options.name = next();
                break;
            case '--token':
                options.token = next();
                break;
            case '--project':
                options.project = next();
                break;
            case '--api-key':
                options.apiKey = next();
                break;
            case '--help':
            case '-h':
                options.help = true;
                break;
            default:
                throw new Error(`Argumento desconhecido: ${arg}`);
        }
    }

    return options;
}

function printHelp() {
    console.log(`Cria um pedido de entrada pendente (E2E de aprovar/rejeitar)

Uso:
  npx tsx scripts/seed-pending-member.ts --group <groupId> [opções]

Opções:
  --group <id>        Grupo de destino (obrigatório; aparece no app como ID)
  --name <nome>       Nome exibido no pedido (padrão "${DEFAULT_NAME}")
  --token <convite>   Token do convite, gravado no membro (opcional)
  --project <id>      Projeto Firebase (padrão do .env)
  --api-key <key>     API key pública (padrão do .env)
  --help              Esta ajuda
`);
}

function toMapValue(member: { id: string; name: string; status: string; inviteToken?: string }) {
    const fields: Record<string, unknown> = {
        id: { stringValue: member.id },
        name: { stringValue: member.name },
        status: { stringValue: member.status },
    };
    if (member.inviteToken) {
        fields.inviteToken = { stringValue: member.inviteToken };
    }
    return { mapValue: { fields } };
}

async function signInAnonymously(apiKey: string): Promise<{ idToken: string; localId: string }> {
    const response = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(apiKey)}`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ returnSecureToken: true }),
        }
    );
    const body = (await response.json()) as {
        idToken?: string;
        localId?: string;
        error?: { message?: string };
    };
    if (!response.ok || !body.idToken || !body.localId) {
        throw new Error(`Falha ao entrar anonimamente: ${body.error?.message ?? response.status}`);
    }
    return { idToken: body.idToken, localId: body.localId };
}

async function main() {
    const options = parseArgs(process.argv.slice(2));

    if (options.help) {
        printHelp();
        return;
    }
    if (!options.groupId) throw new Error('--group é obrigatório');
    if (!options.project) throw new Error('Projeto não definido (use --project)');
    if (!options.apiKey) throw new Error('API key não definida (use --api-key)');

    const { idToken, localId } = await signInAnonymously(options.apiKey);
    const baseUrl = `https://firestore.googleapis.com/v1/projects/${options.project}/databases/(default)/documents/groups/${options.groupId}`;

    const currentResponse = await fetch(baseUrl, {
        headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!currentResponse.ok) {
        throw new Error(`Grupo não encontrado ou sem acesso (${currentResponse.status})`);
    }

    const current = (await currentResponse.json()) as {
        fields?: {
            members?: { arrayValue?: { values?: unknown[] } };
            memberIds?: { arrayValue?: { values?: unknown[] } };
        };
    };

    const memberValues = current.fields?.members?.arrayValue?.values ?? [];
    const memberIdValues = current.fields?.memberIds?.arrayValue?.values ?? [];

    const memberIds = memberIdValues.map((value) => (value as { stringValue?: string }).stringValue);
    if (memberIds.includes(localId)) {
        throw new Error('A conta do script já é membro desse grupo');
    }

    const names = memberValues.map(
        (value) => (value as { mapValue?: { fields?: { name?: { stringValue?: string } } } })
            .mapValue?.fields?.name?.stringValue ?? ''
    );
    if (names.some((name) => name.toLowerCase() === options.name.toLowerCase())) {
        throw new Error(`Já existe um membro chamado "${options.name}"`);
    }

    const nextMembers = [...memberValues, toMapValue({
        id: localId,
        name: options.name,
        status: 'pending',
        ...(options.token ? { inviteToken: options.token } : {}),
    })];
    const nextMemberIds = [...memberIdValues, { stringValue: localId }];

    const patchUrl = `${baseUrl}?updateMask.fieldPaths=members&updateMask.fieldPaths=memberIds&updateMask.fieldPaths=updatedAt`;
    const patchResponse = await fetch(patchUrl, {
        method: 'PATCH',
        headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            fields: {
                members: { arrayValue: { values: nextMembers } },
                memberIds: { arrayValue: { values: nextMemberIds } },
                updatedAt: { integerValue: String(Date.now()) },
            },
        }),
    });

    if (!patchResponse.ok) {
        const body = await patchResponse.text();
        throw new Error(`Falha ao criar o pedido pendente (${patchResponse.status}): ${body}`);
    }

    console.log(`Pedido pendente criado: "${options.name}" (${localId.slice(0, 8)}...) no grupo ${options.groupId}`);
}

main().catch((error) => {
    console.error('Falhou:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
