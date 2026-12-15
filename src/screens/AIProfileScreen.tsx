/**
 * AIProfileScreen — profile page for an AI character.
 *
 * Mirrors the user's My Profile screen but for the AI partner itself:
 *   - Header: AI name + description + avatar (top-right)
 *   - Creator badge (creator avatar + name) under the AI name → opens the
 *     creator's profile page (My Profile tab) when tapped
 *   - Creator-only "Edit AI Profile and Settings" pill (above the action row,
 *     hidden from other users — they are forbidden from editing characters
 *     they don't own)
 *   - Primary Chat button + small rounded Like / Save buttons
 *   - Stats row: Likes · Chats (Likes counts profile likes + image likes)
 *   - Icon-only tab bar: Images | Forks
 *   - Images tab: every gallery image (including the avatar) rendered as a
 *     POST with like + comment buttons — any user can interact, read the
 *     others' comments, and see the like count
 *   - Forks tab: the other forks of the same AI character (same base name),
 *     tappable to open their own profile
 *
 * Reached from the Characters screen by tapping an AI character card.
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Image,
  ActivityIndicator,
} from 'react-native';
import type { ImageStyle, StyleProp } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute, RouteProp, useFocusEffect } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAppTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/AppToastContext';
import { useAppAlert } from '../contexts/AppAlertContext';
import { ThemedView } from '../components/themed/ThemedView';
import { ThemedEmptyState } from '../components/themed/ThemedEmptyState';
import { TAB_BAR_CONTENT_PAD } from '../components/navigation/GlassTabBar';
import { hapticLightPress } from '../utils/haptics';
import { hexToRgba } from '../utils/colorUtils';
import { parseTags } from '../utils/descriptionFormat';
import { ProfileAvatar } from '../components/profile/ProfileAvatar';
import { CharacterDescription } from '../components/character-card/CharacterDescription';
import { CharacterTagChips } from '../components/character-card/CharacterTagChips';
import {
  DossierPortraitCard,
  SectionJumpStrip,
  BioPanel,
  DossierSectionCard,
  jumpScrollTarget,
} from '../components/characters/ProfileDossierParts';
import {
  parseLorebook,
  lorebookEntryHeading,
} from '../components/character-card/lorebook';
import { ImageCommentModal } from '../components/characters/ImageCommentModal';
import { ImageViewerModal } from '../components/modals/ImageViewerModal';
import {
  getAICharacterProfile,
  getCharacterImagesMetadata,
  getPrimaryImage,
  getSiblingCharacterProfiles,
  getCharacterStats,
  getCachedImageBytes,
  imageToDataURL,
  shouldUseThumbnail,
  CharacterStats,
} from '../database/repositories';
import { createDataURL } from '../database/base64';
import {
  duplicateAIPartner,
  getEntityByCharacterProfileId,
  setEntityDisabled,
  setEntityMuted,
  ReservedEntityNameError,
} from '../database/repositories';
import { createUserPersonaFromCard } from '../database/repositories';
import * as SocialService from '../services/social/SocialService';
import type { StubCharacterCreator } from '../services/social/SocialService';
import { openCharacterChat } from '../services/CharacterChatService';
import ChatBackgroundService from '../services/ChatBackgroundService';
import type { ChatBackgroundRef } from '../services/ChatBackgroundService';
import {
  getListingForProfile,
  isChatLocked,
} from '../services/marketplace/MarketplaceService';
import type { MarketplaceListingDetail } from '../services/marketplace/MarketplaceService';
import { CharacterProfile, CharacterImage } from '../database/models';
import { RootStackParamList } from '../navigation/AppNavigator';
import { createLogger } from '../utils/logger';
import { formatPostDate } from '../utils/dateFormat';

const log = createLogger('[AIProfileScreen]');

/** Purple brand gradient — neon magenta → violet (design palette). */
const PURPLE_GRADIENT: [string, string] = ['#8f3ba7', '#7c3aed'];

/** Bottom action dock height (Chat pill 52 + padding) reserved below content. */
const DOCK_HEIGHT = 84;

type Nav = NativeStackNavigationProp<RootStackParamList>;
type Route = RouteProp<RootStackParamList, 'AIProfile'>;

/** Per-image interaction state for the gallery tiles. */
interface ImagePostState {
  liked: boolean;
  likes: number;
  commentCount: number;
}

/**
 * A gallery tile's DISPLAY bytes as a `data:` URL (progressive fill).
 *
 * Not a URL `Image` source: under RN New Architecture the Fabric image loader
 * does not forward `source.headers`, so the engine's token check 401'd the image
 * GET and Fresco painted the tile blank with no JS error (owner device, Android
 * 15, v0.4.18-dev, 2026-10-21). Rendering through the app's own fetch + byte
 * cache is the path every working avatar/portrait on that device already uses.
 *
 * Picks the derived preview for `ready`/`pending` rows (`pending` = legacy row,
 * the read generates + persists it) and the original for `unavailable` / older
 * engines. A remembered "no thumbnail" (thumb 404) still has the original.
 * Exported so the screen test pins the tile decision without a full render.
 */
export async function galleryTileImageSource(
  profileId: string,
  image: CharacterImage,
): Promise<string | null> {
  // A row that already carries bytes needs no request.
  if (image.image_data) return imageToDataURL(image);

  const variant = shouldUseThumbnail(image) ? 'thumb' : 'original';
  const bytes =
    (await getCachedImageBytes(profileId, image.id, variant, {
      thumbnailState: image.thumbnail_state,
    })) ??
    (variant === 'thumb'
      ? await getCachedImageBytes(profileId, image.id, 'original')
      : null);
  if (!bytes) return null;
  // A thumbnail's mime differs from the original's (JPEG/PNG vs GIF/WebP):
  // use the RESPONSE mime, never the metadata mime.
  return createDataURL(bytes.data, bytes.contentType || image.mime_type);
}

interface GalleryTileImageProps {
  profileId: string;
  image: CharacterImage;
  style: StyleProp<ImageStyle>;
}

/**
 * One gallery tile's image, filling in when its bytes land. Module scope (like
 * the picker's history tile) so a parent re-render — a like/comment tap — does
 * not restart the load; the byte cache keeps a remount instant.
 */
const GalleryTileImage: React.FC<GalleryTileImageProps> = ({
  profileId,
  image,
  style,
}) => {
  const [uri, setUri] = useState<string | null>(() =>
    image.image_data ? imageToDataURL(image) : null,
  );

  useEffect(() => {
    if (image.image_data) return undefined;
    let cancelled = false;
    galleryTileImageSource(profileId, image)
      .then(next => {
        if (!cancelled && next) setUri(next);
      })
      .catch(err => {
        // Display path: an empty tile beats an error for one missing image.
        log.warn('Failed to load gallery image:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [profileId, image]);

  if (!uri) {
    return (
      <View
        style={[style, styles.tileImageLoading]}
        testID={`ai-image-tile-loading-${image.id}`}
      >
        <ActivityIndicator size="small" color="rgba(255,255,255,0.5)" />
      </View>
    );
  }
  return <Image source={{ uri }} style={style} resizeMode="cover" />;
};

export const AIProfileScreen: React.FC = () => {
  const { theme } = useAppTheme();
  const { top: safeTop, bottom: safeBottom } = useSafeAreaInsets();
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const { t } = useTranslation('profile');
  const { user } = useAuth();
  const { showToast } = useToast();

  const { profileId } = route.params;
  const { showAlert } = useAppAlert();

  // ── Data state ─────────────────────────────────────────────────────────
  const [refreshing, setRefreshing] = useState(false);
  const [profile, setProfile] = useState<CharacterProfile | null>(null);
  const [avatarUri, setAvatarUri] = useState<string | null>(null);
  const [images, setImages] = useState<CharacterImage[]>([]);
  const [copies, setCopies] = useState<CharacterProfile[]>([]);
  const [copiesAvatars, setCopiesAvatars] = useState<Record<string, string | null>>({});
  const [stats, setStats] = useState<CharacterStats>({ likes: 0, chats: 0 });
  const [loaded, setLoaded] = useState(false);

  // ── Entity flags (Q8) ──────────────────────────────────────────────────
  // The profile's linked AI entity — muted/disabled are GLOBAL per entity.
  const [aiEntityId, setAiEntityId] = useState<string | null>(null);
  const [entityDisabled, setEntityDisabledState] = useState(false);
  const [entityMuted, setEntityMutedState] = useState(false);
  // Current per-entity chat background (image viewer action reflects it).
  const [backgroundRef, setBackgroundRef] = useState<ChatBackgroundRef | null>(null);

  // ── Social state ───────────────────────────────────────────────────────
  const [profileLiked, setProfileLiked] = useState(false);
  const [profileLikes, setProfileLikes] = useState(0);
  const [profileSaved, setProfileSaved] = useState(false);
  const [creator, setCreator] = useState<StubCharacterCreator | null>(null);
  const [isOwner, setIsOwner] = useState(false);
  const [imagePosts, setImagePosts] = useState<Record<string, ImagePostState>>({});
  // Follow state for the character's creator
  const [followingCreator, setFollowingCreator] = useState(false);

  // ── Marketplace state (stub listing → price pill + chat lock) ──────────
  // Wave 1 stub links a local profile → ACTIVE listing via `sourceProfileId`
  // (getListingForProfile), so this resolves during profile load. The chat
  // button shows the SOUL price pill + lock icon while a live listing is set,
  // and handleChat routes locked profiles to the listing detail to acquire.
  // Marketplace preview lock — viewable free, chat locked until acquired; own
  // library (never published) is never locked.
  const [listing, setListing] = useState<MarketplaceListingDetail | null>(null);

  // ── Comment modal state ────────────────────────────────────────────────
  const [commentImageId, setCommentImageId] = useState<string | null>(null);
  const [commentVisible, setCommentVisible] = useState(false);
  // Full-size viewer. The ORIGINAL bytes are resolved through the byte cache
  // (data URL) — animated GIF/WebP keep animating from a data URL on Android,
  // and a URL + headers source is unusable under Fabric (headers never reach
  // the engine; see `galleryTileImageSource`). The modal opens immediately and
  // shows a spinner until the bytes land.
  const [viewerImage, setViewerImage] = useState<CharacterImage | null>(null);
  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [chatting, setChatting] = useState(false);
  // One-click Duplicate in flight (engine-parity entity copy).
  const [duplicating, setDuplicating] = useState(false);

  // ── Dossier layout state (Direction B) ─────────────────────────────────
  const scrollRef = useRef<ScrollView>(null);
  const sectionOffsets = useRef<Record<string, number>>({});
  const [activeJump, setActiveJump] = useState<string>('about');
  const [jumpStripHeight, setJumpStripHeight] = useState(44);
  const [bioExpanded, setBioExpanded] = useState(false);

  // ── Loaders ────────────────────────────────────────────────────────────
  const loadProfile = useCallback(async () => {
    try {
      // Read guard (3-2-A): persona-owned profiles return null here — a
      // persona's card must never render as an AI partner. The graceful
      // not-found state below handles null (persona-owned OR missing).
      const data = await getAICharacterProfile(profileId);
      setProfile(data);
      if (!data) return;

      // Partner AI entity flags (Q8) — muted/disabled are GLOBAL per entity.
      try {
        const ent = await getEntityByCharacterProfileId(profileId);
        if (ent) {
          setAiEntityId(ent.id);
          setEntityDisabledState(ent.is_disabled === 1);
          setEntityMutedState(ent.is_muted === 1);
        }
      } catch (entErr) {
        log.warn('Failed to load entity flags:', entErr);
      }

      // Primary avatar (thumbnail) + gallery metadata (no blobs — tiles render
      // the derived preview by URL; contract 1.8.0).
      const [imgs, primary] = await Promise.all([
        getCharacterImagesMetadata(profileId),
        getPrimaryImage(profileId),
      ]);
      setImages(imgs);
      setAvatarUri(primary ? imageToDataURL(primary) : null);

      // Other forks of the same AI (same base name, e.g. Max 2 / Max 3)
      const siblings = await getSiblingCharacterProfiles(data.name);
      const siblingCopies = siblings.filter(s => s.id !== profileId);
      setCopies(siblingCopies);

      // Load each fork's primary avatar for the Forks rows
      try {
        const avatarMap: Record<string, string | null> = {};
        await Promise.all(
          siblingCopies.map(async copy => {
            try {
              const copyPrimary = await getPrimaryImage(copy.id);
              avatarMap[copy.id] = copyPrimary ? imageToDataURL(copyPrimary) : null;
            } catch {
              avatarMap[copy.id] = null;
            }
          }),
        );
        setCopiesAvatars(avatarMap);
      } catch (err) {
        log.warn('Failed to load fork avatars:', err);
      }

      // Likes + Chats stats via this character's entity
      try {
        const entity = await getEntityByCharacterProfileId(profileId);
        if (entity) {
          const s = await getCharacterStats(entity.id);
          setStats(s);
        }
      } catch (err) {
        log.warn('Failed to load character stats:', err);
      }

      // ── Social layer ────────────────────────────────────────────────────
      try {
        const savedEntries = await SocialService.getSavedCharacterEntries();
        const [liked, likes, saved, characterCreator, owner] =
          await Promise.all([
            SocialService.isCharacterLiked(profileId),
            SocialService.getCharacterLikesCount(profileId),
            Promise.resolve(
              savedEntries.some(e => e.profileId === profileId),
            ),
            SocialService.getCharacterCreator(profileId),
            SocialService.isCharacterCreator(profileId, user?.id),
          ]);
        setProfileLiked(liked);
        setProfileLikes(likes);
        setProfileSaved(saved);

        // Ownership: the recorded cloud creator matches the current user. The
        // client-side source tag that used to back this signal was removed
        // with the stub layer (A3) — ownership now resolves from the cloud
        // creator only.
        setIsOwner(!!owner);

        // Creator badge: prefer the recorded creator; otherwise synthesize
        // one from the current user so owned characters always show
        // "Created by …" (cloud profile — the locally-picked avatar shadow
        // store is gone, so the badge falls back to the cloud avatar_url).
        if (characterCreator) {
          if (user?.id && characterCreator.creatorUserId === user.id) {
            setCreator({
              ...characterCreator,
              creatorDisplayName:
                user.display_name ||
                user.email?.split('@')[0] ||
                characterCreator.creatorDisplayName ||
                'Creator',
              creatorAvatarUrl:
                characterCreator.creatorAvatarUrl ?? user.avatar_url ?? null,
            });
          } else {
            setCreator(characterCreator);
          }
        }

        // Follow state — whether the local user follows the character's creator.
        const resolvedCreator =
          (await SocialService.getCharacterCreator(profileId)) ?? null;
        if (resolvedCreator && user?.id && resolvedCreator.creatorUserId !== user.id) {
          try {
            const following = await SocialService.isFollowing(
              resolvedCreator.creatorUserId,
            );
            setFollowingCreator(following);
          } catch (followErr) {
            log.warn('Failed to load follow state:', followErr);
          }
        } else {
          setFollowingCreator(false);
        }
      } catch (err) {
        log.warn('Failed to load character social state:', err);
      }

      // Per-image post state (likes + comments). The stub has no read API for
      // "liked by me" on images — the flag is only returned by toggleImageLike,
      // so the initial render shows un-liked with the seeded like baseline.
      try {
        const postMap: Record<string, ImagePostState> = {};
        await Promise.all(
          imgs.map(async img => {
            try {
              const [likes, comments] = await Promise.all([
                SocialService.getImageLikesCount(img.id),
                SocialService.getImageComments(img.id),
              ]);
              postMap[img.id] = { liked: false, likes, commentCount: comments.length };
            } catch {
              postMap[img.id] = { liked: false, likes: 0, commentCount: 0 };
            }
          }),
        );
        setImagePosts(postMap);
      } catch (err) {
        log.warn('Failed to load image post state:', err);
      }

      // ── Marketplace listing (drives the price pill + chat lock) ──────
      // Wave 1 stub resolves an ACTIVE listing published from this profile
      // (sourceProfileId linkage). When set, the chat button shows the SOUL
      // price + lock icon and handleChat routes locked profiles to the
      // listing detail to acquire (marketplace preview lock — viewable free,
      // chat locked until acquired; own library never locked).
      try {
        const listing = await getListingForProfile(profileId);
        setListing(listing);
      } catch (err) {
        log.warn('Failed to load marketplace listing:', err);
      }
    } catch (err) {
      log.error('Failed to load AI profile:', err);
    } finally {
      setLoaded(true);
    }
  }, [profileId, user?.id]);

  /**
   * Refresh ONLY the chat background ref for this profile's entity.
   *
   * The background belongs to the chat ENTITY (the same one
   * `handlePartnerSettings` uses in reverse) and can be changed from another
   * surface — the chat screen's picker, or its menu — while this screen stays
   * MOUNTED underneath. The viewer's "✓ Current background" label reads
   * `backgroundRef`, so a back-nav must re-read it; it rides the screen's
   * EXISTING focus effect (below) rather than adding a second focus mechanism.
   */
  const refreshBackgroundRef = useCallback(async () => {
    try {
      const ent = await getEntityByCharacterProfileId(profileId);
      if (!ent) return;
      const bg = await ChatBackgroundService.getChatBackgroundRecord(ent.id);
      setBackgroundRef(bg.ref);
    } catch (err) {
      log.warn('Failed to refresh chat background:', err);
    }
  }, [profileId]);

  // Reload on focus (edits to the profile reflect immediately)
  useFocusEffect(
    useCallback(() => {
      loadProfile();
      refreshBackgroundRef();
    }, [loadProfile, refreshBackgroundRef]),
  );

  // Resolve the viewer's ORIGINAL bytes when it opens. `viewerImage` changing
  // is the open trigger; closing clears the URI so a re-open never flashes the
  // previous image.
  useEffect(() => {
    if (!viewerImage) {
      setViewerUri(null);
      setViewerLoading(false);
      return undefined;
    }
    let cancelled = false;
    setViewerUri(null);
    setViewerLoading(true);
    getCachedImageBytes(profileId, viewerImage.id, 'original')
      .then(bytes => {
        if (cancelled || !bytes) return;
        setViewerUri(createDataURL(bytes.data, bytes.contentType || viewerImage.mime_type));
      })
      .catch(err => {
        // The modal keeps its placeholder icon; no error surface for one image.
        log.warn('Failed to load the full-size image:', err);
      })
      .finally(() => {
        if (!cancelled) setViewerLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [profileId, viewerImage]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadProfile(), refreshBackgroundRef()]);
    setRefreshing(false);
  }, [loadProfile, refreshBackgroundRef]);

  // ── Actions ────────────────────────────────────────────────────────────
  // "Edit AI Profile and Settings" opens the single edit surface:
  // the Create AI Partner screen in edit mode (profile fields + prompt/
  // scenario + gallery + module configs all in one place).
  const handleOpenEditProfile = () => {
    navigation.navigate('CreateAI', { editProfileId: profileId });
  };

  /** Owner's Lore "Edit" shortcut — opens the editor at the Lorebook section. */
  const handleOpenLoreEdit = () => {
    hapticLightPress();
    navigation.navigate('CreateAI', {
      editProfileId: profileId,
      initialSection: 'lorebook',
    });
  };

  /**
   * "Create persona from this card" (decision 4/7/12). IMMEDIATE full-copy
   * create: `createUserPersonaFromCard` copies the FULL card (all V3 +
   * Soulbits fields, all images with the primary flag preserved, provenance
   * as-is, name deduped) into a fresh `user` entity, then the persona editor
   * opens on the new persona. The old identity-only prefill path is retired.
   */
  const handleCreatePersonaFromCard = async () => {
    if (!profile) return;
    try {
      const persona = await createUserPersonaFromCard(profile.id);
      navigation.navigate('PersonaEdit', { entityId: persona.id });
    } catch (err) {
      log.error('Failed to create persona from card:', err);
      showToast(t('persona:personaCreateFromCardFailed'));
    }
  };

  /**
   * Engine-parity "Duplicate AI" (one-click). `duplicateAIPartner` atomically
   * copies this AI's ENTITY: same shared character profile (LIVE link — no
   * card copy), all 8 module-mapping slots + lifecycle verbatim, ghost-aware
   * id + live-alias dedupe ("Max" → "Max 2"). The copy surfaces wherever
   * entities are listed (chats); this screen reloads so entity-derived state
   * (stats, chips) reflects the new partner.
   */
  const handleDuplicateAI = async () => {
    if (!aiEntityId || duplicating) return;
    setDuplicating(true);
    try {
      const created = await duplicateAIPartner(aiEntityId);
      showToast(t('aiDuplicateDone', { name: created.alias || created.id }));
      await loadProfile();
    } catch (err) {
      log.error('Failed to duplicate AI:', err);
      showAlert(
        t('common:error'),
        t('aiDuplicateFailed', {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setDuplicating(false);
    }
  };

  const handleChat = async () => {
    if (!profile || chatting) return;
    setChatting(true);
    try {
      // Marketplace preview lock — viewable free, chat locked until acquired;
      // own library (never published) is NEVER locked. The single isChatLocked
      // check is enough (creator/owner never lock). Instead of the old silent
      // ignore (a placeholder because payment didn't exist), route to the
      // listing detail where the user can acquire the character — the stub
      // now has a working acquire flow. openCharacterChat keeps the central
      // hard gate as defense in depth.
      if (await isChatLocked(profile.id)) {
        const resolvedListing =
          listing ?? (await getListingForProfile(profile.id));
        if (resolvedListing) {
          navigation.navigate('MarketplaceItemDetail', {
            listingId: resolvedListing.id,
          });
        } else {
          log.warn(
            `Chat locked for marketplace profile ${profile.id} — no active listing resolved; ignored.`,
          );
        }
        return;
      }
      await openCharacterChat(profile, {
        navigateToChat: params => navigation.navigate('ChatDetail', params),
      });
    } catch (err) {
      log.error('Failed to open chat:', err);
      // D33 (review-5 UX pin): reserved card name (`user` / `deleted`) —
      // dedicated toast, never the bare generic failure.
      if (err instanceof ReservedEntityNameError) {
        showToast(t('aiChatReservedName'));
        return;
      }
      showToast(t('common:error'));
    } finally {
      setChatting(false);
    }
  };

  // Q8 — entity-level mute/disable toggles (A3 guard: user entities throw in
  // the repo, so these actions only ever apply to AI entities).
  const handleToggleEntityDisable = async () => {
    if (!aiEntityId) return;
    try {
      const next = !entityDisabled;
      await setEntityDisabled(aiEntityId, next);
      setEntityDisabledState(next);
      showToast(
        next
          ? t('aiDisabledToast', { name: profile?.name ?? '' })
          : t('aiEnabledToast', { name: profile?.name ?? '' }),
      );
    } catch (err) {
      log.warn('Failed to toggle disable:', err);
      showToast(t('common:error'));
    }
  };

  const handleToggleEntityMute = async () => {
    if (!aiEntityId) return;
    try {
      const next = !entityMuted;
      await setEntityMuted(aiEntityId, next);
      setEntityMutedState(next);
      showToast(
        next
          ? t('aiMutedToast', { name: profile?.name ?? '' })
          : t('aiUnmutedToast', { name: profile?.name ?? '' }),
      );
    } catch (err) {
      log.warn('Failed to toggle mute:', err);
      showToast(t('common:error'));
    }
  };

  // Image viewer action — the viewed gallery image becomes the entity's chat
  // background; when it already IS the background, tapping removes it.
  const isViewerImageBackground =
    !!viewerImage &&
    backgroundRef?.kind === 'profile' &&
    backgroundRef.profileId === profileId &&
    backgroundRef.imageId === viewerImage.id;

  const handleToggleImageBackground = async () => {
    if (!aiEntityId || !viewerImage) return;
    hapticLightPress();
    try {
      if (isViewerImageBackground) {
        await ChatBackgroundService.clearChatBackground(aiEntityId);
        setBackgroundRef(null);
      } else {
        await ChatBackgroundService.setChatBackgroundProfile(
          aiEntityId,
          profileId,
          viewerImage.id,
        );
        setBackgroundRef({
          kind: 'profile',
          profileId,
          imageId: viewerImage.id,
        });
      }
    } catch (err) {
      log.warn('Failed to update chat background:', err);
      showToast(t('common:error'));
    }
  };

  const handleToggleLike = async () => {
    if (!profile) return;
    try {
      const nowLiked = await SocialService.toggleCharacterLike(profileId);
      const likes = await SocialService.getCharacterLikesCount(profileId);
      setProfileLiked(nowLiked);
      setProfileLikes(likes);
      showToast(
        nowLiked
          ? t('aiLikedToast', { name: profile.name })
          : t('aiUnlikedToast', { name: profile.name }),
      );
    } catch (err) {
      log.warn('Failed to toggle like:', err);
    }
  };

  const handleToggleSave = async () => {
    if (!profile) return;
    try {
      const nowSaved = await SocialService.toggleCharacterSave(profileId);
      setProfileSaved(nowSaved);
      showToast(
        nowSaved
          ? t('aiSavedToast', { name: profile.name })
          : t('aiUnsavedToast', { name: profile.name }),
      );
    } catch (err) {
      log.warn('Failed to toggle save:', err);
    }
  };

  const handleToggleImageLike = async (img: CharacterImage) => {
    try {
      const nowLiked = await SocialService.toggleImageLike(img.id);
      const likes = await SocialService.getImageLikesCount(img.id);
      setImagePosts(prev => ({
        ...prev,
        [img.id]: {
          liked: nowLiked,
          likes,
          commentCount: prev[img.id]?.commentCount ?? 0,
        },
      }));
    } catch (err) {
      log.warn('Failed to toggle image like:', err);
    }
  };

  const handleOpenComments = (img: CharacterImage) => {
    setCommentImageId(img.id);
    setCommentVisible(true);
  };

  const handleCommentsClosed = useCallback(() => {
    setCommentVisible(false);
    setCommentImageId(null);
    // Refresh the comment counts after the modal closes.
    if (commentImageId != null) {
      SocialService.getImageComments(commentImageId)
        .then(comments => {
          setImagePosts(prev => ({
            ...prev,
            [commentImageId]: {
              liked: prev[commentImageId]?.liked ?? false,
              likes: prev[commentImageId]?.likes ?? 0,
              commentCount: comments.length,
            },
          }));
        })
        .catch(() => {});
    }
  }, [commentImageId]);

  const handleOpenCreator = () => {
    if (!creator) return;
    // Open the creator's own profile page — a generic UserProfile pushed on
    // top of this AI profile so "back" returns here instead of switching to
    // the current user's "My Profile" tab. When the creator IS the current
    // user (locally-created characters), UserProfile mirrors My Profile
    // without changing tabs.
    navigation.push('UserProfile', {
      userId: creator.creatorUserId,
      displayName: creator.creatorDisplayName,
      avatarUrl: creator.creatorAvatarUrl,
    });
  };

  const handleToggleFollowCreator = async () => {
    if (!creator || !user) return;
    try {
      const nowFollowing = await SocialService.toggleFollow(
        creator.creatorUserId,
      );
      setFollowingCreator(nowFollowing);
      showToast(
        nowFollowing
          ? t('postFollowedToast', { name: creator.creatorDisplayName })
          : t('postUnfollowedToast', { name: creator.creatorDisplayName }),
      );
    } catch (err) {
      log.warn('Failed to toggle follow:', err);
    }
  };

  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const errorColor = theme.colors.status.error;
  const resolvedName = (profile?.name || 'AI Character').trim();
  const bioText = (profile?.description ?? '').trim();
  const tags = parseTags(profile?.tags);
  const hasBio = bioText.length > 0;
  const showAboutSection = hasBio || isOwner;
  const displayedLikes = profileLikes + stats.likes;
  // Lore book / Scenario / Creator's notes — read-only Dossier cards (D35).
  // Parsed through the shared lorebook helpers, never ad hoc JSON.
  const lorebook = parseLorebook(profile?.character_book);
  const loreEntries = lorebook?.entries ?? [];
  const hasLore = loreEntries.length > 0;
  const scenarioText = (profile?.scenario ?? '').trim();
  const creatorNotesText = (profile?.creator_notes ?? '').trim();

  // Quick-jump sections — present only when the section renders (a tap on an
  // absent/unmeasured section is a no-op; an absent Lore entry is omitted).
  const jumpSections = [
    ...(showAboutSection ? [{ key: 'about', label: t('aboutTitle') }] : []),
    { key: 'gallery', label: t('galleryTitle') },
    ...(hasLore ? [{ key: 'lore', label: t('loreTitle') }] : []),
    { key: 'forks', label: t('forksTitle') },
    { key: 'details', label: t('detailsTitle') },
  ];
  const activeJumpKey = jumpSections.some(s => s.key === activeJump)
    ? activeJump
    : jumpSections[0]?.key ?? null;

  const measureSection = (key: string) => (event: any) => {
    const y = event?.nativeEvent?.layout?.y;
    if (typeof y === 'number' && sectionOffsets.current[key] !== y) {
      sectionOffsets.current[key] = y;
    }
  };

  const handleJump = (key: string) => {
    hapticLightPress();
    setActiveJump(key);
    const target = jumpScrollTarget(sectionOffsets.current[key], jumpStripHeight);
    if (target == null) return; // absent / not measured → no-op
    scrollRef.current?.scrollTo({ y: target, animated: true });
  };

  const handleBioExpand = (expanded: boolean) => {
    // Expansion changes the height of every section below Bio — their
    // onLayout events re-measure the stored offsets; this state also keeps
    // the expanded panel bottom padding in sync with the mockup.
    setBioExpanded(expanded);
  };

  return (
    <ThemedView variant="base" style={styles.container}>
      {/* ── Compact header: back · "Character" · owner pencil ── */}
      <View
        style={[styles.header, { paddingTop: safeTop + 4 }]}
        testID="ai-profile-header"
      >
        <TouchableOpacity
          onPress={() => {
            hapticLightPress();
            navigation.goBack();
          }}
          activeOpacity={0.75}
          style={styles.headerBack}
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          testID="ai-profile-back-button"
        >
          <Icon
            name="arrow-left"
            size={22}
            color={theme.colors.text.primary}
          />
        </TouchableOpacity>
        <Text
          style={[styles.headerTitle, { color: theme.colors.text.primary }]}
          numberOfLines={1}
        >
          {t('characterTitle')}
        </Text>
        <View style={styles.headerSpacer} />
        {loaded && profile && isOwner ? (
          <TouchableOpacity
            onPress={() => {
              hapticLightPress();
              handleOpenEditProfile();
            }}
            activeOpacity={0.75}
            style={styles.headerEdit}
            testID="ai-profile-edit-button"
            accessibilityRole="button"
            accessibilityLabel={t('aiEditProfileAndSettings')}
          >
            <Icon
              name="pencil-outline"
              size={18}
              color={theme.colors.text.secondary}
            />
          </TouchableOpacity>
        ) : null}
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: TAB_BAR_CONTENT_PAD + safeBottom + DOCK_HEIGHT },
        ]}
        showsVerticalScrollIndicator={false}
        stickyHeaderIndices={loaded && profile ? [1] : undefined}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[theme.colors.accent.primary]}
            tintColor={theme.colors.accent.primary}
            progressBackgroundColor={theme.colors.background.surface}
          />
        }
      >
        {!loaded ? (
          <View style={styles.centered}>
            <Icon
              name="account-circle-outline"
              size={40}
              color={theme.colors.text.muted}
            />
          </View>
        ) : !profile ? (
          <ThemedEmptyState
            icon="account-off-outline"
            title={t('aiNotFound')}
            subtitle={t('aiNotFoundHint')}
            style={styles.empty}
          />
        ) : [
          /* ── Framed dossier portrait + label tag chips ── */
          <View key="hero" style={styles.heroSection}>
            <DossierPortraitCard
              name={resolvedName}
              imageUri={avatarUri}
              tags={tags}
              description={bioText}
              testID="ai-profile-avatar"
            />
            {tags.length > 0 ? (
              <CharacterTagChips
                tags={tags}
                variant="label"
                max={6}
                style={styles.heroChips}
                testID="ai-profile-tags"
                testIDPrefix="ai-profile-tag"
              />
            ) : null}
          </View>,

          /* ── Sticky quick-jump strip (tap to jump, no scroll-spy) ── */
          <SectionJumpStrip
            key="jump"
            sections={jumpSections}
            activeKey={activeJumpKey}
            onJump={handleJump}
            onLayout={(event: any) => {
              const height = event?.nativeEvent?.layout?.height;
              if (
                typeof height === 'number' &&
                height > 0 &&
                Math.abs(height - jumpStripHeight) > 0.5
              ) {
                setJumpStripHeight(height);
              }
            }}
          />,

          /* ── Bio panel (or the owner's "Add a description" pill) ── */
          ...(showAboutSection
            ? [
                <View
                  key="about"
                  style={styles.sectionWrap}
                  onLayout={measureSection('about')}
                >
                  {hasBio ? (
                    <BioPanel
                      style={bioExpanded ? styles.bioPanelExpanded : undefined}
                    >
                      <CharacterDescription
                        text={bioText}
                        variant="panel"
                        leadEmphasis
                        collapsedLines={6}
                        showMeta
                        name={resolvedName}
                        testIDPrefix="ai-profile-bio"
                        onExpandedChange={handleBioExpand}
                      />
                    </BioPanel>
                  ) : (
                    <BioPanel
                      headTitle={t('bioTitle')}
                      testID="ai-profile-bio-panel"
                    >
                      <TouchableOpacity
                        onPress={() => {
                          hapticLightPress();
                          handleOpenEditProfile();
                        }}
                        activeOpacity={0.75}
                        style={[
                          styles.addDescriptionPill,
                          {
                            borderColor: hexToRgba(accent, 0.55),
                            backgroundColor: hexToRgba(accent, 0.1),
                          },
                        ]}
                        testID="ai-profile-add-description"
                        accessibilityRole="button"
                        accessibilityLabel={t('noDescriptionOwner')}
                      >
                        <Icon name="pencil-plus-outline" size={15} color={accent} />
                        <Text
                          style={[styles.addDescriptionText, { color: accent }]}
                        >
                          {t('noDescriptionOwner')}
                        </Text>
                      </TouchableOpacity>
                    </BioPanel>
                  )}
                </View>,
              ]
            : []),

          /* ── Gallery card ── */
          <View
            key="gallery"
            style={styles.sectionWrap}
            onLayout={measureSection('gallery')}
          >
            <DossierSectionCard
              title={t('galleryTitle')}
              meta={t('imagesCount', { count: images.length })}
              testID="ai-profile-gallery-section"
            >
              {images.length === 0 ? (
                <Text
                  style={[
                    styles.emptySectionText,
                    { color: theme.colors.text.muted },
                  ]}
                >
                  {t('aiImagesEmpty')}
                </Text>
              ) : (
                <>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.galleryRow}
                    keyboardShouldPersistTaps="handled"
                  >
                    {images.map(img => (
                      <TouchableOpacity
                        key={img.id}
                        onPress={() => {
                          hapticLightPress();
                          setViewerImage(img);
                        }}
                        activeOpacity={0.85}
                        style={styles.galleryTileWrap}
                        testID={`ai-image-tile-${img.id}`}
                        accessibilityRole="imagebutton"
                        accessibilityLabel={img.description || resolvedName}
                      >
                        <GalleryTileImage
                          profileId={profileId}
                          image={img}
                          style={styles.galleryTile}
                        />
                      </TouchableOpacity>
                    ))}
                  </ScrollView>

                  {/* Compact per-image actions (existing like / comment behaviour) */}
                  <View style={styles.imageActionsList}>
                    {images.map(img => {
                      const post = imagePosts[img.id] ?? {
                        liked: false,
                        likes: 0,
                        commentCount: 0,
                      };
                      return (
                        <View
                          key={`actions-${img.id}`}
                          style={styles.imageActionRow}
                        >
                          <Text
                            style={[
                              styles.imageDate,
                              { color: theme.colors.text.muted },
                            ]}
                            numberOfLines={1}
                          >
                            {formatPostDate(img.created_at)}
                          </Text>
                          <View style={styles.imageActionButtons}>
                            <TouchableOpacity
                              onPress={() => {
                                hapticLightPress();
                                handleToggleImageLike(img);
                              }}
                              activeOpacity={0.7}
                              style={styles.postActionBtn}
                              testID="ai-image-like-button"
                              accessibilityRole="button"
                              accessibilityLabel={t('aiLike')}
                            >
                              {post.liked ? (
                                <LinearGradient
                                  colors={PURPLE_GRADIENT}
                                  start={{ x: 0, y: 0 }}
                                  end={{ x: 1, y: 1 }}
                                  style={styles.postLikeGradient}
                                >
                                  <Icon name="heart" size={13} color="#fff" />
                                </LinearGradient>
                              ) : (
                                <Icon
                                  name="heart-outline"
                                  size={16}
                                  color={theme.colors.text.secondary}
                                />
                              )}
                              <Text
                                style={[
                                  styles.postActionCount,
                                  {
                                    color: post.liked
                                      ? theme.colors.text.primary
                                      : theme.colors.text.muted,
                                  },
                                ]}
                              >
                                {post.likes}
                              </Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              onPress={() => {
                                hapticLightPress();
                                handleOpenComments(img);
                              }}
                              activeOpacity={0.7}
                              style={styles.postActionBtn}
                              testID="ai-image-comment-button"
                              accessibilityRole="button"
                              accessibilityLabel={t('aiImageComments')}
                            >
                              <Icon
                                name="comment-outline"
                                size={16}
                                color={theme.colors.text.secondary}
                              />
                              <Text
                                style={[
                                  styles.postActionCount,
                                  { color: theme.colors.text.muted },
                                ]}
                              >
                                {post.commentCount}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </>
              )}
            </DossierSectionCard>
          </View>,

          /* ── Lore book card (D35) — hidden when the character has no entries ── */
          ...(hasLore
            ? [
                <View
                  key="lore"
                  style={styles.sectionWrap}
                  onLayout={measureSection('lore')}
                >
                  <DossierSectionCard
                    title={t('loreTitle')}
                    meta={t('loreCount', { count: loreEntries.length })}
                    testID="ai-profile-lore-section"
                  >
                    {isOwner ? (
                      <View style={styles.loreEditRow}>
                        <TouchableOpacity
                          onPress={handleOpenLoreEdit}
                          activeOpacity={0.75}
                          style={[
                            styles.loreEditButton,
                            {
                              borderColor: hexToRgba(accent, 0.45),
                              backgroundColor: hexToRgba(accent, 0.12),
                            },
                          ]}
                          testID="ai-profile-lore-edit"
                          accessibilityRole="button"
                          accessibilityLabel={t('loreEdit')}
                        >
                          <Icon name="pencil-outline" size={14} color={accent} />
                          <Text
                            style={[styles.loreEditText, { color: accent }]}
                          >
                            {t('loreEdit')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ) : null}
                    <View style={styles.loreEntriesWrap}>
                      {loreEntries.map((entry, index) => {
                        const keys = (entry.keys ?? [])
                          .map(key => (typeof key === 'string' ? key.trim() : ''))
                          .filter(Boolean);
                        const entryTitle = lorebookEntryHeading(
                          entry,
                          t('loreUntitledEntry'),
                        );
                        const enabled = entry.enabled !== false;
                        return (
                          <View
                            key={`lore-${index}`}
                            style={[
                              styles.loreEntry,
                              {
                                backgroundColor: hexToRgba(
                                  theme.colors.text.primary,
                                  0.035,
                                ),
                                borderColor: hexToRgba(
                                  theme.colors.text.primary,
                                  0.09,
                                ),
                              },
                            ]}
                            testID={`ai-profile-lore-entry-${index}`}
                          >
                            <View style={styles.loreEntryHead}>
                              <Text
                                style={[
                                  styles.loreEntryTitle,
                                  { color: theme.colors.text.primary },
                                ]}
                                numberOfLines={2}
                                testID={`ai-profile-lore-entry-title-${index}`}
                              >
                                {entryTitle}
                              </Text>
                              <View
                                style={[
                                  styles.loreStatusPill,
                                  {
                                    backgroundColor: hexToRgba(
                                      enabled
                                        ? theme.colors.status.success
                                        : theme.colors.text.muted,
                                      0.14,
                                    ),
                                    borderColor: hexToRgba(
                                      enabled
                                        ? theme.colors.status.success
                                        : theme.colors.text.muted,
                                      0.45,
                                    ),
                                  },
                                ]}
                                testID={`ai-profile-lore-status-${index}`}
                              >
                                <Text
                                  style={[
                                    styles.loreStatusText,
                                    {
                                      color: enabled
                                        ? theme.colors.status.success
                                        : theme.colors.text.muted,
                                    },
                                  ]}
                                >
                                  {enabled ? t('loreEnabled') : t('loreDisabled')}
                                </Text>
                              </View>
                            </View>
                            {keys.length > 0 ? (
                              <CharacterTagChips
                                tags={keys}
                                variant="pill"
                                style={styles.loreKeys}
                                testID={`ai-profile-lore-keys-${index}`}
                                testIDPrefix={`ai-profile-lore-key-${index}`}
                              />
                            ) : null}
                            <CharacterDescription
                              text={entry.content ?? ''}
                              variant="plain"
                              collapsedLines={3}
                              name={entryTitle}
                              testIDPrefix={`ai-profile-lore-${index}`}
                              style={styles.loreBody}
                            />
                          </View>
                        );
                      })}
                    </View>
                  </DossierSectionCard>
                </View>,
              ]
            : []),

          /* ── Forks card ── */
          <View
            key="forks"
            style={styles.sectionWrap}
            onLayout={measureSection('forks')}
          >
            <DossierSectionCard
              title={t('forksTitle')}
              meta={t('forksCount', { count: copies.length })}
              testID="ai-profile-forks-section"
            >
              {copies.length === 0 ? (
                <View>
                  <Text
                    style={[
                      styles.emptySectionText,
                      { color: theme.colors.text.secondary },
                    ]}
                  >
                    {t('aiCopiesEmpty')}
                  </Text>
                  <Text
                    style={[
                      styles.emptySectionHint,
                      { color: theme.colors.text.muted },
                    ]}
                  >
                    {t('aiCopiesEmptyHint')}
                  </Text>
                </View>
              ) : (
                <View style={styles.copiesWrap}>
                  {copies.map(copy => (
                    <TouchableOpacity
                      key={copy.id}
                      onPress={() => {
                        hapticLightPress();
                        // Updating the param re-runs useFocusEffect (the
                        // loadProfile callback identity changes with profileId),
                        // which reloads this screen for the chosen fork.
                        navigation.setParams({ profileId: copy.id });
                      }}
                      activeOpacity={0.75}
                      style={styles.copyRow}
                      testID="ai-copy-row"
                      accessibilityRole="button"
                      accessibilityLabel={copy.name}
                    >
                      <ProfileAvatar
                        name={copy.name}
                        uri={copiesAvatars[copy.id] ?? null}
                        size={40}
                        showRing={false}
                      />
                      <Text
                        style={[styles.copyName, { color: theme.colors.text.primary }]}
                        numberOfLines={1}
                      >
                        {copy.name}
                      </Text>
                      <Icon
                        name="chevron-right"
                        size={20}
                        color={theme.colors.text.muted}
                      />
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </DossierSectionCard>
          </View>,

          /* ── Details card: stats grid + creator row ── */
          <View
            key="details"
            style={styles.sectionWrap}
            onLayout={measureSection('details')}
          >
            <DossierSectionCard
              title={t('detailsTitle')}
              testID="ai-profile-details-section"
            >
              <View style={styles.statGrid}>
                {[
                  { key: 'likes', value: displayedLikes, label: t('aiLikes') },
                  { key: 'chats', value: stats.chats, label: t('aiChats') },
                  { key: 'images', value: images.length, label: t('aiImages') },
                  { key: 'forks', value: copies.length, label: t('forksTitle') },
                ].map(item => (
                  <View key={item.key} style={styles.statCell}>
                    <Text
                      style={[
                        styles.statValue,
                        { color: theme.colors.text.primary },
                      ]}
                    >
                      {item.value}
                    </Text>
                    <Text
                      style={[
                        styles.statLabel,
                        { color: theme.colors.text.muted },
                      ]}
                    >
                      {item.label}
                    </Text>
                  </View>
                ))}
              </View>

              {creator ? (
                <>
                  <View style={styles.divider} />
                  <View style={styles.creatorRow}>
                    <TouchableOpacity
                      onPress={() => {
                        hapticLightPress();
                        handleOpenCreator();
                      }}
                      activeOpacity={0.75}
                      style={styles.creatorIdentity}
                      testID="ai-profile-creator-badge"
                      accessibilityRole="button"
                      accessibilityLabel={t('aiCreatorBadge', {
                        name: creator.creatorDisplayName,
                      })}
                    >
                      <ProfileAvatar
                        name={creator.creatorDisplayName || '?'}
                        uri={creator.creatorAvatarUrl}
                        size={28}
                        showRing={false}
                      />
                      <View style={styles.creatorTextWrap}>
                        <Text
                          style={[
                            styles.creatorName,
                            { color: theme.colors.text.primary },
                          ]}
                          numberOfLines={1}
                        >
                          {t('aiCreatorBadge', {
                            name: creator.creatorDisplayName,
                          })}
                        </Text>
                        <Text
                          style={[
                            styles.creatorSub,
                            { color: theme.colors.text.muted },
                          ]}
                          numberOfLines={1}
                        >
                          {t('characterCreatorLabel')}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    {creator && user?.id && creator.creatorUserId !== user.id ? (
                      <TouchableOpacity
                        onPress={() => {
                          hapticLightPress();
                          handleToggleFollowCreator();
                        }}
                        activeOpacity={0.7}
                        style={[
                          styles.followPill,
                          followingCreator && styles.followPillActive,
                          {
                            backgroundColor: followingCreator
                              ? accent + '2E'
                              : 'rgba(255,255,255,0.06)',
                            borderColor: followingCreator
                              ? accent
                              : hexToRgba(accent, 0.55),
                          },
                        ]}
                        testID="ai-profile-follow-button"
                        accessibilityRole="button"
                        accessibilityLabel={
                          followingCreator ? t('postFollowing') : t('postFollow')
                        }
                      >
                        <Icon
                          name={followingCreator ? 'check' : 'account-plus-outline'}
                          size={13}
                          color={
                            followingCreator
                              ? accent
                              : theme.colors.text.secondary
                          }
                        />
                        <Text
                          style={[
                            styles.followText,
                            {
                              color: followingCreator
                                ? accent
                                : theme.colors.text.secondary,
                            },
                          ]}
                        >
                          {followingCreator
                            ? t('postFollowing')
                            : t('postFollow')}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </>
              ) : null}
            </DossierSectionCard>
          </View>,

          /* ── Scenario card (when present) ── */
          ...(scenarioText.length > 0
            ? [
                <View key="scenario" style={styles.sectionWrap}>
                  <DossierSectionCard
                    title={t('scenarioTitle')}
                    testID="ai-profile-scenario-section"
                  >
                    <CharacterDescription
                      text={scenarioText}
                      variant="plain"
                      collapsedLines={4}
                      name={resolvedName}
                      testIDPrefix="ai-profile-scenario"
                    />
                  </DossierSectionCard>
                </View>,
              ]
            : []),

          /* ── Creator's notes card (when present) ── */
          ...(creatorNotesText.length > 0
            ? [
                <View key="creator-notes" style={styles.sectionWrap}>
                  <DossierSectionCard
                    title={t('creatorNotesTitle')}
                    testID="ai-profile-creator-notes-section"
                  >
                    <CharacterDescription
                      text={creatorNotesText}
                      variant="plain"
                      collapsedLines={4}
                      name={resolvedName}
                      testIDPrefix="ai-profile-creator-notes"
                    />
                  </DossierSectionCard>
                </View>,
              ]
            : []),

          /* ── Owner tools card (existing create-persona / duplicate / entity chips) ── */
          <View key="owner" style={styles.sectionWrapLast}>
            <DossierSectionCard
              title={isOwner ? t('ownerToolsTitle') : t('toolsTitle')}
              testID="ai-profile-tools-section"
            >
              <View style={styles.toolsWrap}>
                {isOwner ? (
                  <TouchableOpacity
                    onPress={() => {
                      hapticLightPress();
                      handleOpenEditProfile();
                    }}
                    activeOpacity={0.75}
                    style={[
                      styles.toolChip,
                      styles.toolChipPrimary,
                      { borderColor: hexToRgba(accent, 0.55) },
                    ]}
                    testID="ai-profile-edit-tool"
                    accessibilityRole="button"
                    accessibilityLabel={t('aiEditProfileAndSettings')}
                  >
                    <Icon name="pencil-outline" size={14} color={accent} />
                    <Text
                      style={[
                        styles.toolText,
                        { color: theme.colors.text.primary },
                      ]}
                    >
                      {t('ownerEditProfile')}
                    </Text>
                  </TouchableOpacity>
                ) : null}

                {profile ? (
                  <TouchableOpacity
                    onPress={() => {
                      hapticLightPress();
                      handleCreatePersonaFromCard();
                    }}
                    activeOpacity={0.75}
                    style={styles.toolChip}
                    testID="ai-profile-create-persona-button"
                    accessibilityRole="button"
                    accessibilityLabel={t('persona:createPersonaFromCard')}
                  >
                    <Icon name="account-edit-outline" size={14} color={accent} />
                    <Text
                      style={[
                        styles.toolText,
                        { color: theme.colors.text.secondary },
                      ]}
                    >
                      {t('persona:createPersonaFromCard')}
                    </Text>
                  </TouchableOpacity>
                ) : null}

                {profile && aiEntityId ? (
                  <TouchableOpacity
                    onPress={() => {
                      hapticLightPress();
                      handleDuplicateAI();
                    }}
                    activeOpacity={0.75}
                    disabled={duplicating}
                    style={styles.toolChip}
                    testID="ai-profile-duplicate-button"
                    accessibilityRole="button"
                    accessibilityLabel={t('aiDuplicate')}
                  >
                    <Icon name="content-duplicate" size={14} color={accent} />
                    <Text
                      style={[
                        styles.toolText,
                        { color: theme.colors.text.secondary },
                      ]}
                    >
                      {t('aiDuplicate')}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              {/* Entity status chips (Q8) — disable / mute, global per entity */}
              {aiEntityId ? (
                <View style={styles.entityChipRow}>
                  <TouchableOpacity
                    onPress={() => {
                      hapticLightPress();
                      handleToggleEntityDisable();
                    }}
                    activeOpacity={0.75}
                    style={[
                      styles.toolChip,
                      entityDisabled && {
                        backgroundColor: hexToRgba(errorColor, 0.15),
                        borderColor: errorColor,
                      },
                    ]}
                    testID="ai-profile-disable-button"
                    accessibilityRole="button"
                    accessibilityLabel={
                      entityDisabled
                        ? t('enableEntity', { name: profile?.name ?? '' })
                        : t('disableEntity', { name: profile?.name ?? '' })
                    }
                  >
                    <Icon
                      name={
                        entityDisabled
                          ? 'shield-account-outline'
                          : 'shield-off-outline'
                      }
                      size={14}
                      color={
                        entityDisabled
                          ? errorColor
                          : theme.colors.text.secondary
                      }
                    />
                    <Text
                      style={[
                        styles.toolText,
                        { color: theme.colors.text.secondary },
                      ]}
                    >
                      {entityDisabled
                        ? t('enableEntity', { name: profile?.name ?? '' })
                        : t('disableEntity', { name: profile?.name ?? '' })}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => {
                      hapticLightPress();
                      handleToggleEntityMute();
                    }}
                    activeOpacity={0.75}
                    style={[
                      styles.toolChip,
                      entityMuted && {
                        backgroundColor: hexToRgba(accent, 0.15),
                        borderColor: accent,
                      },
                    ]}
                    testID="ai-profile-mute-button"
                    accessibilityRole="button"
                    accessibilityLabel={
                      entityMuted
                        ? t('unmuteEntity', { name: profile?.name ?? '' })
                        : t('muteEntity', { name: profile?.name ?? '' })
                    }
                  >
                    <Icon
                      name={entityMuted ? 'volume-high' : 'volume-off'}
                      size={14}
                      color={entityMuted ? accent : theme.colors.text.secondary}
                    />
                    <Text
                      style={[
                        styles.toolText,
                        { color: theme.colors.text.secondary },
                      ]}
                    >
                      {entityMuted
                        ? t('unmuteEntity', { name: profile?.name ?? '' })
                        : t('muteEntity', { name: profile?.name ?? '' })}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </DossierSectionCard>
          </View>,
        ]}
      </ScrollView>

      {/* ── Bottom dock: pill Chat + round Favorite / Save ── */}
      {loaded && profile ? (
        <View
          style={[
            styles.dockShell,
            { paddingBottom: 12 + safeBottom, backgroundColor: theme.colors.background.base },
          ]}
          pointerEvents="box-none"
          testID="ai-profile-dock"
        >
          {/* Short fade above the opaque dock so content melts into the base
              colour instead of showing through behind the controls. */}
          <LinearGradient
            pointerEvents="none"
            colors={[
              hexToRgba(theme.colors.background.base, 0),
              hexToRgba(theme.colors.background.base, 0.92),
              theme.colors.background.base,
            ]}
            locations={[0, 0.82, 1]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
            style={styles.dockFade}
          />
          <View style={styles.dockRow}>
          <TouchableOpacity
            onPress={() => {
              hapticLightPress();
              handleChat();
            }}
            activeOpacity={0.85}
            disabled={chatting}
            style={styles.dockChat}
            testID="ai-profile-chat-button"
            accessibilityRole="button"
            accessibilityLabel={t('aiChatButton')}
          >
            <LinearGradient
              colors={[accent, '#6a4bd0', theme.colors.accent.secondary]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.dockChatFill}
            >
              <Icon
                name={listing ? 'lock-clock' : 'chat-processing'}
                size={19}
                color="#fff"
              />
              <Text style={styles.dockChatText} numberOfLines={1}>
                {listing
                  ? `${t('market:chatPriceLabel', {
                      price: Number.isInteger(listing.priceSouls)
                        ? String(listing.priceSouls)
                        : listing.priceSouls.toFixed(2),
                    })}`
                  : t('aiChatButton')}
              </Text>
            </LinearGradient>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => {
              hapticLightPress();
              handleToggleLike();
            }}
            activeOpacity={0.75}
            style={[
              styles.dockRound,
              {
                backgroundColor: theme.colors.background.elevated,
                borderColor: hexToRgba(theme.colors.text.primary, 0.16),
              },
              profileLiked && styles.dockRoundActive,
            ]}
            testID="ai-profile-like-button"
            accessibilityRole="button"
            accessibilityLabel={t('aiLike')}
            accessibilityState={{ selected: profileLiked }}
          >
            {profileLiked ? (
              <LinearGradient
                colors={PURPLE_GRADIENT}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.dockRoundGradient}
              >
                <Icon name="heart" size={21} color="#fff" />
              </LinearGradient>
            ) : (
              <Icon
                name="heart-outline"
                size={21}
                color={theme.colors.text.secondary}
              />
            )}
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => {
              hapticLightPress();
              handleToggleSave();
            }}
            activeOpacity={0.75}
            style={[
              styles.dockRound,
              {
                backgroundColor: theme.colors.background.elevated,
                borderColor: hexToRgba(theme.colors.text.primary, 0.16),
              },
              profileSaved && styles.dockRoundActive,
            ]}
            testID="ai-profile-save-button"
            accessibilityRole="button"
            accessibilityLabel={t('aiSave')}
            accessibilityState={{ selected: profileSaved }}
          >
            <Icon
              name={profileSaved ? 'bookmark' : 'bookmark-outline'}
              size={21}
              color={profileSaved ? accent : theme.colors.text.secondary}
            />
          </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {/* ── Image comment sheet ── */}
      <ImageCommentModal
        visible={commentVisible}
        imageId={commentImageId}
        characterName={resolvedName}
        onClose={handleCommentsClosed}
        // The character's owner can moderate (copy/delete) any comment.
        canModerateAll={isOwner}
      />

      {/* ── Full-size viewer — ORIGINAL bytes as a data URL (still animates) ── */}
      <ImageViewerModal
        visible={viewerImage != null}
        imageUri={viewerUri}
        loading={viewerLoading}
        description={viewerImage?.description || undefined}
        accentColor={theme.colors.accent.primary}
        backgroundAction={
          aiEntityId && viewerImage
            ? {
                label: isViewerImageBackground
                  ? t('currentBackground')
                  : t('setAsBackground'),
                active: isViewerImageBackground,
                onPress: handleToggleImageBackground,
              }
            : undefined
        }
        onClose={() => setViewerImage(null)}
      />
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 16,
  },
  centered: {
    paddingTop: 120,
    alignItems: 'center',
  },
  empty: {
    paddingTop: 120,
  },
  // ── Header ──
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingBottom: 6,
    gap: 2,
  },
  headerBack: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '700',
    letterSpacing: 0.4,
    flexShrink: 1,
  },
  headerSpacer: {
    flex: 1,
  },
  headerEdit: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
  },
  // ── Hero ──
  heroSection: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 2,
  },
  heroChips: {
    marginTop: 10,
    gap: 6,
  },
  // ── Sections ──
  sectionWrap: {
    paddingHorizontal: 16,
    marginTop: 12,
  },
  sectionWrapLast: {
    paddingHorizontal: 16,
    marginTop: 12,
    marginBottom: 16,
  },
  bioPanelExpanded: {
    paddingBottom: 16,
  },
  addDescriptionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
  addDescriptionText: {
    fontSize: 13,
    fontWeight: '700',
  },
  emptySectionText: {
    fontSize: 13,
    lineHeight: 19,
  },
  emptySectionHint: {
    marginTop: 4,
    fontSize: 12,
    lineHeight: 18,
  },
  // ── Gallery ──
  galleryRow: {
    gap: 8,
    paddingVertical: 1,
  },
  galleryTileWrap: {
    width: 92,
    height: 92,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  galleryTile: {
    width: '100%',
    height: '100%',
  },
  // Same box as `galleryTile` so the row never reflows while bytes land.
  tileImageLoading: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageActionsList: {
    marginTop: 10,
    gap: 4,
  },
  imageActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 34,
  },
  imageDate: {
    fontSize: 11,
    flexShrink: 1,
  },
  imageActionButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  postActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 34,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  postLikeGradient: {
    width: 24,
    height: 24,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  postActionCount: {
    fontSize: 12,
  },
  // ── Lore book ──
  loreEditRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginBottom: 8,
  },
  loreEditButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  loreEditText: {
    fontSize: 12,
    fontWeight: '700',
  },
  loreEntriesWrap: {
    gap: 10,
  },
  loreEntry: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  loreEntryHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  loreEntryTitle: {
    flex: 1,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
  },
  loreStatusPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    flexShrink: 0,
  },
  loreStatusText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  loreKeys: {
    gap: 6,
  },
  loreBody: {
    marginTop: 0,
  },
  // ── Forks ──
  copiesWrap: {
    gap: 8,
  },
  copyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.10)',
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  copyName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  // ── Details ──
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  statCell: {
    flexGrow: 1,
    flexBasis: '46%',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.035)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  statValue: {
    fontSize: 19,
    lineHeight: 22,
    fontWeight: '800',
    letterSpacing: -0.1,
  },
  statLabel: {
    marginTop: 1,
    fontSize: 10,
    letterSpacing: 1,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.07)',
    marginVertical: 12,
  },
  creatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  creatorIdentity: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
  },
  creatorTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  creatorName: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '700',
  },
  creatorSub: {
    fontSize: 11,
    lineHeight: 14,
  },
  followPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 32,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  followPillActive: {
    borderWidth: 1,
  },
  followText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  // ── Owner tools ──
  toolsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  toolChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  toolChipPrimary: {
    backgroundColor: 'rgba(143,59,167,0.22)',
  },
  toolText: {
    fontSize: 12,
    fontWeight: '600',
  },
  entityChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    marginTop: 8,
  },
  // ── Bottom dock ──
  dockShell: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 12,
  },
  dockFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: -26,
    height: 26,
  },
  dockRow: {
    paddingTop: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dockChat: {
    flex: 1,
    height: 52,
    borderRadius: 999,
    overflow: 'hidden',
    shadowColor: '#8f3ba7',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.42,
    shadowRadius: 16,
    elevation: 10,
  },
  dockChatFill: {
    flex: 1,
    height: '100%',
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  dockChatText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  dockRound: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  dockRoundActive: {
    borderColor: 'rgba(255,255,255,0.28)',
  },
  dockRoundGradient: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: 'center',
    justifyContent: 'center',
  },
});


export default AIProfileScreen;
