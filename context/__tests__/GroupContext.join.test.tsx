import React from 'react';
import { Text, Pressable, View } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { GroupProvider, useGroup } from '../GroupContext';
import type { Group } from '../../types';

const mockGetGroup = jest.fn();

jest.mock('../../firebaseConfig', () => ({
    auth: { currentUser: { uid: 'user-1' } },
}));

jest.mock('firebase/auth', () => ({
    signInAnonymously: jest.fn(async () => ({ user: { uid: 'user-1' } })),
    onAuthStateChanged: jest.fn((_auth: unknown, cb: (user: { uid: string } | null) => void) => {
        cb({ uid: 'user-1' });
        return () => undefined;
    }),
}));

jest.mock('@react-native-community/netinfo', () => ({
    __esModule: true,
    default: {
        addEventListener: jest.fn(() => () => undefined),
        fetch: jest.fn(async () => ({ isConnected: true })),
    },
}));

jest.mock('../../services/FirebaseService', () => ({
    FirebaseService: jest.fn().mockImplementation(() => ({
        getGroup: (...args: unknown[]) => mockGetGroup(...args),
        getGroupsForUser: jest.fn(async () => []),
        subscribeToGroup: jest.fn(() => () => undefined),
    })),
}));

const group: Group = {
    id: 'g1',
    name: 'Caldas',
    ownerId: 'owner-1',
    currency: 'BRL',
    createdAt: 1,
    updatedAt: 1,
    version: 1,
    members: [
        { id: 'owner-1', name: 'Dono', status: 'active' },
        { id: 'member-2', name: 'Outro', status: 'active' },
    ],
    expenses: [],
    memberIds: ['owner-1', 'member-2'],
    activeMemberIds: ['owner-1', 'member-2'],
};

function Probe() {
    const { joinGroup, myGroups } = useGroup();
    const [status, setStatus] = React.useState('idle');

    return (
        <View>
            <Text testID="status">{status}</Text>
            <Text testID="my-groups">{myGroups.join(',')}</Text>
            <Pressable
                testID="join"
                onPress={async () => {
                    const result = await joinGroup('g1');
                    setStatus(result.status);
                }}
            >
                <Text>join</Text>
            </Pressable>
        </View>
    );
}

/**
 * Regressão de B1: abrir `/group/:id` sem nome não pode fingir que o usuário
 * entrou. Antes, `joinGroup` adicionava o grupo a `myGroups` sem enfileirar
 * nada; o snapshot seguinte removia e expulsava o usuário.
 */
describe('joinGroup sem nome (visitante)', () => {
    beforeEach(() => {
        mockGetGroup.mockReset();
        mockGetGroup.mockResolvedValue(group);
    });

    it('retorna needs_name e não adiciona o grupo a myGroups', async () => {
        const view = await render(
            <GroupProvider>
                <Probe />
            </GroupProvider>
        );

        await act(async () => {
            fireEvent.press(screen.getByTestId('join'));
        });

        await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('needs_name'));
        expect(screen.getByTestId('my-groups')).toHaveTextContent('');

        // Desmonta para limpar o intervalo do outbox e os listeners.
        view.unmount();
    });
});
