import AsyncStorage from '@react-native-async-storage/async-storage';
import { onAuthStateChanged, signInAnonymously } from 'firebase/auth';

// @ts-ignore
import { auth as firebaseAuth } from '../firebaseConfig';

/**
 * Seam da sessão de autenticação.
 *
 * O app usa Auth anônimo: o uid é a identidade inteira do usuário. Isolar isso
 * num adaptador permite testar a restauração/entrada sem inicializar Firebase.
 */
export interface AuthSessionAdapter {
    getStoredUid(): Promise<string | null>;
    storeUid(uid: string): Promise<void>;
    /** Notifica com o uid atual, ou null quando não há usuário. */
    subscribe(onUser: (uid: string | null) => void): () => void;
    signInAnonymously(): Promise<string>;
}

export function createFirebaseAuthSession(): AuthSessionAdapter {
    return {
        async getStoredUid() {
            return AsyncStorage.getItem('uid');
        },

        async storeUid(uid: string) {
            await AsyncStorage.setItem('uid', uid);
        },

        subscribe(onUser) {
            // @ts-ignore -- the RN build types differ from the web ones
            return onAuthStateChanged(firebaseAuth, (user) => onUser(user?.uid ?? null));
        },

        async signInAnonymously() {
            // @ts-ignore
            const credential = await signInAnonymously(firebaseAuth);
            return credential.user.uid;
        },
    };
}

/** Instância única: usada como default do hook para não recriar a cada render. */
export const firebaseAuthSession = createFirebaseAuthSession();
