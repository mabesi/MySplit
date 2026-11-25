import { useEffect, useRef, useState } from 'react';

import {
    AuthSessionAdapter,
    firebaseAuthSession,
} from '../services/AuthSession';
import { logger } from '../utils/logger';

/**
 * Identidade anônima do usuário.
 *
 * Mantém o mesmo comportamento que estava dentro do GroupContext:
 * 1. restaura o uid salvo (para a UI funcionar offline antes do Auth resolver);
 * 2. quando o Auth responde, usa o uid do Firebase;
 * 3. sem usuário, entra anonimamente e persiste o uid.
 *
 * `userIdRef` acompanha o estado de forma síncrona porque callbacks antigos
 * (listeners de snapshot, fila) precisam do valor atual sem esperar re-render.
 */
export function useAuthSession(session: AuthSessionAdapter = firebaseAuthSession) {
    const [userId, setUserId] = useState('');
    const userIdRef = useRef(userId);

    useEffect(() => {
        userIdRef.current = userId;
    }, [userId]);

    // Restauração otimista a partir do storage local.
    useEffect(() => {
        let cancelled = false;

        session
            .getStoredUid()
            .then((storedUid) => {
                if (cancelled || !storedUid) return;
                logger.debug('[Auth] Restored user ID from storage:', storedUid);
                setUserId(storedUid);
            })
            .catch((error) => {
                logger.error('[Auth] Failed to load stored user ID:', error);
            });

        return () => {
            cancelled = true;
        };
    }, [session]);

    // Assinatura do Auth: uid existente ou entrada anônima.
    useEffect(() => {
        let cancelled = false;
        let unsubscribe: (() => void) | undefined;

        unsubscribe = session.subscribe(async (uid) => {
            if (cancelled) return;

            if (uid) {
                logger.debug('[Auth] User connected:', uid);
                setUserId(uid);
                await session.storeUid(uid);
                return;
            }

            logger.debug('[Auth] No user, attempting anonymous sign in');

            try {
                const storedUid = await session.getStoredUid();
                if (storedUid && !cancelled) setUserId(storedUid);

                const anonymousUid = await session.signInAnonymously();
                if (cancelled) return;

                setUserId(anonymousUid);
                await session.storeUid(anonymousUid);
            } catch (error) {
                logger.error('[Auth] Anonymous sign in failed (likely offline):', error);
            }
        });

        return () => {
            cancelled = true;
            unsubscribe?.();
        };
    }, [session]);

    return { userId, userIdRef };
}
