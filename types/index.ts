export interface Member {
    id: string;
    name: string;
    email?: string;
    avatarUrl?: string;
    status?: 'active' | 'pending' | 'left';
    // Manual members created by the group owner. A real account can assume one
    // same-name virtual member when the owner approves the join request.
    virtual?: boolean;
    // Token of the invite used by this member to join. Stored so Firestore
    // Rules can validate the invite server-side once they are locked down.
    // Ignored by the app.
    inviteToken?: string;
}

export interface Invite {
    /** Token is also the document id. */
    id: string;
    groupId: string;
    /** Denormalized so the join screen can show the group before membership. */
    groupName: string;
    createdBy: string;
    createdAt: number;
    expiresAt: number;
    maxUses: number;
    uses: number;
    revoked: boolean;
}

export interface Expense {
    id: string;
    title: string;
    amount: number;
    paidBy: string; // Member ID
    splitAmong: string[]; // Member IDs
    date: number; // Timestamp used for sorting and legacy compatibility
    dateString?: string; // Calendar date YYYY-MM-DD used for display
    // Explicit marker for settlement entries. Legacy rows do not have it and
    // are recognized by their translated title.
    settlement?: boolean;
    createdBy: string; // Member ID who created the expense
    createdAt: number;
}

export interface Group {
    id: string;
    name: string;
    currency?: string; // ISO 4217 code; one currency per group
    imageUrl?: string;
    ownerId: string;
    createdAt: number;
    updatedAt: number;
    version: number; // For optimistic concurrency or migration
    members: Member[];
    expenses: Expense[];
    // Derived from `members` and used by Firestore Rules to check membership
    // cheaply (rules cannot iterate over an array of member objects).
    memberIds: string[];
    activeMemberIds: string[];
    // Retenção por inatividade: lastActivityAt é renovado no máximo 1x/mês e
    // expiresAt é apagado pelo TTL policy do Firestore.
    lastActivityAt?: number;
    expiresAt?: number;
}

export type GroupUpdate = Partial<Omit<Group, 'id' | 'createdAt' | 'version'>>;
