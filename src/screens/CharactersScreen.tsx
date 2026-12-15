import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import {
  StyleSheet,
  View,
  FlatList,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  TouchableOpacity,
  ScrollView,
  Animated,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { pick } from '@react-native-documents/picker';
import { useAppTheme } from '../contexts/ThemeContext';
import { useAppAlert } from '../contexts/AppAlertContext';
import { useToast } from '../contexts/AppToastContext';
import { useBiometricLock } from '../contexts/BiometricLockContext';
import { ThemedView } from '../components/themed/ThemedView';
import { ThemedText } from '../components/themed/ThemedText';
import { ThemedButton } from '../components/themed/ThemedButton';
import { ThemedFab } from '../components/themed/ThemedFab';
import { ThemedEmptyState } from '../components/themed/ThemedEmptyState';
import { ScreenHeader } from '../components/themed/ScreenHeader';
import { HeaderMenuButton } from '../components/navigation/HeaderMenuButton';
import { HeaderNotificationButton } from '../components/navigation/HeaderNotificationButton';
import { TAB_BAR_CONTENT_PAD, TAB_BAR_FAB_OFFSET } from '../components/navigation/GlassTabBar';
import { hexToRgba } from '../utils/colorUtils';
import { hapticLightPress } from '../utils/haptics';
import { createLogger } from '../utils/logger';
import { copyAppDiagnosticsWithToast } from '../services/diagnostics/appDiagnostics';
import { TagFilterPanel } from '../components/characters/TagFilterPanel';
import { parseJsonColumn } from '../components/character-card/lorebook';
import { useReducedMotion } from '../hooks/useReducedMotion';

const log = createLogger('[CharactersScreen]');
import { CharacterProfileCard } from '../components/characters/CharacterProfileCard';
import { ManageCategoriesModal } from '../components/characters/ManageCategoriesModal';
import { CategoryFilterDropdown } from '../components/characters/CategoryFilterDropdown';
import { CharacterCardMenuModal } from '../components/characters/CharacterCardMenuModal';
import { AddToCategoryModal } from '../components/characters/AddToCategoryModal';
import { CreatePartnerModal } from '../components/characters/CreatePartnerModal';
import { AICardPickerModal } from '../components/characters/AICardPickerModal';
import {
  getAllCharacterProfiles,
  getCharacterImagesMetadata,
  getPrimaryImage,
  getDistinctTags,
  deleteCharacterProfile,
  deleteCharacterProfileCascade,
  getFavoriteCharacterProfileIds,
  toggleCharacterFavorite,
} from '../database/repositories';
import CategoryPreferencesService, {
  CharacterCategory,
} from '../services/CategoryPreferencesService';
import { createDataURL, base64ToUint8Array } from '../database/base64';
import RNFS from 'react-native-fs';
import {
  extractCharacterCardFromPNG,
  parseCharacterCard,
  mapCardToProfile,
  base64DecodeToUtf8,
} from '../utils/charactercard';
import type { TavernCardV2 } from '../utils/charactercard/types';
import {
  ImportReviewSheet,
  buildImportDetectionSummary,
} from '../components/character-card/editor-sections/ImportReviewSheet';
import type { ImportDetectionSummary } from '../components/character-card/editor-sections/ImportReviewSheet';
import {
  createEntity,
  createEntityModuleMapping,
  getEntityByCharacterProfileId,
  ReservedEntityNameError,
} from '../database/repositories';
import {
  deriveParticipantKey,
  deriveScopeFromParticipants,
} from '../database/repositories';
import { v7 as uuidv7 } from 'uuid';
import ChatPreferencesService from '../services/ChatPreferencesService';
import {
  resolvePersonaId,
  createUserPersonaFromCard,
} from '../database/repositories';
import { filterBlockedCharacterProfiles } from '../utils/blockedContentFilters';
import * as SocialService from '../services/social/SocialService';
import { CharacterProfile } from '../database/models';
import {
  CharacterCardImportError,
  persistMappedCharacterCard,
} from '../services/CharacterCardImportService';
import { openCharacterChat } from '../services/CharacterChatService';

function importMessageKey(code?: string): string {
  switch (code) {
    case 'unsupported_type':
      return 'importUnsupportedType';
    case 'parse_failed':
      return 'importParseFailed';
    case 'name_required':
      return 'importNameRequired';
    case 'read_failed':
      return 'importReadFailed';
    default:
      return 'importParseFailed';
  }
}

/**
 * Read + parse a picked character card WITHOUT persisting (3-5). The parsed
 * card + optional embedded image are shown in the `ImportReviewSheet` first;
 * persistence happens only on an explicit sheet action. Mirrors the first four
 * steps of `CharacterCardImportService.importCharacterCardFromFile`.
 */
async function parseCardFile(
  uri: string,
  mime: string,
): Promise<{ card: TavernCardV2; imageBytes?: Uint8Array }> {
  if (!uri) {
    throw new CharacterCardImportError('no_file');
  }

  let b64: string;
  try {
    b64 = await RNFS.readFile(uri, 'base64');
  } catch {
    throw new CharacterCardImportError('read_failed');
  }

  const lowerMime = (mime || '').toLowerCase();
  const lowerUri = uri.toLowerCase();

  const isPNG = lowerMime === 'image/png' || lowerUri.endsWith('.png');
  const isJSON = lowerMime === 'application/json' || lowerUri.endsWith('.json');

  if (isPNG) {
    const bytes = base64ToUint8Array(b64);
    try {
      const result = extractCharacterCardFromPNG(bytes);
      return { card: result.card, imageBytes: result.imageBytes };
    } catch {
      throw new CharacterCardImportError('parse_failed');
    }
  } else if (isJSON) {
    const text = base64DecodeToUtf8(b64);
    if (text == null) {
      throw new CharacterCardImportError('parse_failed');
    }
    try {
      return { card: parseCharacterCard(text) };
    } catch {
      throw new CharacterCardImportError('parse_failed');
    }
  }

  throw new CharacterCardImportError('unsupported_type');
}

interface PendingImport {
  card: TavernCardV2;
  mapped: ReturnType<typeof mapCardToProfile>;
  summary: ImportDetectionSummary;
}

export const CharactersScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { theme } = useAppTheme();
  const { showAlert } = useAppAlert();
  const { showToast } = useToast();
  const { withExternalFlow } = useBiometricLock();
  const { bottom: safeBottom } = useSafeAreaInsets();
  const { t } = useTranslation('characters');

  const [profiles, setProfiles] = useState<CharacterProfile[]>([]);
  const [primaryImages, setPrimaryImages] = useState<
    Record<string, string | null>
  >({});
  const [imageCounts, setImageCounts] = useState<Record<string, number>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);

  // ── 4-3: tag / creator filtering ──────────────────────────────────────────
  const [allTags, setAllTags] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [creatorFilter, setCreatorFilter] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();
  const filterBannerAnim = useRef(new Animated.Value(0)).current;
  const hasActiveFilters = selectedTags.length > 0 || creatorFilter !== null;

  // Fade/slide the active-filter banner in unless the OS wants reduced motion.
  useEffect(() => {
    if (!hasActiveFilters) return;
    if (reduceMotion) {
      filterBannerAnim.setValue(1);
      return;
    }
    filterBannerAnim.setValue(0);
    Animated.timing(filterBannerAnim, {
      toValue: 1,
      duration: 200,
      useNativeDriver: true,
    }).start();
  }, [hasActiveFilters, reduceMotion, filterBannerAnim]);

  // Sort mode: 'alpha' (A→Z), 'newest' (newest first), 'oldest' (oldest first)
  const [sortMode, setSortMode] = useState<'alpha' | 'newest' | 'oldest'>(
    'alpha',
  );
  // Whether the "new AI partner?" bottom sheet is open (opened via ＋ FAB)
  const [createVisible, setCreateVisible] = useState(false);
  // Whether the "From an Existing One" card picker is open
  const [pickerVisible, setPickerVisible] = useState(false);

  // ── Favorites + categories ─────────────────────────────────────────────
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  // Categories are SYNCED rows (engine `character_categories` +
  // `character_category_members`, step 5 "path b"): the list carries each
  // category's member ids, so both the chip counts and the filter derive from
  // ONE read. Tags are no longer the membership source.
  const [categories, setCategories] = useState<CharacterCategory[]>([]);
  // activeFilter: 'all' | 'favorites' | category id
  const [activeFilter, setActiveFilter] = useState<string>('all');
  const [manageVisible, setManageVisible] = useState(false);
  // Which profile the long-press context menu is open for (null = closed)
  const [menuProfile, setMenuProfile] = useState<CharacterProfile | null>(null);
  // Which profile the "Add to category" picker is open for (null = closed)
  const [categoryPickProfile, setCategoryPickProfile] = useState<CharacterProfile | null>(null);

  /** categoryId → member profile ids (membership ROWS, not profile tags). */
  const categoryMemberIds = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const category of categories) {
      map.set(category.id, new Set(category.profile_ids));
    }
    return map;
  }, [categories]);

  /** Does a profile belong to a category (i.e. a membership row exists)? */
  const profileHasCategory = useCallback(
    (profileId: string, categoryId: string): boolean =>
      categoryMemberIds.get(categoryId)?.has(profileId) ?? false,
    [categoryMemberIds],
  );

  /**
   * Load favorites + the synced category list. Membership comes along with the
   * list (`member_count` / `profile_ids` are engine projections), so this is a
   * single pair of reads.
   */
  const loadFavoritesAndCategories = useCallback(async () => {
    try {
      const [favIds, cats] = await Promise.all([
        getFavoriteCharacterProfileIds(),
        CategoryPreferencesService.getCategories(),
      ]);
      setFavoriteIds(new Set(favIds));
      setCategories(cats);
      // A category deleted elsewhere (another device, or the manage modal)
      // leaves the filter pointing at a dead id — fall back to "All" instead of
      // an unexplainable empty grid.
      setActiveFilter(prev =>
        prev !== 'all' && prev !== 'favorites' && !cats.some(c => c.id === prev)
          ? 'all'
          : prev,
      );
    } catch (err) {
      log.error('Failed to load favorites/categories:', err);
    }
  }, []);

  const loadProfiles = useCallback(async () => {
    try {
      // Profiles, the block list and the distinct library tags load together
      // (the tag read shares the in-flight profile read, so this is 2 requests,
      // not 6). Each dependency is isolated: a failing block/tag read must never
      // stop the grid from rendering.
      const [allProfiles, blockedIds, tags] = await Promise.all([
        getAllCharacterProfiles(),
        SocialService.getBlockedUserIds().catch(err => {
          log.warn('Failed to load blocked users — profile filter skipped:', err);
          return new Set<string>();
        }),
        // Distinct library tags for the filter chip row (4-3) — isolated so a
        // tag-load failure never aborts the profile/image load below.
        getDistinctTags().catch(tagErr => {
          log.warn('Failed to load distinct tags:', tagErr);
          return null;
        }),
      ]);

      // Hide AI characters created by blocked users app-wide. The stub block
      // list is user-id-based; the pure filter drops profiles whose id is in
      // the blocked set (the future backend resolves creator→profile ids).
      const data = filterBlockedCharacterProfiles(allProfiles, blockedIds);
      setProfiles(data);

      // Seed favorites straight from the profile rows (they carry
      // `is_favorite`) — the categories/favorites load stays for custom
      // categories and for mocks that stub getFavoriteCharacterProfileIds.
      if (data.some(p => p.is_favorite === 1)) {
        setFavoriteIds(new Set(data.filter(p => p.is_favorite === 1).map(p => p.id)));
      }

      if (tags !== null) setAllTags(tags);

      // The grid and the ＋ FAB must render NOW — the per-profile thumbnail
      // pass below fills portraits in progressively, it must not gate the UI.
      setIsLoading(false);

      // Primary images + image counts for all profiles in parallel. The list is
      // metadata-only (contract 1.8.0) and the avatar comes from the derived
      // thumbnail when the engine has one — no gallery blobs are downloaded.
      // Each card gets its portrait as soon as ITS thumbnail lands instead of
      // waiting for the whole library.
      const imageMap: Record<string, string | null> = {};
      const countMap: Record<string, number> = {};
      await Promise.all(
        data.map(async profile => {
          let imageUri: string | null = null;
          let count = 0;
          try {
            const [images, primary] = await Promise.all([
              getCharacterImagesMetadata(profile.id),
              getPrimaryImage(profile.id),
            ]);
            imageUri = primary ? createDataURL(primary.image_data, primary.mime_type) : null;
            count = images.length;
          } catch {
            imageUri = null;
            count = 0;
          }
          imageMap[profile.id] = imageUri;
          countMap[profile.id] = count;
          setPrimaryImages(prev => ({ ...prev, [profile.id]: imageUri }));
          setImageCounts(prev => ({ ...prev, [profile.id]: count }));
        }),
      );
      setPrimaryImages(imageMap);
      setImageCounts(countMap);
    } catch (err) {
      log.error('Failed to load profiles:', err);
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  }, []);

  // 3-4: live refresh of engine-authored profile changes is driven by re-reads
  // on focus (the legacy `sync:data-applied` listener is gone with the sync
  // stack). Favorites ride inside the profile row as `is_favorite`.


  // Reload on focus (handles return from edit screen)
  useFocusEffect(
    useCallback(() => {
      loadProfiles();
      loadFavoritesAndCategories();
    }, [loadFavoritesAndCategories]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadProfiles();
    setRefreshing(false);
  }, []);

/** Search + activeFilter (all/favorites/category) + tag (multi-OR) + creator filter. */
  const filteredProfiles = profiles.filter(p => {
    // Search query — prefix match on the character name ONLY (no description
    // matching, no mid/end-of-name matches).
    const q = searchQuery.trim().toLowerCase();
    const matchesQuery =
      q.length === 0 || p.name.toLowerCase().startsWith(q);
    if (!matchesQuery) return false;

    // Active filter: all / favorites / category (AND-composed with the
    // filters below). Category membership is a SYNCED membership ROW (engine
    // `character_category_members`) — a profile matches when it is a member of
    // the active category. Tags play no part here any more.
    if (activeFilter === 'favorites' && !favoriteIds.has(p.id)) return false;
    if (activeFilter !== 'all' && activeFilter !== 'favorites') {
      if (!profileHasCategory(p.id, activeFilter)) {
        return false;
      }
    }

    if (selectedTags.length > 0) {
      const tags = parseJsonColumn<string[]>(p.tags) ?? [];
      const matchesAnyTag = tags.some(tag =>
        selectedTags.some(sel => sel.toLowerCase() === tag.toLowerCase()),
      );
      if (!matchesAnyTag) return false;
    }

    if (creatorFilter) {
      const creator = (p.creator ?? '').trim();
      if (creator.toLowerCase() !== creatorFilter.toLowerCase()) return false;
    }

    return true;
  });

  /** Usage counts for the tag suggestions / "Show all" sheet. Deduped per card
   *  (a card carrying the same tag twice counts once), case-insensitive. */
  const tagCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const profile of profiles) {
      const tags = parseJsonColumn<string[]>(profile.tags) ?? [];
      if (!Array.isArray(tags)) continue;
      const seen = new Set<string>();
      for (const raw of tags) {
        const tag = typeof raw === 'string' ? raw.trim() : '';
        if (!tag) continue;
        const key = tag.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        counts[key] = (counts[key] ?? 0) + 1;
      }
    }
    return counts;
  }, [profiles]);

  const handleCreatorPress = useCallback((creator: string) => {
    setCreatorFilter(creator);
  }, []);

  const clearFilters = useCallback(() => {
    setSelectedTags([]);
    setCreatorFilter(null);
  }, []);

  // ── Sort ──────────────────────────────────────────────────────────────
  // 'alpha'  — alphabetical by name (case-insensitive)
  // 'newest' — newest created first (created_at desc)
  // 'oldest' — oldest created first (created_at asc)
  const sortedProfiles = [...filteredProfiles].sort((a, b) => {
    if (sortMode === 'newest') {
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    }
    if (sortMode === 'oldest') {
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  /**
   * Filter chips: "All" and "Favorites" are always shown as quick chips.
   * User categories are collapsed into the category dropdown (next to the
   * manage chip) so a large category list stays manageable.
   */
  interface FilterChipItem {
    key: string;
    label: string;
    icon?: string;
  }
  const filterChips: FilterChipItem[] = [
    { key: 'all', label: t('filterAll'), icon: 'view-grid-outline' },
    { key: 'favorites', label: t('filterFavorites'), icon: 'heart-outline' },
  ];

  const handleToggleFavorite = async (profile: CharacterProfile) => {
    try {
      const nowFav = await toggleCharacterFavorite(profile.id);
      setFavoriteIds(prev => {
        const next = new Set(prev);
        if (nowFav) next.add(profile.id);
        else next.delete(profile.id);
        return next;
      });
    } catch (err) {
      log.error('Failed to toggle favorite:', err);
    }
  };

  const handleCategoriesChanged = useCallback(() => {
    // Category writes no longer touch profile tags: refresh the synced list
    // (names, order, membership projections) and nothing else.
    loadFavoritesAndCategories();
  }, [loadFavoritesAndCategories]);

  const handleEdit = (profile: CharacterProfile) => {
    navigation.navigate('CreateAI', { editProfileId: profile.id });
  };

  /**
   * Open a chat with the character that uses this profile.
   *
   * ChatDetail requires an ENTITY linked to the character profile (plus the
   * impersonated "user" entity). If no entity uses this profile yet, one is
   * created on the fly (mirroring the CreateAI flow), synced to the engine so
   * INIT_ENTITY succeeds, and the user is dropped straight into the chat.
   */
  const handleChatPress = async (profile: CharacterProfile) => {
    try {
      await openCharacterChat(
        profile,
        {
          navigateToChat: params => navigation.navigate('ChatDetail', params),
        },
      );
    } catch (err) {
      log.error('Failed to open chat:', err);
      // D33 (review-5 UX pin): a card whose NAME is reserved (`user` /
      // `deleted`) can never mint an entity id — dedicated guidance, never
      // the bare generic failure.
      if (err instanceof ReservedEntityNameError) {
        showAlert(t('common:error'), t('chatOpenReservedName'));
        return;
      }
      showAlert(t('common:error'), t('chatOpenFailed'), [
        { text: t('common:close'), style: 'cancel' },
        {
          text: t('common:copyDiagnostics'),
          onPress: () => {
            void copyAppDiagnosticsWithToast(showToast, {
              success: t('common:diagnosticsCopied'),
              failure: t('common:diagnosticsCopyFailed'),
            });
          },
        },
      ]);
    }
  };

  const handleLongPress = (profile: CharacterProfile) => {
    setMenuProfile(profile);
  };

  const closeMenu = () => setMenuProfile(null);

  /**
   * Delete a profile (from the long-press context menu). Keeps the delete
   * confirmation dialog so the destructive action is never accidental.
   */
  const handleDeleteProfile = (profile: CharacterProfile) => {
    showAlert(
      t('deleteConfirmTitle'),
      t('deleteConfirmMessage', { name: profile.name }),
      [
        { text: t('common:cancel'), style: 'cancel' },
        {
          text: t('common:delete'),
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteCharacterProfileCascade(profile.id);
              setProfiles(prev => prev.filter(p => p.id !== profile.id));
              showToast(t('deletedToast', { name: profile.name }));
              setPrimaryImages(prev => {
                const next = { ...prev };
                delete next[profile.id];
                return next;
              });
              setImageCounts(prev => {
                const next = { ...prev };
                delete next[profile.id];
                return next;
              });
            } catch {
              showAlert(t('common:error'), t('deleteFailed'));
            }
          },
        },
      ],
    );
  };

  const handleMenuAddToCategory = (profile: CharacterProfile) => {
    setCategoryPickProfile(profile);
  };

  /**
   * "Avatar appearances" (avatar feature 5-2): the per-character binding list
   * and the tiered expression editor live on their own screens; this closes the
   * context menu first so back-nav returns to the character list.
   */
  const handleOpenAppearances = (profile: CharacterProfile) => {
    closeMenu();
    navigation.navigate('CharacterAppearances', {
      profileId: profile.id,
      profileName: profile.name,
    });
  };

  /**
   * "Create persona from this card" (decision 4/7/12). IMMEDIATE full-copy
   * create: `createUserPersonaFromCard` copies the FULL card (all V3 +
   * Soulbits fields, all images with the primary flag preserved, provenance
   * as-is, name deduped) into a fresh `user` entity, then the persona editor
   * opens on the new persona. The old identity-only prefill path is retired.
   */
  const handleCreatePersonaFromCard = async (profile: CharacterProfile) => {
    closeMenu();
    try {
      const persona = await createUserPersonaFromCard(profile.id);
      navigation.navigate('PersonaEdit', { entityId: persona.id });
    } catch (err) {
      log.error('Failed to create persona from card:', err);
      showAlert(t('common:error'), t('persona:personaCreateFromCardFailed'));
    }
  };

  const closeCategoryPick = () => setCategoryPickProfile(null);

  /**
   * Toggle a profile's membership in a category (from the "Add to category"
   * picker). Membership is a SYNCED junction row
   * (`character_category_members`) written through the engine's
   * `POST|DELETE /api/character-categories/:id/members` routes — profile TAGS
   * are untouched. The list is re-read afterwards so the chips/counts reflect
   * the engine's truth (the engine echoes the updated row).
   */
  const handleCategoryPickToggle = async (categoryId: string, assign: boolean) => {
    const profile = categoryPickProfile;
    if (!profile) return;
    try {
      await CategoryPreferencesService.setProfileMembership(
        categoryId,
        profile.id,
        assign,
      );
      // Optimistic local projection so the picker + counts react instantly;
      // the reload below reconciles with the engine.
      setCategories(prev =>
        prev.map(category => {
          if (category.id !== categoryId) return category;
          const members = new Set(category.profile_ids);
          if (assign) members.add(profile.id);
          else members.delete(profile.id);
          return {
            ...category,
            profile_ids: [...members],
            member_count: members.size,
          };
        }),
      );
      loadFavoritesAndCategories();
    } catch (err) {
      log.error('Failed to update category membership:', err);
    }
  };

  /** Assigned categories for the profile in the "Add to category" picker. */
  const categoryPickState: Record<string, boolean> = {};
  if (categoryPickProfile) {
    for (const cat of categories) {
      categoryPickState[cat.id] = profileHasCategory(categoryPickProfile.id, cat.id);
    }
  }

  /** categoryId → member count of characters visible in this grid. */
  const categoryMemberCounts: Record<string, number> = {};
  {
    const visibleProfileIds = new Set(profiles.map(p => p.id));
    for (const cat of categories) {
      const members = categoryMemberIds.get(cat.id);
      categoryMemberCounts[cat.id] = members
        ? [...members].filter(id => visibleProfileIds.has(id)).length
        : 0;
    }
  }

  /**
   * "New AI Partner" — opens the Create AI Partner wizard (fresh profile
   * mode, the "Create new profile" card is selected by default).
   */
  const handleCreateNew = () => {
    navigation.navigate('CreateAI', {});
  };

  /**
   * "From an Existing One" — open the card picker sheet (live-link mode). The
   * picked card is SHARED: the new AI entity references the SAME character
   * profile (engine parity) instead of forking it.
   */
  const handleFromExisting = () => {
    setPickerVisible(true);
  };

  /** A profile was picked in the card picker. */
  const handlePickerSelect = (profile: CharacterProfile) => {
    setPickerVisible(false);
    // LIVE LINK (engine parity): the new AI entity references the SAME
    // character profile — no card fork. CreateAIScreen prefills from the
    // shared card; the picked profile's id rides `prefillProfileId` and the
    // entity alias comes from the name the user types there.
    navigation.navigate('CreateAI', { prefillProfileId: profile.id });
  };

  /**
   * Card tap → AI profile screen (the AI's own profile view, mirroring the
   * user's My Profile screen: avatar, name, description, images / likes /
   * chats tabs + other forks of the same AI).
   */
  const handleOpenAIProfile = (profile: CharacterProfile) => {
    navigation.navigate('AIProfile', { profileId: profile.id });
  };

  const handleImportCard = async () => {
    let docs;
    try {
      // Opening the system file picker backgrounds the app (DocumentsUI is a
      // separate Activity). Run it as an external flow so the app-lock is
      // suspended for the picker round-trip instead of locking mid-import.
      docs = await withExternalFlow(() => pick({ type: ['image/png', 'application/json'] }));
    } catch {
      // User cancelled or picker error — silent.
      return;
    }
    const doc = docs[0];
    if (!doc) return;
    try {
      // Parse + map BEFORE persisting so ImportReviewSheet can review what was
      // detected (greeting / alternates / lorebook / tags / provenance). The
      // profile is persisted only on an explicit sheet action (3-5, §A16).
      const { card, imageBytes } = await parseCardFile(doc.uri, doc.type ?? '');
      const mapped = mapCardToProfile(card, imageBytes);
      setPendingImport({
        card,
        mapped,
        summary: buildImportDetectionSummary(card),
      });
    } catch (e) {
      const code = e instanceof CharacterCardImportError ? e.code : undefined;
      const messageKey = importMessageKey(code);
      showAlert(t('importFailed'), t(messageKey));
    }
  };

  /**
   * Persist the already-mapped profile + optional embedded portrait (3-5).
   *
   * Returns the ENGINE-minted profile id — the mapper's `profile.id` /
   * `image.character_profile_id` are client-side placeholders and do not exist
   * engine-side, so the id from the create response is the only one that can be
   * used for the image upload, the reload or the editor deep-link (O-2).
   */
  const persistImported = async (
    mapped: ReturnType<typeof mapCardToProfile>,
  ): Promise<string> => {
    const { profileId } = await persistMappedCharacterCard(mapped);
    return profileId;
  };

  const closeReviewAndRefresh = async () => {
    setPendingImport(null);
    await loadProfiles();
  };

  /**
   * Import failure surface. A `CharacterCardImportError` means the CARD could
   * not be read (parse/type/name) and its own copy is accurate; anything else
   * is a persistence failure and must NOT be reported as "could not read this
   * character card" (O-2: a persist failure was shown as a parse failure).
   */
  const handleImportError = (err: unknown) => {
    log.error('Failed to persist imported card:', err);
    const messageKey =
      err instanceof CharacterCardImportError
        ? importMessageKey(err.code)
        : 'importSaveFailed';
    showAlert(t('importFailed'), t(messageKey));
    setPendingImport(null);
  };

  /** Sheet Save — persist + reload + sync. */
  const handleImportSave = async () => {
    if (!pendingImport) return;
    try {
      await persistImported(pendingImport.mapped);
      await closeReviewAndRefresh();
    } catch (e) {
      handleImportError(e);
    }
  };

  /** "Review & edit fields" — persist, then deep-link the profile editor. */
  const handleImportReviewAndEdit = async () => {
    if (!pendingImport) return;
    try {
      const profileId = await persistImported(pendingImport.mapped);
      await closeReviewAndRefresh();
      navigation.navigate('CreateAI', { editProfileId: profileId });
    } catch (e) {
      handleImportError(e);
    }
  };

  /** No-greeting CTA — persist, then open the editor to author/generate one. */
  const handleImportGenerateGreeting = async () => {
    if (!pendingImport) return;
    try {
      const profileId = await persistImported(pendingImport.mapped);
      await closeReviewAndRefresh();
      navigation.navigate('CreateAI', { editProfileId: profileId });
    } catch (e) {
      handleImportError(e);
    }
  };

  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const baseHex = theme.colors.background.base;
  const inputBg = hexToRgba(baseHex, 0.55);

  return (
    <ThemedView style={styles.container}>
      {/* Header + search bar (child) */}
      <ScreenHeader
        title={t('title')}
        titleRight={
          <>
          {/* ── Sort button — cycles Alpha / Newest / Oldest ── */}
          <TouchableOpacity
            onPress={() => {
              hapticLightPress();
              setSortMode(prev =>
                prev === 'alpha' ? 'newest' : prev === 'newest' ? 'oldest' : 'alpha',
              );
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={[
              styles.sortChip,
              { backgroundColor: hexToRgba(baseHex, 0.55), borderColor: hexToRgba(accent, 0.25) },
            ]}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={t('sortLabel', { mode: sortMode })}
            testID="sort-button"
          >
            <MaterialCommunityIcons
              name={
                sortMode === 'alpha'
                  ? 'sort-alphabetical-ascending'
                  : sortMode === 'newest'
                    ? 'sort-clock-descending-outline'
                    : 'sort-clock-ascending-outline'
              }
              size={15}
              color={accent}
            />
            <ThemedText size={12} weight="medium" variant="accent">
              {t(`sortMode.${sortMode}`)}
            </ThemedText>
          </TouchableOpacity>
          </>
        }
        right={
          <View style={styles.headerRightRow}>
            <HeaderNotificationButton />
            <HeaderMenuButton />
          </View>
        }
      >
        <View
          style={[
            styles.searchContainer,
            { backgroundColor: inputBg, borderColor: hexToRgba(accent, 0.25) },
          ]}
        >
          <MaterialCommunityIcons
            name="magnify"
            size={20}
            color={theme.colors.text.muted}
            style={styles.searchIcon}
          />
          <TextInput
            style={[styles.searchInput, { color: theme.colors.text.primary }]}
            placeholder={t('searchPlaceholder')}
            placeholderTextColor={theme.colors.text.disabled}
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
          />
          {searchQuery.length > 0 && (
            <MaterialCommunityIcons
              name="close-circle"
              size={18}
              color={theme.colors.text.muted}
              onPress={() => setSearchQuery('')}
              style={styles.clearIcon}
            />
          )}
        </View>

        {/* Filter chips — All / Favorites + category dropdown + manage */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
          keyboardShouldPersistTaps="handled"
        >
          {filterChips.map(chip => {
            const isActive = activeFilter === chip.key;
            return (
              <TouchableOpacity
                key={chip.key}
                onPress={() => {
                  hapticLightPress();
                  setActiveFilter(chip.key);
                }}
                style={[
                  styles.chip,
                  isActive && styles.chipActive,
                  {
                    backgroundColor: isActive
                      ? hexToRgba(accent, 0.22)
                      : hexToRgba(theme.colors.background.base, 0.55),
                    borderColor: isActive ? accent : hexToRgba(accent, 0.25),
                  },
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: isActive }}
                accessibilityLabel={chip.label}
                testID={`filter-chip-${chip.key}`}
              >
                {chip.icon && (
                  <MaterialCommunityIcons
                    name={chip.icon}
                    size={14}
                    color={isActive ? accent : theme.colors.text.muted}
                  />
                )}
                <ThemedText
                  size={13}
                  variant={isActive ? 'accent' : 'primary'}
                  weight={isActive ? 'bold' : 'normal'}
                >
                  {chip.label}
                </ThemedText>
              </TouchableOpacity>
            );
          })}

          {/* Category dropdown — collapses all user categories into one trigger
              so a large category list stays manageable. Includes the
              "Manage categories" action inside the sheet. */}
          <CategoryFilterDropdown
            selected={activeFilter}
            categories={categories}
            counts={categoryMemberCounts}
            placeholder={t('categoryFilterPlaceholder')}
            title={t('categoryFilterTitle')}
            manageLabel={t('manageCategories')}
            emptyLabel={t('categoryFilterEmpty')}
            onSelect={setActiveFilter}
            onManagePress={() => setManageVisible(true)}
          />
        </ScrollView>
      </ScreenHeader>

      {/* 4-3: one collapsible Filter panel (tag input + selected chips +
          top-12 suggestions + "Show all" sheet). Hidden until the library has tags. */}
      {allTags.length > 0 && (
        <TagFilterPanel
          tags={selectedTags}
          onChange={setSelectedTags}
          allTags={allTags}
          tagCounts={tagCounts}
          testID="tag-filter-row"
        />
      )}

      {/* Active-filter banner (creator filter + clear) — animated entrance
          unless the OS requests reduced motion. */}
      {hasActiveFilters && (
        <Animated.View
          testID={
            reduceMotion
              ? 'active-filter-banner-static'
              : 'active-filter-banner-animated'
          }
          style={[
            styles.filterBanner,
            { opacity: filterBannerAnim },
          ]}
        >
          {creatorFilter && (
            <View style={[styles.filterChip, { borderColor: hexToRgba(accent, 0.45), backgroundColor: accent + '1A' }]}>
              <MaterialCommunityIcons
                name="account-filter-outline"
                size={14}
                color={accent}
              />
              <ThemedText size={13} variant="accent">
                {t('filterByCreator', { creator: creatorFilter })}
              </ThemedText>
              <TouchableOpacity
                onPress={() => setCreatorFilter(null)}
                accessibilityRole="button"
                accessibilityLabel={t('clearFilters')}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              >
                <MaterialCommunityIcons name="close-circle" size={16} color={accent} />
              </TouchableOpacity>
            </View>
          )}
          <TouchableOpacity
            onPress={clearFilters}
            accessibilityRole="button"
            style={styles.clearFiltersButton}
            testID="clear-filters"
          >
            <ThemedText size={13} variant="accent" weight="bold">
              {t('clearFilters')}
            </ThemedText>
          </TouchableOpacity>
        </Animated.View>
      )}

      {/* FlatList ALWAYS renders so RefreshControl is always reachable.
          Use ListEmptyComponent for empty state, loading overlay for initial load. */}
      <FlatList style={{ flex: 1 }}
        data={sortedProfiles}
        keyExtractor={item => item.id}
        numColumns={2}
        columnWrapperStyle={sortedProfiles.length > 0 ? styles.columnWrapper : undefined}
        contentContainerStyle={[
          styles.listContent,
          { flexGrow: 1, paddingBottom: TAB_BAR_CONTENT_PAD + safeBottom },
          filteredProfiles.length === 0 && styles.emptyListContent,
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[theme.colors.accent.primary]}
            tintColor={theme.colors.accent.primary}
            progressBackgroundColor={theme.colors.background.surface}
          />
        }
        ListEmptyComponent={
          isLoading ? (
            <View style={styles.centered}>
              <ActivityIndicator size="large" color={theme.colors.accent.primary} />
            </View>
) : hasActiveFilters ? (
            // Active tag/creator filters produced no results
            <ThemedEmptyState
              icon="filter-remove-outline"
              title={t('noResults')}
              subtitle={t('noResultsHint')}
              style={styles.emptyContainer}
              action={
                <ThemedButton
                  variant="outline"
                  label={t('clearFilters')}
                  onPress={clearFilters}
                  style={styles.emptyButton}
                  testID="empty-clear-filters"
                />
              }
            />
          ) : searchQuery ? (
            // Search produced no results
            <ThemedEmptyState
              icon="file-search-outline"
              title={t('noResults')}
              subtitle={t('noResultsHint')}
              style={styles.emptyContainer}
            />
          ) : activeFilter === 'favorites' ? (
            // No favorites yet
            <ThemedEmptyState
              icon="heart-outline"
              title={t('noFavoritesTitle')}
              subtitle={t('noFavoritesHint')}
              style={styles.emptyContainer}
            />
          ) : activeFilter !== 'all' ? (
            // A category has no characters
            <ThemedEmptyState
              icon="shape-outline"
              title={t('categoryEmptyTitle')}
              subtitle={t('categoryEmptyHint')}
              style={styles.emptyContainer}
            />
          ) : (
            // No profiles at all
            <ThemedEmptyState
              icon="account-group-outline"
              title={t('noProfiles')}
              subtitle={t('noProfilesHint')}
              style={styles.emptyContainer}
              action={
                <ThemedButton
                  variant="primary"
                  label={t('createFirst')}
                  onPress={handleCreateNew}
                  style={styles.emptyButton}
                />
              }
            />
          )
        }
        renderItem={({ item }) => (
          <CharacterProfileCard
            profile={item}
            imageUri={primaryImages[item.id] ?? null}
            imageCount={imageCounts[item.id] ?? 0}
            isFavorite={favoriteIds.has(item.id)}
            onFavoriteToggle={() => handleToggleFavorite(item)}
            onPress={() => handleOpenAIProfile(item)}
            onLongPress={() => handleLongPress(item)}
            onChatPress={() => handleChatPress(item)}
            onCreatorPress={handleCreatorPress}
          />
        )}
      />

      {/* FAB — opens the "new AI partner?" sheet (hidden during initial load) */}
      {!isLoading && (
        <View style={[styles.fabGroup, { bottom: TAB_BAR_FAB_OFFSET + safeBottom }]}>
          <ThemedFab
            icon="plus"
            onPress={() => setCreateVisible(true)}
            style={styles.fabFab}
            testID="add-ai-partner"
          />
        </View>
      )}

{/* Post-import review (3-5) — opens after the card parses, before persist. */}
      <ImportReviewSheet
        open={pendingImport !== null}
        summary={pendingImport?.summary ?? null}
        onCancel={() => setPendingImport(null)}
        onSave={handleImportSave}
        onReviewAndEdit={handleImportReviewAndEdit}
        onGenerateGreeting={handleImportGenerateGreeting}
      />

      {/* "New AI partner?" bottom sheet (create / from existing / import) */}
      <CreatePartnerModal
        visible={createVisible}
        onClose={() => setCreateVisible(false)}
        onNewPartner={handleCreateNew}
        onFromExisting={handleFromExisting}
        onImport={handleImportCard}
        hasExistingProfiles={profiles.length > 0}
      />

      {/* Card picker — live-links a card to a NEW AI entity ("From an
          Existing One" flow: the entity references the shared profile) */}
      <AICardPickerModal
        visible={pickerVisible}
        mode="fromExisting"
        onClose={() => setPickerVisible(false)}
        onSelect={handlePickerSelect}
      />

      {/* Manage categories bottom sheet — the synced category list. Rename and
          delete are engine-side mutations (id-keyed, so membership follows the
          row); profile tags are never rewritten. */}
      <ManageCategoriesModal
        visible={manageVisible}
        categories={categories}
        onClose={() => setManageVisible(false)}
        onChange={handleCategoriesChanged}
        onCreate={async name => {
          await CategoryPreferencesService.createCategory(name);
        }}
        onRename={async (categoryId, name) => {
          await CategoryPreferencesService.renameCategory(categoryId, name);
        }}
        onDelete={async categoryId => {
          await CategoryPreferencesService.deleteCategory(categoryId);
        }}
      />

      {/* Long-press context menu */}
      <CharacterCardMenuModal
        visible={!!menuProfile}
        characterName={menuProfile?.name ?? ''}
        onClose={closeMenu}
        onEdit={() => menuProfile && handleEdit(menuProfile)}
        onDelete={() => menuProfile && handleDeleteProfile(menuProfile)}
        onAddToCategory={() => menuProfile && handleMenuAddToCategory(menuProfile)}
        onCreatePersonaFromCard={() => menuProfile && handleCreatePersonaFromCard(menuProfile)}
        onOpenAppearances={() => menuProfile && handleOpenAppearances(menuProfile)}
      />

      {/* Add-to-category picker (from long-press menu) */}
      <AddToCategoryModal
        visible={!!categoryPickProfile}
        characterName={categoryPickProfile?.name ?? ''}
        categories={categories}
        assigned={categoryPickState}
        onToggle={handleCategoryPickToggle}
        onClose={closeCategoryPick}
      />
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  // ── 4-3 filter row / banner ──
  filterBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 20,
    paddingBottom: 8,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  clearFiltersButton: {
    paddingVertical: 4,
  },
  headerRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sortChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    marginRight: 8,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    height: 48,
    marginTop: 12,
    marginBottom: 8,
  },
  // ── Filter chips ──
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 2,
    paddingBottom: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
  },
  chipActive: {
    borderWidth: 1.5,
  },
  searchIcon: { marginRight: 8 },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 0 },
  clearIcon: { marginLeft: 6 },
  fabGroup: {
    position: 'absolute',
    right: 24,
    alignItems: 'flex-end',
    zIndex: 10,
    elevation: 10,
  },
  fabFab: {
    bottom: 0,
    right: 0,
  },
  listContent: { padding: 12, paddingBottom: 80 },
  emptyListContent: { flex: 1 },
  // align-items: stretch + flex card chain = both cards in a row share the
  // taller card's height; a lone card keeps its natural height.
  columnWrapper: { gap: 12, marginBottom: 12, alignItems: 'stretch' },
  centered: { paddingTop: 100, justifyContent: 'center', alignItems: 'center' },
  emptyContainer: {
    width: '100%',
  },
  emptyButton: { width: '100%' },
});
