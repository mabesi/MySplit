import React from 'react';
import { Text, View } from 'react-native';
import { render, screen, waitFor } from '@testing-library/react-native';

import { useAuthSession } from '../useAuthSession';
import type { AuthSessionAdapter } from '../../services/AuthSession';

// O adaptador real inicializa Firebase no import; nos testes usamos o fake.
jest.mock('../../firebaseConfig', () => ({ auth: { currentUser: null } }));
jest.mock('firebase/auth', () => ({
    onAuthStateChanged: jest.fn(() => () => undefined),
    signInAnonymously: jest.fn(async () => ({ user: { uid: 'anon' } })),
}));



function makeSession(overrides: Partial<AuthSessionAdapter> = {}): AuthSessionAdapter {
    return {
        getStoredUid: jest.fn(async () => null),
        storeUid: jest.fn(async () => undefined),
        subscribe: jest.fn(() => () => undefined),
        signInAnonymously: jest.fn(async () => 'anon-uid'),
        ...overrides,
    };
}

let capturedRef: { current: string } | null = null;

function Probe({ session }: { session: AuthSessionAdapter }) {
    const { userId, userIdRef } = useAuthSession(session);

    React.useEffect(() => {
        capturedRef = userIdRef;
    }, [userIdRef]);

    return (
        <View>
            <Text testID="uid">{userId}</Text>
        </View>
    );
}

async function renderProbe(session: AuthSessionAdapter) {
    const view = await render(<Probe session={session} />);
    return view;
}

describe('useAuthSession', () => {
    it('restaura o uid salvo antes do Auth responder', async () => {
        const session = makeSession({ getStoredUid: jest.fn(async () => 'stored-uid') });

        await renderProbe(session);

        await waitFor(() => expect(screen.getByTestId('uid')).toHaveTextContent('stored-uid'));
    });

    it('usa o uid do Auth quando há usuário conectado', async () => {
        const storeUid = jest.fn(async () => undefined);
        const session = makeSession({
            subscribe: jest.fn((onUser: (uid: string | null) => void) => {
                onUser('firebase-uid');
                return () => undefined;
            }),
            storeUid,
        });

        await renderProbe(session);

        await waitFor(() => expect(screen.getByTestId('uid')).toHaveTextContent('firebase-uid'));
        await waitFor(() => expect(storeUid).toHaveBeenCalledWith('firebase-uid'));
    });

    it('entra anonimamente quando não há usuário', async () => {
        const session = makeSession({
            subscribe: jest.fn((onUser: (uid: string | null) => void) => {
                onUser(null);
                return () => undefined;
            }),
            signInAnonymously: jest.fn(async () => 'new-anon'),
        });

        await renderProbe(session);

        await waitFor(() => expect(screen.getByTestId('uid')).toHaveTextContent('new-anon'));
        expect(session.signInAnonymously).toHaveBeenCalledTimes(1);
    });

    it('mantém o uid salvo quando a entrada anônima falha (offline)', async () => {
        const session = makeSession({
            getStoredUid: jest.fn(async () => 'offline-uid'),
            subscribe: jest.fn((onUser: (uid: string | null) => void) => {
                onUser(null);
                return () => undefined;
            }),
            signInAnonymously: jest.fn(async () => {
                throw new Error('network down');
            }),
        });

        await renderProbe(session);

        await waitFor(() => expect(screen.getByTestId('uid')).toHaveTextContent('offline-uid'));
    });

    it('cancela a assinatura no unmount', async () => {
        const unsubscribe = jest.fn();
        const session = makeSession({
            subscribe: jest.fn(() => unsubscribe),
        });

        const view = await renderProbe(session);
        await waitFor(() => expect(session.subscribe).toHaveBeenCalled());

        view.unmount();

        await waitFor(() => expect(unsubscribe).toHaveBeenCalled());
    });

    it('a ref acompanha o estado para callbacks síncronos', async () => {
        const session = makeSession({
            subscribe: jest.fn((onUser: (uid: string | null) => void) => {
                onUser('ref-uid');
                return () => undefined;
            }),
        });

        await renderProbe(session);

        await waitFor(() => expect(capturedRef?.current).toBe('ref-uid'));
    });
});
