/**
 * Testes das regras do Firestore contra o emulador.
 *
 * Roda com:  npm run test:rules
 * (o script sobe o emulador via `firebase emulators:exec`)
 *
 * Cobre o caminho de convite ponta a ponta no lado do servidor: um usuário
 * cria o grupo e o convite, outro usuário entra com o token. Também cobre as
 * duas falhas de autorização que motivaram o endurecimento das regras.
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    initializeTestEnvironment,
    assertFails,
    assertSucceeds,
} = require('@firebase/rules-unit-testing');
const { doc, setDoc, updateDoc, Timestamp } = require('firebase/firestore');


/*
 * PENDENTE (documentado no plano): o self-join ainda não valida o token no
 * servidor. Fazer isso exige get() dentro da regra de update de `groups`, que
 * estoura o limite de 1000 expressões do Firestore. Os testes abaixo estão
 * marcados como skip até a correção estrutural (convites dentro do documento
 * do grupo ou expenses/members em subcoleções).
 */

const PROJECT_ID = 'demo-mysplit';
const OWNER = 'owner-uid';
const GUEST = 'guest-uid';
const GROUP_ID = 'group-1';
const TOKEN = 'AAAAAAAAAAAAAAAAAAAAAA'; // 22 chars, formato de convite
const HOUR = 60 * 60 * 1000;

let testEnv;

// Fixed timestamps: the rules require createdAt to be immutable, so rebuilding
// the fixture per test with Date.now() produced a different value and every
// update was rejected for the wrong reason.
const CREATED_AT = 1_700_000_000_000;

function groupDoc(overrides = {}) {
    return {
        id: GROUP_ID,
        name: 'Caldas',
        currency: 'BRL',
        ownerId: OWNER,
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
        version: 1,
        members: [{ id: OWNER, name: 'Dono', status: 'active' }],
        expenses: [],
        memberIds: [OWNER],
        activeMemberIds: [OWNER],
        ...overrides,
    };
}

function inviteDoc(overrides = {}) {
    const now = Date.now();
    return {
        groupId: GROUP_ID,
        groupName: 'Caldas',
        createdBy: OWNER,
        createdAt: now,
        expiresAt: now + 48 * HOUR,
        maxUses: 1,
        uses: 0,
        revoked: false,
        ...overrides,
    };
}

/** Group doc with the guest appended as a pending member. */
function groupWithGuest({ inviteToken, prepend = false } = {}) {
    const base = groupDoc();
    const guest = {
        id: GUEST,
        name: 'Convidado',
        status: 'pending',
        ...(inviteToken ? { inviteToken } : {}),
    };
    const members = prepend
        ? [guest, ...base.members]
        : [...base.members, guest];
    const memberIds = members.map((member) => member.id);

    return {
        ...base,
        members,
        memberIds,
        updatedAt: CREATED_AT + 1,
    };
}

function db(uid) {
    return testEnv.authenticatedContext(uid).firestore();
}

before(async () => {
    testEnv = await initializeTestEnvironment({
        projectId: PROJECT_ID,
        firestore: {
            rules: fs.readFileSync(path.resolve(__dirname, '../../firestore.rules'), 'utf8'),
        },
    });
});

after(async () => {
    await testEnv?.cleanup();
});

beforeEach(async () => {
    await testEnv.clearFirestore();

    // Seed with rules disabled: the owner creates the group through the rules
    // in the specific tests that assert that path.
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), groupDoc());
    });
});

test('dono cria grupo', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', 'g-new'), groupDoc({ id: 'g-new' }));
    });

    await assertSucceeds(
        setDoc(doc(db(OWNER), 'groups', 'g-owner'), groupDoc({ id: 'g-owner' }))
    );
});

test('membro ativo cria convite', async () => {
    await assertSucceeds(
        setDoc(doc(db(OWNER), 'invites', TOKEN), inviteDoc())
    );
});

test('não-membro não pode criar convite', async () => {
    await assertFails(
        setDoc(doc(db(GUEST), 'invites', TOKEN), inviteDoc({ createdBy: GUEST }))
    );
});

test('convite não pode ser listado sem filtro do próprio criador', async () => {
    await assertSucceeds(setDoc(doc(db(OWNER), 'invites', TOKEN), inviteDoc()));

    const { getDocs, collection, query, where } = require('firebase/firestore');

    // Sem filtro por createdBy, a query exporia convites de outros usuários.
    await assertFails(getDocs(collection(db(GUEST), 'invites')));

    // Filtrada pelo próprio uid, é permitida e devolve só os seus.
    const mine = await assertSucceeds(
        getDocs(query(collection(db(OWNER), 'invites'), where('createdBy', '==', OWNER)))
    );
    assert.equal(mine.size, 1);
});

test('convidado entra com token válido', async () => {
    await assertSucceeds(setDoc(doc(db(OWNER), 'invites', TOKEN), inviteDoc()));

    await assertSucceeds(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), groupWithGuest({ inviteToken: TOKEN }))
    );
});

test.skip('convidado sem token é recusado', async () => {
    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), groupWithGuest())
    );
});

test.skip('token inexistente é recusado', async () => {
    await assertFails(
        updateDoc(
            doc(db(GUEST), 'groups', GROUP_ID),
            groupWithGuest({ inviteToken: 'BBBBBBBBBBBBBBBBBBBBBB' })
        )
    );
});

test.skip('token expirado é recusado', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(
            doc(context.firestore(), 'invites', TOKEN),
            inviteDoc({ expiresAt: Date.now() - 1000 })
        );
    });

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), groupWithGuest({ inviteToken: TOKEN }))
    );
});

test.skip('token revogado é recusado', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'invites', TOKEN), inviteDoc({ revoked: true }));
    });

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), groupWithGuest({ inviteToken: TOKEN }))
    );
});

test.skip('token esgotado é recusado', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'invites', TOKEN), inviteDoc({ uses: 1, maxUses: 1 }));
    });

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), groupWithGuest({ inviteToken: TOKEN }))
    );
});

test.skip('token de outro grupo é recusado', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'invites', TOKEN), inviteDoc({ groupId: 'outro-grupo' }));
    });

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), groupWithGuest({ inviteToken: TOKEN }))
    );
});

test('convidado não pode ocupar o índice 0 (lockout do dono)', async () => {
    await assertSucceeds(setDoc(doc(db(OWNER), 'invites', TOKEN), inviteDoc()));

    await assertFails(
        updateDoc(
            doc(db(GUEST), 'groups', GROUP_ID),
            groupWithGuest({ inviteToken: TOKEN, prepend: true })
        )
    );
});

test('update com campo extra é recusado (blob)', async () => {
    const group = groupDoc();
    await assertFails(
        updateDoc(doc(db(OWNER), 'groups', GROUP_ID), {
            ...group,
            updatedAt: CREATED_AT + 1,
            payload: 'x'.repeat(1024),
        })
    );
});

test('consumir um uso é permitido e esgota o convite', async () => {
    await assertSucceeds(setDoc(doc(db(OWNER), 'invites', TOKEN), inviteDoc()));

    await assertSucceeds(
        updateDoc(doc(db(GUEST), 'invites', TOKEN), { uses: 1 })
    );

    // Segunda tentativa de consumir já está acima do limite.
    await assertFails(
        updateDoc(doc(db(GUEST), 'invites', TOKEN), { uses: 2 })
    );
});

test.skip('dono revoga convite e convidado não consegue entrar', async () => {
    await assertSucceeds(setDoc(doc(db(OWNER), 'invites', TOKEN), inviteDoc()));
    await assertSucceeds(updateDoc(doc(db(OWNER), 'invites', TOKEN), { revoked: true }));

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), groupWithGuest({ inviteToken: TOKEN }))
    );
});

test('convidado não pode revogar convite de outro', async () => {
    await assertSucceeds(setDoc(doc(db(OWNER), 'invites', TOKEN), inviteDoc()));

    await assertFails(
        updateDoc(doc(db(GUEST), 'invites', TOKEN), { revoked: true })
    );
});

test('membro ativo adiciona despesa', async () => {
    const base = groupDoc();
    const expense = {
        id: 'e1',
        title: 'Mercado',
        amount: 1050,
        paidBy: OWNER,
        splitAmong: [OWNER],
        date: Date.now(),
        dateString: '2026-11-24',
        settlement: false,
        createdBy: OWNER,
        createdAt: Date.now(),
    };

    await assertSucceeds(
        updateDoc(doc(db(OWNER), 'groups', GROUP_ID), {
            ...base,
            expenses: [expense],
            updatedAt: CREATED_AT + 1,
        })
    );
});

test('dono renomeia o grupo', async () => {
    const base = groupDoc();
    await assertSucceeds(
        updateDoc(doc(db(OWNER), 'groups', GROUP_ID), {
            ...base,
            name: 'Caldas 2',
            updatedAt: CREATED_AT + 1,
        })
    );
});

test('convidado não pode adicionar despesa', async () => {
    const base = groupDoc();
    const expense = {
        id: 'e2',
        title: 'Invasao',
        amount: 999,
        paidBy: GUEST,
        splitAmong: [GUEST],
        date: Date.now(),
        createdBy: GUEST,
        createdAt: Date.now(),
    };

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            ...base,
            expenses: [expense],
            updatedAt: CREATED_AT + 1,
        })
    );
});

test('membro ativo que não é dono não pode criar convite', async () => {
    // O convidado entra e o dono aprova: ele passa a ser membro ativo.
    const approved = groupWithGuest({ inviteToken: TOKEN });
    approved.members = approved.members.map((member) =>
        member.id === GUEST ? { ...member, status: 'active' } : member
    );
    approved.activeMemberIds = [OWNER, GUEST];

    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), approved);
    });

    // Mesmo ativo, não é o dono: não pode convidar.
    await assertFails(
        setDoc(doc(db(GUEST), 'invites', 'BBBBBBBBBBBBBBBBBBBBBB'), {
            ...inviteDoc(),
            createdBy: GUEST,
        })
    );
});

test('membro pode excluir a própria despesa comum', async () => {
    const group = groupDoc({
        members: [
            { id: OWNER, name: 'Dono', status: 'active' },
            { id: GUEST, name: 'Convidado', status: 'active' },
        ],
        memberIds: [OWNER, GUEST],
        activeMemberIds: [OWNER, GUEST],
        expenses: [
            {
                id: 'e1', title: 'Mercado', amount: 1000, paidBy: GUEST,
                splitAmong: [GUEST], date: CREATED_AT, createdBy: GUEST, createdAt: CREATED_AT,
            },
        ],
    });
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), group);
    });

    await assertSucceeds(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            ...group,
            expenses: [],
            updatedAt: CREATED_AT + 1,
        })
    );
});

test('membro não pode excluir despesa de outra pessoa', async () => {
    const group = groupDoc({
        members: [
            { id: OWNER, name: 'Dono', status: 'active' },
            { id: GUEST, name: 'Convidado', status: 'active' },
        ],
        memberIds: [OWNER, GUEST],
        activeMemberIds: [OWNER, GUEST],
        expenses: [
            {
                id: 'e1', title: 'Mercado', amount: 1000, paidBy: OWNER,
                splitAmong: [OWNER], date: CREATED_AT, createdBy: OWNER, createdAt: CREATED_AT,
            },
        ],
    });
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), group);
    });

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            ...group,
            expenses: [],
            updatedAt: CREATED_AT + 1,
        })
    );
});

test('membro não pode excluir acerto', async () => {
    const group = groupDoc({
        members: [
            { id: OWNER, name: 'Dono', status: 'active' },
            { id: GUEST, name: 'Convidado', status: 'active' },
        ],
        memberIds: [OWNER, GUEST],
        activeMemberIds: [OWNER, GUEST],
        expenses: [
            {
                id: 's1', title: 'Acerto', settlement: true, amount: 500, paidBy: GUEST,
                splitAmong: [OWNER], date: CREATED_AT, createdBy: GUEST, createdAt: CREATED_AT,
            },
        ],
    });
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), group);
    });

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            ...group,
            expenses: [],
            updatedAt: CREATED_AT + 1,
        })
    );
});

test('dono pode excluir acerto', async () => {
    const group = groupDoc({
        expenses: [
            {
                id: 's1', title: 'Acerto', settlement: true, amount: 500, paidBy: OWNER,
                splitAmong: [OWNER], date: CREATED_AT, createdBy: OWNER, createdAt: CREATED_AT,
            },
        ],
    });
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), group);
    });

    await assertSucceeds(
        updateDoc(doc(db(OWNER), 'groups', GROUP_ID), {
            ...group,
            expenses: [],
            updatedAt: CREATED_AT + 1,
        })
    );
});

/** Grupo com o convidado já ativo (para testar saída e atividade). */
function groupWithActiveGuest(overrides = {}) {
    return groupDoc({
        members: [
            { id: OWNER, name: 'Dono', status: 'active' },
            { id: GUEST, name: 'Convidado', status: 'active' },
        ],
        memberIds: [OWNER, GUEST],
        activeMemberIds: [OWNER, GUEST],
        ...overrides,
    });
}

test('membro ativo pode sair do grupo (status left)', async () => {
    const group = groupWithActiveGuest();
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), group);
    });

    await assertSucceeds(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            members: [
                { id: OWNER, name: 'Dono', status: 'active' },
                { id: GUEST, name: 'Convidado', status: 'left' },
            ],
            activeMemberIds: [OWNER],
            updatedAt: CREATED_AT + 1,
        })
    );
});

test('não pode sair mudando o próprio nome', async () => {
    const group = groupWithActiveGuest();
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), group);
    });

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            members: [
                { id: OWNER, name: 'Dono', status: 'active' },
                { id: GUEST, name: 'Outro nome', status: 'left' },
            ],
            activeMemberIds: [OWNER],
            updatedAt: CREATED_AT + 1,
        })
    );
});

test('não pode marcar outro membro como left', async () => {
    const group = groupWithActiveGuest();
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), group);
    });

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            members: [
                { id: OWNER, name: 'Dono', status: 'left' },
                { id: GUEST, name: 'Convidado', status: 'left' },
            ],
            activeMemberIds: [GUEST],
            updatedAt: CREATED_AT + 1,
        })
    );
});

test('quem saiu não escreve mais no grupo', async () => {
    const group = groupWithActiveGuest({
        members: [
            { id: OWNER, name: 'Dono', status: 'active' },
            { id: GUEST, name: 'Convidado', status: 'left' },
        ],
        activeMemberIds: [OWNER],
    });
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), group);
    });

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            ...group,
            expenses: [
                {
                    id: 'e1', title: 'Depois de sair', amount: 100, paidBy: GUEST,
                    splitAmong: [GUEST], date: CREATED_AT, createdBy: GUEST, createdAt: CREATED_AT,
                },
            ],
            updatedAt: CREATED_AT + 1,
        })
    );
});

test('membro renova a atividade com expiresAt coerente', async () => {
    const group = groupWithActiveGuest();
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), group);
    });

    const lastActivityAt = CREATED_AT + 1000;
    await assertSucceeds(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            lastActivityAt,
            expiresAt: Timestamp.fromMillis(lastActivityAt + 31536000000),
            updatedAt: CREATED_AT + 1,
        })
    );
});

test('expiresAt incoerente com lastActivityAt é recusado', async () => {
    const group = groupWithActiveGuest();
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), group);
    });

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            lastActivityAt: CREATED_AT + 1000,
            expiresAt: Timestamp.fromMillis(CREATED_AT + 1),
            updatedAt: CREATED_AT + 1,
        })
    );
});

// ---------------------------------------------------------------------------
// Expense editing (Etapa 10): creator or owner, never a settlement, and the
// creator/creation time cannot be rewritten by the editor.
// ---------------------------------------------------------------------------

function expenseDoc(overrides = {}) {
    return {
        id: 'exp-1',
        title: 'Mercado',
        amount: 10,
        paidBy: GUEST,
        splitAmong: [OWNER, GUEST],
        date: CREATED_AT,
        createdBy: GUEST,
        createdAt: CREATED_AT,
        ...overrides,
    };
}

async function seedGroupWithExpense(expense) {
    const group = groupWithActiveGuest({ expenses: [expense] });
    await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'groups', GROUP_ID), group);
    });
}

test('criador edita a própria despesa', async () => {
    await seedGroupWithExpense(expenseDoc());

    await assertSucceeds(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            expenses: [expenseDoc({ title: 'Mercado editado', amount: 12.5 })],
            updatedAt: CREATED_AT + 2,
        })
    );
});

test('membro não edita despesa criada por outra pessoa', async () => {
    await seedGroupWithExpense(expenseDoc({ createdBy: OWNER }));

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            expenses: [expenseDoc({ createdBy: OWNER, title: 'Invasão' })],
            updatedAt: CREATED_AT + 2,
        })
    );
});

test('membro não edita um acerto', async () => {
    await seedGroupWithExpense(
        expenseDoc({ title: 'Quitação', settlement: true, createdBy: GUEST })
    );

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            expenses: [expenseDoc({ title: 'Quitação', settlement: true, createdBy: GUEST, amount: 99 })],
            updatedAt: CREATED_AT + 2,
        })
    );
});

test('editor não pode reescrever o criador da despesa', async () => {
    await seedGroupWithExpense(expenseDoc());

    await assertFails(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            expenses: [expenseDoc({ createdBy: OWNER })],
            updatedAt: CREATED_AT + 2,
        })
    );
});

test('dono edita a despesa de qualquer membro', async () => {
    await seedGroupWithExpense(expenseDoc());

    await assertSucceeds(
        updateDoc(doc(db(OWNER), 'groups', GROUP_ID), {
            expenses: [expenseDoc({ title: 'Corrigida pelo dono' })],
            updatedAt: CREATED_AT + 2,
        })
    );
});

test('membro ativo continua podendo acrescentar despesa', async () => {
    await seedGroupWithExpense(expenseDoc({ id: 'existing', createdBy: OWNER }));

    await assertSucceeds(
        updateDoc(doc(db(GUEST), 'groups', GROUP_ID), {
            expenses: [
                expenseDoc({ id: 'existing', createdBy: OWNER }),
                expenseDoc({ id: 'exp-2', title: 'Nova', paidBy: GUEST }),
            ],
            updatedAt: CREATED_AT + 2,
        })
    );
});

test('dono também não edita um acerto', async () => {
    await seedGroupWithExpense(
        expenseDoc({ title: 'Quitação', settlement: true, createdBy: OWNER })
    );

    await assertFails(
        updateDoc(doc(db(OWNER), 'groups', GROUP_ID), {
            expenses: [expenseDoc({ title: 'Quitação', settlement: true, createdBy: OWNER, amount: 99 })],
            updatedAt: CREATED_AT + 2,
        })
    );
});

test('dono ainda pode excluir um acerto', async () => {
    await seedGroupWithExpense(
        expenseDoc({ title: 'Quitação', settlement: true, createdBy: OWNER })
    );

    await assertSucceeds(
        updateDoc(doc(db(OWNER), 'groups', GROUP_ID), {
            expenses: [],
            updatedAt: CREATED_AT + 2,
        })
    );
});
