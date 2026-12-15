import { logger } from '../../utils/logger';
import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Image, Alert, ScrollView, Share } from 'react-native';
import { useRouter, Stack } from 'expo-router';
import { useGroup } from '../../context/GroupContext';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Clipboard from 'expo-clipboard';
import i18n from '../../i18n/translations';
import { ScreenWrapper } from '../../components/ScreenWrapper';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { formatCurrencyAmount, normalizeCurrency } from '../../utils/currency';
import { buildInviteUrl } from '../../utils/deepLink';
import { buildInviteShareMessage, buildInviteShareSubject } from '../../utils/inviteShare';
import {
    DEFAULT_INVITE_MAX_USES,
    DEFAULT_INVITE_TTL_HOURS,
    INVITE_MAX_USES_OPTIONS,
    INVITE_TTL_HOURS_OPTIONS,
    createInvite,
    getInvitesForGroup,
    isInviteUsable,
    revokeInvite,
} from '../../services/InviteService';
import type { Invite } from '../../types';

/**
 * Creates a small thumbnail. expo-image-manipulator is a native module, so it
 * is imported lazily: in a binary that does not include it yet, the picker's
 * own compressed base64 is used as a fallback instead of crashing the route.
 */
async function buildThumbnail(uri: string, fallbackBase64?: string | null): Promise<string | null> {
    try {
        const ImageManipulator = await import('expo-image-manipulator');
        const manipulated = await ImageManipulator.manipulateAsync(
            uri,
            [{ resize: { width: 96 } }],
            {
                compress: 0.35,
                format: ImageManipulator.SaveFormat.JPEG,
                base64: true
            }
        );

        if (manipulated.base64) {
            return `data:image/jpeg;base64,${manipulated.base64}`;
        }
    } catch (error) {
        logger.warn('[Image] Manipulator unavailable, using picker fallback:', error);
    }

    return fallbackBase64 ? `data:image/jpeg;base64,${fallbackBase64}` : null;
}

export default function SettingsScreen() {
    const router = useRouter();
    const { currentGroup, updateGroupImage, updateGroupCurrency, deleteGroup, leaveGroup, userId } = useGroup();
    const [imageUrl, setImageUrl] = useState('');
    const [showCurrencyPicker, setShowCurrencyPicker] = useState(false);
    const [savingImage, setSavingImage] = useState(false);
    const [showShareNotice, setShowShareNotice] = useState(false);
    const [pendingShareMessage, setPendingShareMessage] = useState<string | null>(null);
    const shareNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Invites: the share sheet sends a short-lived, revocable token instead of
    // the permanent group id.
    const [invites, setInvites] = useState<Invite[]>([]);
    const [copiedToken, setCopiedToken] = useState<string | null>(null);
    const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [copiedGroupId, setCopiedGroupId] = useState(false);
    const groupIdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [inviteTtlHours, setInviteTtlHours] = useState<number>(DEFAULT_INVITE_TTL_HOURS);
    const [inviteMaxUses, setInviteMaxUses] = useState<number>(DEFAULT_INVITE_MAX_USES);
    const [inviteBusy, setInviteBusy] = useState(false);
    const inviteBusyRef = useRef(false);

    const groupId = currentGroup?.id;

    // A ticking `now` keeps the remaining-time labels pure during render
    // (Date.now() must not be called from the render body).
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 60_000);
        return () => clearInterval(timer);
    }, []);

    const loadInvites = React.useCallback(async () => {
        if (!groupId || !userId) return;
        try {
            setInvites(await getInvitesForGroup(groupId, userId));
        } catch (error) {
            logger.warn('[Invites] Could not load invites:', error);
        }
    }, [groupId, userId]);

    useEffect(() => {
        if (!groupId || !userId) return;

        let cancelled = false;
        getInvitesForGroup(groupId, userId)
            .then((result) => {
                if (!cancelled) setInvites(result);
            })
            .catch((error) => {
                logger.warn('[Invites] Could not load invites:', error);
            });

        return () => {
            cancelled = true;
        };
    }, [groupId, userId]);

    useEffect(() => () => {
        if (shareNoticeTimer.current) clearTimeout(shareNoticeTimer.current);
        if (copyTimer.current) clearTimeout(copyTimer.current);
        if (groupIdTimer.current) clearTimeout(groupIdTimer.current);
    }, []);

    // Only open the native share sheet after the notice has been rendered and
    // painted, otherwise the sheet opens before the notice is visible.
    useEffect(() => {
        if (!pendingShareMessage) return;

        const message = pendingShareMessage;
        const subject = buildInviteShareSubject();
        const frame = requestAnimationFrame(() => {
            Share.share(
                { message, title: subject },
                { subject, dialogTitle: i18n.t('shareGroup') }
            )
                .catch((error) => logger.error('Error sharing group:', error))
                .finally(() => setPendingShareMessage(null));
        });

        return () => cancelAnimationFrame(frame);
    }, [pendingShareMessage]);

    const hideShareNotice = () => {
        if (shareNoticeTimer.current) {
            clearTimeout(shareNoticeTimer.current);
            shareNoticeTimer.current = null;
        }
        setShowShareNotice(false);
    };

    if (!currentGroup) {
        // A deep link or a reload can mount this screen before the group is
        // hydrated; a blank screen looks broken, so show the loading state.
        return (
            <ScreenWrapper>
                <View style={styles.center}>
                    <Text style={styles.loadingText}>{i18n.t('loading')}</Text>
                </View>
            </ScreenWrapper>
        );
    }


    const isOwner = currentGroup.ownerId === userId;
    const currency = currentGroup.currency ? normalizeCurrency(currentGroup.currency) : '';
    const canChangeCurrency = isOwner;
    const legacyImageTooLarge = !!currentGroup.imageUrl &&
        currentGroup.imageUrl.startsWith('data:') &&
        currentGroup.imageUrl.length > 200000;

    const pickImage = async () => {
        try {
            const result = await ImagePicker.launchImageLibraryAsync({
                mediaTypes: ImagePicker.MediaTypeOptions.Images,
                allowsEditing: true,
                aspect: [4, 3],
                quality: 0.1,
                base64: true,
                presentationStyle: ImagePicker.UIImagePickerPresentationStyle.FULL_SCREEN,
            });

            if (result.canceled) return;

            const asset = result.assets[0];
            const dataUri = await buildThumbnail(asset.uri, asset.base64);

            if (!dataUri) {
                Alert.alert(i18n.t('error'), i18n.t('imageProcessError'));
                return;
            }

            if (dataUri.length > 200000) {
                Alert.alert(i18n.t('error'), i18n.t('imageTooLarge'));
                return;
            }

            setImageUrl(dataUri);
        } catch (error) {
            logger.error('Failed to process group image:', error);
            Alert.alert(i18n.t('error'), i18n.t('imageProcessError'));
        }
    };

    const handleUpdateImage = async () => {
        if (!imageUrl || savingImage) return;
        setSavingImage(true);
        try {
            await updateGroupImage(imageUrl);
            setImageUrl('');
            Alert.alert(i18n.t('success'), i18n.t('imageUpdated'));
        } finally {
            setSavingImage(false);
        }
    };

    const shareNoticeFor = (invite: Invite) => {
        // Show the confirmation at the top of the screen so the share sheet
        // (anchored to the bottom) does not cover it.
        if (shareNoticeTimer.current) clearTimeout(shareNoticeTimer.current);
        setShowShareNotice(true);
        shareNoticeTimer.current = setTimeout(() => {
            shareNoticeTimer.current = null;
            setShowShareNotice(false);
        }, 12000);

        // The share sheet is opened by the effect above, once the notice has
        // been painted, so both appear at the same time.
        setPendingShareMessage(buildInviteShareMessage(currentGroup?.name ?? '', invite.id));
    };

    const shareInvite = async (invite: Invite) => {
        // The link is what makes the invite clickable in WhatsApp/Telegram; the
        // join page also exposes the raw code for channels that break links.
        await Clipboard.setStringAsync(buildInviteUrl(invite.id));
        shareNoticeFor(invite);
        logger.debug('[Invite] Share message prepared');
    };

    const createInviteNow = async (): Promise<Invite | null> => {
        if (!currentGroup || inviteBusyRef.current) return null;

        inviteBusyRef.current = true;
        setInviteBusy(true);

        try {
            const invite = await createInvite({
                groupId: currentGroup.id,
                groupName: currentGroup.name,
                createdBy: userId,
                ttlHours: inviteTtlHours,
                maxUses: inviteMaxUses,
            });
            await loadInvites();
            logger.debug('[Invite] Created invite');
            return invite;
        } catch (error) {
            logger.error('Error creating invite:', error);
            Alert.alert(i18n.t('error'), i18n.t('inviteInvalid'));
            return null;
        } finally {
            inviteBusyRef.current = false;
            setInviteBusy(false);
        }
    };

    // Sharing never creates an invite behind the owner's back: without an
    // active one, the alert offers to create it first.
    const handleShareGroup = async () => {
        if (!currentGroup || !isOwner) return;

        const active = invites.find((invite) => isInviteUsable(invite, Date.now()));
        if (!active) {
            Alert.alert(
                i18n.t('noActiveInviteTitle'),
                i18n.t('noActiveInviteMessage'),
                [
                    { text: i18n.t('cancel'), style: 'cancel' },
                    {
                        text: i18n.t('createInvite'),
                        onPress: async () => {
                            const invite = await createInviteNow();
                            if (invite) await shareInvite(invite);
                        }
                    }
                ]
            );
            return;
        }

        try {
            await shareInvite(active);
        } catch (error) {
            logger.error('Error sharing group:', error);
            Alert.alert(i18n.t('error'), i18n.t('inviteInvalid'));
        }
    };

    // "New invite" only creates it and lists it; sharing is its own action.
    const handleCreateInvite = async () => {
        await createInviteNow();
    };

    const handleCopyGroupId = async () => {
        if (!currentGroup) return;

        try {
            await Clipboard.setStringAsync(currentGroup.id);
            setCopiedGroupId(true);

            if (groupIdTimer.current) clearTimeout(groupIdTimer.current);
            groupIdTimer.current = setTimeout(() => {
                groupIdTimer.current = null;
                setCopiedGroupId(false);
            }, 2000);
        } catch (error) {
            logger.error('Error copying group id:', error);
        }
    };

    const handleCopyInvite = async (token: string) => {
        try {
            // Copy the clickable link; the token stays visible for manual use.
            await Clipboard.setStringAsync(buildInviteUrl(token));
            setCopiedToken(token);

            if (copyTimer.current) clearTimeout(copyTimer.current);
            copyTimer.current = setTimeout(() => {
                copyTimer.current = null;
                setCopiedToken(null);
            }, 2000);
        } catch (error) {
            logger.error('Error copying invite token:', error);
        }
    };

    const handleRevokeInvite = async (token: string) => {
        try {
            await revokeInvite(token);
            await loadInvites();
        } catch (error) {
            logger.error('Error revoking invite:', error);
        }
    };

    const activeInvites = invites.filter((invite) => isInviteUsable(invite, now));

    const remainingLabel = (expiresAt: number, reference: number): string => {
        const remaining = expiresAt - reference;
        if (remaining <= 0) return i18n.t('hoursShort', { hours: 0 });
        if (remaining < 60 * 60 * 1000) {
            return `${Math.max(1, Math.floor(remaining / 60000))}min`;
        }
        return i18n.t('hoursShort', { hours: Math.floor(remaining / (60 * 60 * 1000)) });
    };

    const handleDeleteGroup = () => {
        Alert.alert(
            i18n.t('deleteGroup'),
            i18n.t('confirmDeleteGroup'),
            [
                { text: i18n.t('cancel'), style: 'cancel' },
                {
                    text: i18n.t('delete'),
                    style: 'destructive',
                    onPress: async () => {
                        await deleteGroup();
                        router.replace('/');
                    }
                }
            ]
        );
    };

    return (
        <ScreenWrapper>
            <Stack.Screen options={{ headerShown: false }} />
            <View style={styles.header}>
                <TouchableOpacity
                    onPress={() => router.back()}
                    style={styles.backButton}
                    accessibilityRole="button"
                    accessibilityLabel={i18n.t('back')}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                    <Ionicons name="arrow-back" size={24} color="#F8FAFC" />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>{i18n.t('groupSettings')}</Text>
                <View style={{ width: 24 }} />
            </View>

            <ScrollView style={styles.content}>
                {/* Group Image */}
                {isOwner && (
                    <View style={styles.section}>
                        <Text style={styles.sectionTitle}>{i18n.t('updateImage')}</Text>
                        <View style={styles.card}>
                            <View style={styles.imageRow}>
                                <TouchableOpacity onPress={pickImage} style={styles.imagePlaceholder}>
                                    {imageUrl || currentGroup.imageUrl ? (
                                        <Image source={{ uri: imageUrl || currentGroup.imageUrl }} style={styles.image} />
                                    ) : (
                                        <Ionicons name="image-outline" size={32} color="#94A3B8" />
                                    )}
                                    <View style={styles.editBadge}>
                                        <Ionicons name="pencil" size={12} color="white" />
                                    </View>
                                </TouchableOpacity>
                                <View style={{ flex: 1, marginLeft: 16 }}>
                                    <Text style={styles.cardTitle}>{i18n.t('groupIcon')}</Text>
                                    <Text style={styles.cardSubtitle}>{i18n.t('tapToChange')}</Text>
                                </View>
                            </View>
                            {imageUrl && (
                                <TouchableOpacity
                                    style={[styles.saveButton, savingImage && { opacity: 0.7 }]}
                                    onPress={handleUpdateImage}
                                    disabled={savingImage}
                                >
                                    <Text style={styles.saveButtonText}>
                                        {savingImage ? `${i18n.t('save')}...` : i18n.t('saveImage')}
                                    </Text>
                                </TouchableOpacity>
                            )}
                            {legacyImageTooLarge && (
                                <Text style={styles.currencyNote}>{i18n.t('largeImageWarning')}</Text>
                            )}
                        </View>
                    </View>
                )}

                {/* Currency */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>{i18n.t('currency')}</Text>
                    <View style={styles.card}>
                        <TouchableOpacity
                            style={styles.menuItem}
                            onPress={() => canChangeCurrency && setShowCurrencyPicker(true)}
                            disabled={!canChangeCurrency}
                            accessibilityRole="button"
                            accessibilityLabel={currency ? `${i18n.t('currency')}: ${currency}` : i18n.t('currencyNotSet')}
                            accessibilityState={{ disabled: !canChangeCurrency }}
                        >
                            <View style={styles.menuIcon}>
                                <Ionicons name="cash-outline" size={20} color="#35b288" />
                            </View>
                            <View style={{ flex: 1 }}>
                                {currency ? (
                                    <>
                                        <Text style={styles.menuText}>{currency}</Text>
                                        <Text style={styles.cardSubtitle}>
                                            {formatCurrencyAmount(1234.56, currency, i18n.locale)}
                                        </Text>
                                    </>
                                ) : (
                                    <Text style={styles.currencyNotSetText}>{i18n.t('currencyNotSet')}</Text>
                                )}
                            </View>
                            {canChangeCurrency ? (
                                <Ionicons name="chevron-forward" size={20} color="#64748B" />
                            ) : (
                                <Ionicons name="lock-closed-outline" size={18} color="#64748B" />
                            )}
                        </TouchableOpacity>
                        {!canChangeCurrency && (
                            <Text style={styles.currencyNote}>{i18n.t('ownerOnlyCurrency')}</Text>
                        )}
                    </View>
                </View>

                {/* Members Navigation */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>{i18n.t('management')}</Text>
                    <View style={styles.card}>
                        <TouchableOpacity style={styles.menuItem} onPress={() => router.push('/group/members')}>
                            <View style={styles.menuIcon}>
                                <Ionicons name="people-outline" size={20} color="#6366F1" />
                            </View>
                            <Text style={styles.menuText}>{i18n.t('members')}</Text>
                            <Ionicons name="chevron-forward" size={20} color="#64748B" />
                        </TouchableOpacity>

                        {isOwner && (
                            <>
                                <View style={styles.divider} />

                                <TouchableOpacity style={styles.menuItem} onPress={handleShareGroup}>
                                    <View style={styles.menuIcon}>
                                        <Ionicons name="share-outline" size={20} color="#35b288" />
                                    </View>
                                    <Text style={styles.menuText}>{i18n.t('shareGroup')}</Text>
                                    <Ionicons name="chevron-forward" size={20} color="#64748B" />
                                </TouchableOpacity>
                            </>
                        )}

                        <View style={styles.divider} />

                        <TouchableOpacity
                            style={styles.menuItem}
                            onPress={handleCopyGroupId}
                            accessibilityRole="button"
                            accessibilityLabel={`${i18n.t('copyGroupId')}: ${currentGroup.id}`}
                        >
                            <View style={styles.menuIcon}>
                                <Ionicons name="finger-print-outline" size={20} color="#64748B" />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.menuText}>{i18n.t('groupIdLabel')}</Text>
                                <Text style={styles.groupIdValue} numberOfLines={1}>{currentGroup.id}</Text>
                            </View>
                            <Ionicons
                                name={copiedGroupId ? 'checkmark-circle-outline' : 'copy-outline'}
                                size={20}
                                color={copiedGroupId ? '#35b288' : '#64748B'}
                            />
                        </TouchableOpacity>
                    </View>
                </View>

                {/* Invites: only the owner may hand out invites. */}
                {isOwner && (
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>{i18n.t('inviteSection')}</Text>
                    <View style={styles.card}>
                        <View style={styles.inviteRow}>
                            <Text style={styles.inviteLabel}>{i18n.t('validFor')}</Text>
                            <View style={styles.inviteChips}>
                                {INVITE_TTL_HOURS_OPTIONS.map((hours) => (
                                    <TouchableOpacity
                                        key={`ttl-${hours}`}
                                        style={[styles.chip, inviteTtlHours === hours && styles.chipActive]}
                                        onPress={() => setInviteTtlHours(hours)}
                                        accessibilityRole="radio"
                                        accessibilityState={{ selected: inviteTtlHours === hours }}
                                        accessibilityLabel={i18n.t('hoursShort', { hours })}
                                        hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                                    >
                                        <Text style={[styles.chipText, inviteTtlHours === hours && styles.chipTextActive]}>
                                            {i18n.t('hoursShort', { hours })}
                                        </Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        </View>

                        <View style={styles.inviteRow}>
                            <Text style={styles.inviteLabel}>{i18n.t('usesLabel')}</Text>
                            <View style={styles.inviteChips}>
                                {INVITE_MAX_USES_OPTIONS.map((uses) => (
                                    <TouchableOpacity
                                        key={`uses-${uses}`}
                                        style={[styles.chip, inviteMaxUses === uses && styles.chipActive]}
                                        onPress={() => setInviteMaxUses(uses)}
                                        accessibilityRole="radio"
                                        accessibilityState={{ selected: inviteMaxUses === uses }}
                                        accessibilityLabel={String(uses)}
                                        hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                                    >
                                        <Text style={[styles.chipText, inviteMaxUses === uses && styles.chipTextActive]}>
                                            {uses}
                                        </Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        </View>

                        <TouchableOpacity
                            style={styles.menuItem}
                            onPress={handleCreateInvite}
                            disabled={inviteBusy}
                            accessibilityRole="button"
                            accessibilityLabel={i18n.t('createInvite')}
                        >
                            <View style={styles.menuIcon}>
                                <Ionicons name="add-circle-outline" size={20} color="#35b288" />
                            </View>
                            <Text style={styles.menuText}>{i18n.t('createInvite')}</Text>
                            <Ionicons name="chevron-forward" size={20} color="#64748B" />
                        </TouchableOpacity>

                        {activeInvites.length > 0 && (
                            <Text style={styles.subsectionTitle} accessibilityRole="header">
                                {i18n.t('activeInvites')}
                            </Text>
                        )}

                        {activeInvites.map((invite) => {
                            const copied = copiedToken === invite.id;

                            return (
                                <View key={invite.id} style={styles.inviteItem}>
                                    <TouchableOpacity
                                        style={styles.inviteCopyArea}
                                        onPress={() => handleCopyInvite(invite.id)}
                                        accessibilityRole="button"
                                        accessibilityLabel={`${i18n.t('copyInvite')}: ${invite.id}`}
                                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                    >
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.inviteToken}>{invite.id}</Text>
                                            <Text style={[styles.inviteMeta, copied && styles.inviteMetaCopied]}>
                                                {copied
                                                    ? i18n.t('copied')
                                                    : `${i18n.t('inviteExpiresIn', { time: remainingLabel(invite.expiresAt, now) })}  ·  ${i18n.t('inviteUsesLeft', { count: Math.max(0, invite.maxUses - invite.uses) })}`}
                                            </Text>
                                        </View>
                                        <Ionicons
                                            name={copied ? 'checkmark-circle-outline' : 'copy-outline'}
                                            size={22}
                                            color={copied ? '#35b288' : '#94A3B8'}
                                        />
                                    </TouchableOpacity>

                                    <TouchableOpacity
                                        onPress={() => handleRevokeInvite(invite.id)}
                                        accessibilityRole="button"
                                        accessibilityLabel={i18n.t('revokeInvite')}
                                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                    >
                                        <Ionicons name="close-circle-outline" size={22} color="#EF4444" />
                                    </TouchableOpacity>
                                </View>
                            );
                        })}

                        {activeInvites.length === 0 && (
                            <Text style={styles.inviteEmpty}>{i18n.t('noActiveInvites')}</Text>
                        )}
                    </View>
                </View>
                )}

                {/* Leave group (non-owners) */}
                {!isOwner && (
                    <View style={styles.section}>
                        <View style={styles.card}>
                            <TouchableOpacity
                                style={styles.menuItem}
                                onPress={() => {
                                    Alert.alert(
                                        i18n.t('leaveGroup'),
                                        i18n.t('leaveGroupConfirm'),
                                        [
                                            { text: i18n.t('cancel'), style: 'cancel' },
                                            {
                                                text: i18n.t('leaveGroup'),
                                                style: 'destructive',
                                                onPress: async () => {
                                                    const result = await leaveGroup();
                                                    if (!result.success) {
                                                        Alert.alert(i18n.t('error'), i18n.t('leaveBlockedBalance'));
                                                        return;
                                                    }
                                                    router.replace('/');
                                                }
                                            }
                                        ]
                                    );
                                }}
                                accessibilityRole="button"
                                accessibilityLabel={i18n.t('leaveGroup')}
                            >
                                <View style={styles.menuIcon}>
                                    <Ionicons name="exit-outline" size={20} color="#F59E0B" />
                                </View>
                                <Text style={[styles.menuText, { color: '#F59E0B' }]}>{i18n.t('leaveGroup')}</Text>
                                <Ionicons name="chevron-forward" size={20} color="#64748B" />
                            </TouchableOpacity>
                        </View>
                    </View>
                )}

                {/* Danger Zone */}
                {isOwner && (
                    <View style={styles.section}>
                        <View style={[styles.card, { borderColor: 'rgba(239, 68, 68, 0.3)', backgroundColor: 'rgba(239, 68, 68, 0.05)' }]}>
                            <TouchableOpacity
                                style={styles.menuItem}
                                onPress={handleDeleteGroup}
                                accessibilityRole="button"
                                accessibilityLabel={i18n.t('deleteGroup')}
                            >
                                <View style={[styles.menuIcon, { backgroundColor: 'rgba(239, 68, 68, 0.1)' }]}>
                                    <Ionicons name="trash-outline" size={20} color="#EF4444" />
                                </View>
                                <Text style={[styles.menuText, { color: '#EF4444' }]}>{i18n.t('deleteGroup')}</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                )}
            </ScrollView>

            {showShareNotice && (
                <TouchableOpacity
                    activeOpacity={0.9}
                    style={styles.shareNotice}
                    onPress={hideShareNotice}
                    accessibilityRole="alert"
                    accessibilityLiveRegion="polite"
                >
                    <Ionicons name="checkmark-circle" size={26} color="#16A34A" style={styles.shareNoticeIcon} />
                    <View style={styles.shareNoticeContent}>
                        <Text style={styles.shareNoticeTitle}>
                            {i18n.t('inviteLinkCopied')}
                        </Text>
                        <Text style={styles.shareNoticeMessage}>
                            {i18n.t('inviteLinkCopiedMessage')}
                        </Text>
                    </View>
                    <Ionicons name="close" size={20} color="#475569" style={styles.shareNoticeClose} />
                </TouchableOpacity>
            )}

            <CurrencyPicker
                visible={showCurrencyPicker}
                selected={currency}
                onSelect={(code) => {
                    if (!currentGroup.currency || currentGroup.expenses.length === 0) {
                        updateGroupCurrency(code);
                        return;
                    }

                    if (code === currentGroup.currency) return;

                    Alert.alert(
                        i18n.t('currency'),
                        i18n.t('changeCurrencyNoConversion'),
                        [
                            { text: i18n.t('cancel'), style: 'cancel' },
                            { text: i18n.t('yes'), onPress: () => updateGroupCurrency(code) }
                        ]
                    );
                }}
                onClose={() => setShowCurrencyPicker(false)}
            />
        </ScreenWrapper>
    );
}

const styles = StyleSheet.create({
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 12,
    },
    backButton: { padding: 4 },
    headerTitle: { fontSize: 18, fontWeight: 'bold', color: '#F8FAFC' },
    content: { flex: 1, padding: 16 },
    section: { marginBottom: 24 },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    loadingText: { color: '#94A3B8', fontSize: 15 },
    sectionTitle: { fontSize: 14, fontWeight: '600', color: '#94A3B8', marginBottom: 12, textTransform: 'uppercase', letterSpacing: 1 },
    inviteRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
    inviteLabel: { color: '#94A3B8', fontSize: 13 },
    inviteChips: { flexDirection: 'row', gap: 8 },
    chip: { paddingHorizontal: 12, minHeight: 32, justifyContent: 'center', borderRadius: 10, backgroundColor: '#334155' },
    chipActive: { backgroundColor: '#4F46E5' },
    chipText: { color: '#CBD5E1', fontSize: 13, fontWeight: '600' },
    chipTextActive: { color: '#F8FAFC' },
    inviteItem: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, marginTop: 12, borderTopWidth: 1, borderTopColor: '#334155' },
    inviteToken: { color: '#F8FAFC', fontSize: 14, fontVariant: ['tabular-nums'] },
    inviteMeta: { color: '#94A3B8', fontSize: 12, marginTop: 2 },
    groupIdValue: { color: '#94A3B8', fontSize: 12, marginTop: 2, fontVariant: ['tabular-nums'] },
    subsectionTitle: { color: '#94A3B8', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 16, marginBottom: 4 },
    inviteCopyArea: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
    inviteMetaCopied: { color: '#35B288' },
    inviteEmpty: { color: '#94A3B8', fontSize: 13, marginTop: 12 },
    card: { backgroundColor: '#1E293B', borderRadius: 16, padding: 16, borderWidth: 1, borderColor: '#334155' },
    imageRow: { flexDirection: 'row', alignItems: 'center' },
    imagePlaceholder: { width: 64, height: 64, borderRadius: 20, backgroundColor: '#334155', justifyContent: 'center', alignItems: 'center', overflow: 'visible' },
    image: { width: 64, height: 64, borderRadius: 20 },
    editBadge: { position: 'absolute', bottom: -4, right: -4, backgroundColor: '#4F46E5', width: 24, height: 24, borderRadius: 12, justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: '#1E293B' },
    cardTitle: { fontSize: 16, fontWeight: '600', color: '#F8FAFC' },
    cardSubtitle: { fontSize: 13, color: '#94A3B8', marginTop: 2 },
    currencyNote: { fontSize: 12, color: '#94A3B8', paddingHorizontal: 12, paddingBottom: 12, lineHeight: 17 },
    currencyNotSetText: { fontSize: 16, color: '#94A3B8', fontWeight: '500' },
    saveButton: { marginTop: 16, backgroundColor: '#35b288', padding: 12, borderRadius: 12, alignItems: 'center' },
    saveButtonText: { color: '#0F172A', fontWeight: 'bold' },
    menuItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
    menuIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: 'rgba(99, 102, 241, 0.1)', justifyContent: 'center', alignItems: 'center', marginRight: 12 },
    menuText: { flex: 1, fontSize: 16, color: '#F8FAFC', fontWeight: '500' },
    divider: { height: 1, backgroundColor: '#334155', marginVertical: 12 },
    shareNotice: {
        position: 'absolute',
        top: 56,
        left: 16,
        right: 16,
        flexDirection: 'row',
        alignItems: 'flex-start',
        backgroundColor: '#FFFFFF',
        borderRadius: 16,
        borderWidth: 2,
        borderColor: '#35b288',
        padding: 16,
        zIndex: 1000,
        elevation: 1000,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.5,
        shadowRadius: 16,
    },
    shareNoticeIcon: { marginRight: 10, marginTop: 1 },
    shareNoticeContent: { flex: 1 },
    shareNoticeTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
    shareNoticeMessage: { fontSize: 14, color: '#1E293B', marginTop: 6, lineHeight: 20, fontWeight: '600' },
    shareNoticeClose: { marginLeft: 10, marginTop: 1 },
});
