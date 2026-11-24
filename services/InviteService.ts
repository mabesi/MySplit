import {
    collection,
    doc,
    getDoc,
    getDocs,
    query,
    runTransaction,
    setDoc,
    updateDoc,
    where,
} from 'firebase/firestore';

import { db } from '../firebaseConfig';
import { logger } from '../utils/logger';
import type { Invite } from '../types';

/**
 * Invites are short-lived, revocable capabilities.
 *
 * The token is the document id and is the only thing the guest receives. It is
 * generated with a CSPRNG (16 bytes -> 22 base64url chars) because the previous
 * group id came from `Math.random`, which is predictable.
 *
 * Server-side enforcement lives in Firestore Rules and is intentionally not
 * deployed yet (rules are open during development); this service validates the
 * invite before joining so the app behaves correctly regardless.
 */

export const INVITE_TTL_HOURS_OPTIONS = [48, 24, 12, 6] as const;
export const DEFAULT_INVITE_TTL_HOURS = 48;
export const INVITE_MAX_USES_OPTIONS = [1, 2, 3, 4, 5] as const;
export const DEFAULT_INVITE_MAX_USES = 1;

const TOKEN_BYTES = 16;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const TOKEN_REGEX = /^[A-Za-z0-9_-]{22}$/;
const COLLECTION = 'invites';

export function bytesToBase64Url(bytes: Uint8Array): string {
    let out = '';

    for (let i = 0; i < bytes.length; i += 3) {
        const b0 = bytes[i];
        const b1 = i + 1 < bytes.length ? bytes[i + 1] : undefined;
        const b2 = i + 2 < bytes.length ? bytes[i + 2] : undefined;

        out += ALPHABET[b0 >> 2];

        if (b1 === undefined) {
            out += ALPHABET[(b0 & 0b11) << 4];
            break;
        }

        out += ALPHABET[((b0 & 0b11) << 4) | (b1 >> 4)];

        if (b2 === undefined) {
            out += ALPHABET[(b1 & 0b1111) << 2];
            break;
        }

        out += ALPHABET[((b1 & 0b1111) << 2) | (b2 >> 6)];
        out += ALPHABET[b2 & 0b111111];
    }

    return out;
}

export function generateInviteToken(): string {
    return bytesToBase64Url(randomTokenBytes());
}

/**
 * expo-crypto is a native module, so a dev client built before it was added
 * cannot load it. Requiring it blindly throws (and surfaces a LogBox error), so
 * we probe for the native module first. Production builds always include it; in
 * development we keep the app usable with an insecure fallback.
 */
function randomTokenBytes(): Uint8Array {
    let nativeAvailable = false;

    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional native module, loaded lazily
        const core = require('expo-modules-core');
        nativeAvailable = core.requireOptionalNativeModule('ExpoCrypto') != null;
    } catch {
        nativeAvailable = false;
    }

    if (nativeAvailable) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional native module, loaded lazily
        const Crypto = require('expo-crypto');
        return Crypto.getRandomBytes(TOKEN_BYTES);
    }

    if (!__DEV__) {
        throw new Error('expo-crypto is required to generate invite tokens');
    }

    logger.warn('[Invite] expo-crypto unavailable; using insecure dev fallback. Build a new dev client.');
    const bytes = new Uint8Array(TOKEN_BYTES);
    for (let index = 0; index < TOKEN_BYTES; index += 1) {
        bytes[index] = Math.floor(Math.random() * 256);
    }
    return bytes;
}

/**
 * Invite tokens are 22 chars [A-Za-z0-9_-]. Legacy group ids are longer base36
 * strings, so the two formats can be told apart without asking the server.
 */
export function isInviteToken(value: string): boolean {
    return TOKEN_REGEX.test(value.trim());
}

export function isInviteUsable(invite: Invite | null | undefined, now: number = Date.now()): boolean {
    if (!invite) return false;
    if (invite.revoked) return false;
    if (invite.expiresAt <= now) return false;
    if (invite.uses >= invite.maxUses) return false;
    return true;
}

export function inviteUsesLeft(invite: Invite): number {
    return Math.max(0, invite.maxUses - invite.uses);
}

export interface CreateInviteParams {
    groupId: string;
    groupName: string;
    createdBy: string;
    ttlHours?: number;
    maxUses?: number;
}

export function buildInvite(params: CreateInviteParams, token: string, now: number): Invite {
    const ttlHours = params.ttlHours ?? DEFAULT_INVITE_TTL_HOURS;
    const maxUses = params.maxUses ?? DEFAULT_INVITE_MAX_USES;

    return {
        id: token,
        groupId: params.groupId,
        groupName: params.groupName,
        createdBy: params.createdBy,
        createdAt: now,
        expiresAt: now + ttlHours * 60 * 60 * 1000,
        maxUses,
        uses: 0,
        revoked: false,
    };
}

export async function createInvite(params: CreateInviteParams): Promise<Invite> {
    const invite = buildInvite(params, generateInviteToken(), Date.now());

    await setDoc(doc(db, COLLECTION, invite.id), {
        groupId: invite.groupId,
        groupName: invite.groupName,
        createdBy: invite.createdBy,
        createdAt: invite.createdAt,
        expiresAt: invite.expiresAt,
        maxUses: invite.maxUses,
        uses: invite.uses,
        revoked: invite.revoked,
    });

    return invite;
}

function toInvite(id: string, data: Record<string, unknown>): Invite {
    return {
        id,
        groupId: String(data.groupId ?? ''),
        groupName: String(data.groupName ?? ''),
        createdBy: String(data.createdBy ?? ''),
        createdAt: Number(data.createdAt ?? 0),
        expiresAt: Number(data.expiresAt ?? 0),
        maxUses: Number(data.maxUses ?? 0),
        uses: Number(data.uses ?? 0),
        revoked: data.revoked === true,
    };
}

export async function getInvite(token: string): Promise<Invite | null> {
    const snapshot = await getDoc(doc(db, COLLECTION, token.trim()));
    if (!snapshot.exists()) return null;
    return toInvite(snapshot.id, snapshot.data() as Record<string, unknown>);
}

/**
 * Returns the invites this user created for a group (active, exhausted and
 * revoked). The query is constrained by `createdBy` because the Firestore rule
 * only allows listing your own invites; the group filter is applied here to
 * avoid needing a composite index.
 */
export async function getInvitesForGroup(groupId: string, createdBy: string): Promise<Invite[]> {
    if (!createdBy) return [];

    const snapshot = await getDocs(
        query(collection(db, COLLECTION), where('createdBy', '==', createdBy))
    );

    return snapshot.docs
        .map((item) => toInvite(item.id, item.data() as Record<string, unknown>))
        .filter((invite) => invite.groupId === groupId)
        .sort((a, b) => b.createdAt - a.createdAt);
}

export async function revokeInvite(token: string): Promise<void> {
    await updateDoc(doc(db, COLLECTION, token.trim()), { revoked: true });
}

/**
 * Counts one use after a successful join. Best effort: a failure here must not
 * undo the join, it only allows the invite to be reused one extra time.
 */
export async function consumeInvite(token: string): Promise<void> {
    const reference = doc(db, COLLECTION, token.trim());

    try {
        await runTransaction(db, async (transaction) => {
            const snapshot = await transaction.get(reference);
            if (!snapshot.exists()) return;

            const current = Number((snapshot.data() as Record<string, unknown>).uses ?? 0);
            transaction.update(reference, { uses: current + 1 });
        });
    } catch (error) {
        logger.warn('[Invite] Could not record invite usage:', error);
    }
}
