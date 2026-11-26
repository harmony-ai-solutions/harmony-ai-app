/**
 * MarketplacePublishScreen — publish ANY content on the marketplace for a Bits
 * price or free.
 *
 * Wizard steps (Phase 09.1, UI-SPEC Surface 2 §A):
 *   type → source → details → [payload] → preview
 *
 * The bracketed `payload` step exists ONLY for the four structured kinds
 * (`text_pack`, `image_pack`, `voice_design`, `inference_preset`). The three
 * pre-existing kinds (`character_card`, `theme`, and every legacy free-text
 * character field) keep their original FOUR-step flow verbatim — extension only,
 * never a redesign (roadmap amendment scope).
 *
 * The publish outcome is split honestly on the returned status: a listing that
 * lands `pending` is NEVER toasted as "live" (UI-SPEC Copywriting + D-MKT-05).
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  Pressable,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Image,
  ScrollView,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { launchImageLibrary } from 'react-native-image-picker';
import { useAppTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/AppToastContext';
import { useBiometricLock } from '../contexts/BiometricLockContext';
import { ThemedView } from '../components/themed/ThemedView';
import { ScreenHeader } from '../components/themed/ScreenHeader';
import { KeyboardAwareScrollView } from '../components/themed/KeyboardAwareScrollView';
import { ThemedButton } from '../components/themed/ThemedButton';
import { hexToRgba } from '../utils/colorUtils';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  MARKETPLACE_ITEM_TYPES,
  MARKETPLACE_LISTING_KINDS,
  hasStructuredPayload,
  itemTypeIcon,
  itemTypeLabelKey,
  legacyItemTypeToKind,
  listingKindIcon,
  listingKindLabelKey,
  type MarketplaceItemType,
  validateImagePackPayload,
  validateInferencePresetPayload,
  validateTextPackPayload,
  validateVoiceDesignPayload,
  type ImagePackPayload,
  type InferencePresetPayload,
  type MarketplaceListingKind,
  type PayloadValidation,
  type StructuredPayload,
  type TextPackPayload,
  type VoiceDesignPayload,
} from '../utils/marketTypes';
import {
  getUserCharacterProfiles,
  getCharacterProfile,
  getPrimaryImage,
} from '../database/repositories';
import type { CharacterSnapshot } from '../services/marketplace/MarketplaceService';
import {
  publishListing,
  getListing,
  updateListing,
} from '../services/marketplace/MarketplaceService';
import {
  VisibilitySettingsSection,
  type VisibilityValue,
} from '../components/market/VisibilitySettingsSection';
import {
  SourcePickerStep,
  type SourceCandidate,
} from '../components/market/SourcePickerStep';
import { PayloadSummaryStep } from '../components/market/PayloadSummaryStep';
import type { RootStackParamList } from '../navigation/AppNavigator';

type RouteParams = RouteProp<RootStackParamList, 'MarketplacePublish'>;

/**
 * `payload` is inserted between `details` and `preview` for structured kinds
 * only; the three legacy kinds never see it.
 */
type Step = 'type' | 'source' | 'details' | 'payload' | 'preview';

export const MarketplacePublishScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<RouteParams>();
  const { t } = useTranslation('market');
  const { theme } = useAppTheme();
  const { showToast } = useToast();
  const { bottom: safeBottom } = useSafeAreaInsets();

  // Preload from AI Profile "Sell this character".
  const preloadProfileId = route.params?.profileId;
  // Edit mode — route has a listingId for an existing listing.
  const editListingId = route.params?.listingId ?? null;
  const isEdit = !!editListingId;

  const [step, setStep] = useState<Step>(isEdit ? 'details' : 'type');
  const [itemType, setItemType] = useState<MarketplaceItemType | null>(
    preloadProfileId ? 'character' : null,
  );
  /**
   * The SIX-KIND wire kind being published. Derived from the legacy item type
   * for the three existing kinds; set DIRECTLY when the user taps one of the
   * four new structured kind cards.
   */
  const [listingKind, setListingKind] = useState<MarketplaceListingKind | null>(
    preloadProfileId ? 'character_card' : null,
  );
  /** Selected source candidate ids + their candidates (for payload assembly). */
  const [sourceSelection, setSourceSelection] = useState<SourceCandidate[]>([]);
  /** Assembled structured payload (null until the source step resolves it). */
  const [structuredPayload, setStructuredPayload] = useState<StructuredPayload | null>(null);
  /**
   * True ONLY when the user entered through one of the four NEW kind cards.
   *
   * This is deliberately NOT derived from the wire kind: a legacy free-text
   * character field (backstory/personality/prompt/…) is delivered as a
   * `text_pack` on the wire but must keep its original FOUR-step flow. The flag
   * records the ROUTE the user took, which is what the step sequence follows.
   */
  const [structuredFlow, setStructuredFlow] = useState(false);
  const [characters, setCharacters] = useState<
    { id: string; name: string }[]
  >([]);
  const [sourceProfileId, setSourceProfileId] = useState<string | null>(
    preloadProfileId ?? null,
  );
  const [textMode, setTextMode] = useState<'fromCharacter' | 'scratch'>('fromCharacter');

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [tags, setTags] = useState('');
  const [price, setPrice] = useState('');
  const [isFree, setIsFree] = useState(false);

  const [scratchText, setScratchText] = useState('');
  const [publishing, setPublishing] = useState(false);

  // Availability intent for the future backend's visibility contract
  // (20-Backend-Concept). Publishing from this screen ALWAYS creates
  // marketplace content, so the control initializes to 'marketplace' — the
  // private/public options represent the listing's availability intent and
  // are persisted here in the draft state. The stub backend currently
  // ignores them beyond the marketplace classification (it only understands
  // marketplace semantics), but the UI contract stays ready for the backend.
  const [visibility, setVisibility] = useState<VisibilityValue>('marketplace');

  // ── Photo (listing thumbnail) ─────────────────────────────────────────
  const { withExternalFlow } = useBiometricLock();
  const [photoData, setPhotoData] = useState<string | null>(null);
  const [photoMime, setPhotoMime] = useState<string | null>(null);

  const handlePickPhoto = async () => {
    try {
      const result = await withExternalFlow(() =>
        launchImageLibrary({
          mediaType: 'photo',
          includeBase64: true,
          quality: 0.8,
        }),
      );
      if (result.assets && result.assets[0]?.base64) {
        const asset = result.assets[0];
        setPhotoData(asset.base64!);
        setPhotoMime(asset.type ?? 'image/jpeg');
      }
    } catch {
      // picker cancelled / failed — ignore
    }
  };

  // Load characters for the source step when the type is character/text.
  const loadCharacters = useCallback(async () => {
    try {
      const profiles = await getUserCharacterProfiles(false);
      setCharacters(profiles.map(p => ({ id: p.id, name: p.name })));
    } catch {
      setCharacters([]);
    }
  }, []);

  /** Start the LEGACY (three-kind) flow from an item-type card. */
  const startFlow = (type: MarketplaceItemType) => {
    setItemType(type);
    setListingKind(legacyItemTypeToKind(type));
    setStructuredFlow(false);
    setSourceSelection([]);
    setStructuredPayload(null);
    if (type === 'character' || type === 'backstory' || type === 'description' ||
        type === 'personality' || type === 'prompt' || type === 'dialogue') {
      loadCharacters();
    }
    setStep('source');
  };

  /**
   * Start a STRUCTURED-kind flow from one of the four new kind cards.
   * These kinds have no legacy item type; the picker loads local content.
   */
  const startStructuredFlow = (kind: MarketplaceListingKind) => {
    setItemType(null);
    setListingKind(kind);
    setStructuredFlow(true);
    setSourceSelection([]);
    setStructuredPayload(null);
    // A structured picker always needs a character to draw content FROM.
    loadCharacters();
    setStep('source');
  };

  /**
   * Assemble the per-kind payload from the picked source candidates.
   * Runs whenever the selection changes; the payload step then validates it.
   */
  const buildPayloadFromSelection = useCallback(
    (kind: MarketplaceListingKind, picked: SourceCandidate[]): StructuredPayload | null => {
      switch (kind) {
        case 'text_pack': {
          // One entry per picked character field.
          const entries = picked.map(c => ({
            keys: [c.label],
            content: c.detail ?? c.label,
            enabled: true,
            name: c.label,
          }));
          const payload: TextPackPayload = {
            name: title.trim() || t('listingKindTextPack'),
            entries,
          };
          return payload;
        }
        case 'image_pack': {
          const payload: ImagePackPayload = {
            images: picked.map((c, index) => ({
              image_data: c.thumbnailData ?? '',
              mime_type: normalizePackMime(c.mimeType),
              description: c.label,
              is_primary: index === 0,
              display_order: c.displayOrder ?? index,
            })),
          };
          return payload;
        }
        case 'voice_design': {
          const first = picked[0];
          if (!first) return null;
          // The selected engine voice config seeds the payload; the user edits
          // the name/tunables in Harmony Link, not here (creation surface).
          const payload: VoiceDesignPayload = {
            name: first.label,
            config: {
              model: '',
              operation_mode: '',
              language: '',
              voice: first.label,
            },
          };
          return payload;
        }
        case 'inference_preset': {
          const first = picked[0];
          if (!first) return null;
          const payload: InferencePresetPayload = {
            name: first.label,
            params: {},
          };
          return payload;
        }
        default:
          return null;
      }
    },
    [t, title],
  );

  /** Validate the assembled payload against the frozen per-kind caps. */
  const validatePayload = useCallback(
    (kind: MarketplaceListingKind | null, payload: StructuredPayload | null): PayloadValidation => {
      if (!kind || !payload) return { valid: false, errorKey: 'payloadErrorMissing' };
      switch (kind) {
        case 'text_pack':
          return validateTextPackPayload(payload as TextPackPayload);
        case 'image_pack':
          return validateImagePackPayload(payload as ImagePackPayload);
        case 'voice_design':
          return validateVoiceDesignPayload(payload as VoiceDesignPayload);
        case 'inference_preset':
          return validateInferencePresetPayload(payload as InferencePresetPayload);
        default:
          return { valid: true };
      }
    },
    [],
  );

  const handleSelectionChange = useCallback(
    (ids: string[], candidates: SourceCandidate[]) => {
      setSourceSelection(candidates);
      if (listingKind) {
        setStructuredPayload(buildPayloadFromSelection(listingKind, candidates));
      }
    },
    [listingKind, buildPayloadFromSelection],
  );

  // ── Edit mode: prefill from the existing listing ──────────────────────
  useEffect(() => {
    if (!isEdit || !editListingId) return;
    (async () => {
      try {
        const listing = await getListing(editListingId);
        // The KIND decides what this listing is. Only a character card gets the
        // legacy `character` item type; any other (or an unresolvable) kind must
        // not be mislabelled as a character in the edit form.
        setItemType(listing.kind === 'character_card' ? 'character' : null);
        setStructuredFlow(false);
        setTitle(listing.title);
        setSummary(listing.description);
        setTags(listing.tags.join(', '));
        setPrice(listing.priceCoins > 0 ? String(listing.priceCoins) : '');
        setIsFree(listing.priceCoins === 0);
        // `snapshot` is CREATOR-ONLY on the wire and ABSENT, not null, for a
        // non-creator. Edit mode only opens on the caller's own listing, but the
        // type is nullable by contract — so fall back to the preview fields
        // rather than dereferencing something that may not be there.
        setPhotoData(listing.snapshot?.image_data ?? listing.previewImageData ?? null);
        setPhotoMime(listing.snapshot?.image_mime ?? listing.previewMimeType ?? null);
        // Absent stays absent — the form then shows no family rather than
        // claiming the listing is a character card.
        setListingKind(listing.kind ?? null);
        setVisibility((listing.visibility as VisibilityValue | undefined) ?? 'marketplace');
      } catch {
        // ignore — stays on fresh publish defaults
      }
    })();
  }, [isEdit, editListingId]);

  const editableTextType =
    itemType === 'backstory' || itemType === 'description' ||
    itemType === 'personality' || itemType === 'prompt' || itemType === 'dialogue';

  const handlePublish = async () => {
    // A structured-kind flow has no legacy item type — the KIND drives it.
    const structured = structuredFlow && !!listingKind && hasStructuredPayload(listingKind);
    if (!itemType && !structured) return;

    // ── Honest validation (no fake success — block before calling out) ──
    const priceCoins = isFree ? 0 : Number(price) || 0;
    if (!isFree && (!Number.isFinite(priceCoins) || priceCoins < 0)) {
      showToast(t('publishFailed'));
      return;
    }
    if (isEdit && !title.trim()) {
      showToast(t('publishFailed'));
      return;
    }
    // Structured kinds must pass the per-kind cap validation before publishing.
    if (structured) {
      const verdict = validatePayload(listingKind, structuredPayload);
      if (!verdict.valid) {
        showToast(t('publishFailed'));
        return;
      }
    }

    setPublishing(true);
    try {
      // ── EDIT MODE ─────────────────────────────────────────────────────
      // Owner-only update via the stub (keeps status; never fake success).
      // The listing's kind is NOT editable through this form — updateListing
      // only touches title/description/price/tags/previewText.
      if (isEdit && editListingId) {
        await updateListing(editListingId, {
          title: title.trim(),
          description: summary.trim(),
          priceCoins,
          tags: parseTags(tags),
          previewText: summary.trim().slice(0, 200) || null,
        });
        showToast(t('snapshotUpdated'));
        navigation.goBack();
        return;
      }

      // ── CREATE MODE ───────────────────────────────────────────────────
      const description = summary.trim();

      let result: Awaited<ReturnType<typeof publishListing>>;

      if (itemType === 'character') {
        // Upload-copy (A4): freeze the local profile's card + primary image
        // into the draft; the local character is NEVER touched. sourceProfileId
        // links the listing back to the profile (chat-lock linkage).
        const snapshot = await buildSnapshot(sourceProfileId!, photoData, photoMime);
        result = await publishListing({
          title: title.trim() || snapshot.name,
          description,
          priceCoins,
          tags: parseTags(tags),
          cardSnapshot: snapshot,
          kind: 'character_card',
          visibility,
          sourceProfileId,
          previewText: description.slice(0, 200) || null,
          previewImageData: photoData,
          previewImageMime: photoMime,
        });
      } else if (editableTextType) {
        // Legacy free-text character field. The wire superseded `'text'` with
        // `text_pack`, so the single field is delivered as a ONE-ENTRY pack —
        // the same content the user picked, in the shape the server accepts.
        const text =
          textMode === 'scratch'
            ? scratchText.trim()
            : (await getProfileField(sourceProfileId, itemType)).trim();
        if (!text) {
          showToast(t('publishFailed'));
          return;
        }
        const fieldTitle = defaultTextTitle(itemType);
        result = await publishListing({
          title: title.trim() || fieldTitle,
          description,
          priceCoins,
          tags: parseTags(tags),
          kind: 'text_pack',
          payload: {
            name: fieldTitle,
            entries: [{ keys: [fieldTitle], content: text, enabled: true }],
          },
          visibility,
          sourceProfileId,
          previewText: text.slice(0, 200) || null,
        });
      } else if (structured && listingKind && structuredPayload) {
        // One of the four NEW structured kinds selected from a kind card.
        const kindLabel = t(listingKindLabelKey(listingKind));
        result = await publishListing({
          title: title.trim() || kindLabel,
          description,
          priceCoins,
          tags: parseTags(tags),
          kind: listingKind,
          payload: structuredPayload,
          visibility,
          sourceProfileId,
          previewText: description.slice(0, 200) || null,
        });
      } else {
        // Theme — the legacy lightweight payload. The theme body is the listing's
        // own label/description; the server validates it with ValidateThemeJSON
        // once a real theme picker lands (a later additive change).
        const label = t(itemTypeLabelKey(itemType ?? 'theme'));
        result = await publishListing({
          title: title.trim() || label,
          description,
          priceCoins,
          tags: parseTags(tags),
          kind: 'theme',
          payload: { name: label, description },
          visibility,
          sourceProfileId,
          previewText: description.slice(0, 200) || null,
        });
      }

      // ── HONEST PUBLISH OUTCOME (D-MKT-05) ─────────────────────────────
      // Pre-moderation means a publish can land `active` (passed the automated
      // check and is live NOW) or `pending` (awaiting review). Toasting "live"
      // for a pending listing would be a fake success, so branch on the real
      // returned status.
      if (result.status === 'active') {
        showToast(t('publishOutcomeLive'));
      } else {
        showToast(t('publishOutcomeInReview'));
      }
      navigation.goBack();
    } catch (error) {
      // Honest failure: a network/validation error is never a fake success.
      // A 402 on the publish path (daily budget) surfaces the quota copy.
      const quota = error as { isQuotaError?: boolean } | null;
      if (quota?.isQuotaError) {
        showToast(t('publishQuotaExceeded'));
      } else {
        showToast(t('publishFailed'));
      }
    } finally {
      setPublishing(false);
    }
  };

  if (!theme) return null;
  const accent = theme.colors.accent.primary;
  const baseHex = theme.colors.background.base;
  const inputBg = hexToRgba(baseHex, 0.55);

  /**
   * The type step renders the SIX wire kinds (E7: every kind renders its card —
   * a kind with no local creation surface still appears and routes to its
   * documented empty state, never a hidden or silently disabled card).
   *
   * The three legacy kinds keep their existing entry points: `character_card`
   * and `theme` start the classic four-step flow, while the legacy free-text
   * item types remain reachable from the character card's own sub-flow.
   */
  const renderTypeStep = () => (
    <KeyboardAwareScrollView style={styles.flex} contentContainerStyle={styles.stepContent}>
      <Text style={[styles.stepTitle, { color: theme.colors.text.primary }]}>
        {t('sellStepType')}
      </Text>
      <View style={styles.typeGrid}>
        {MARKETPLACE_LISTING_KINDS.map(kind => {
          const structured = hasStructuredPayload(kind);
          return (
            <Pressable
              key={kind}
              onPress={() => (structured ? startStructuredFlow(kind) : startFlow(legacyKindToItemType(kind)))}
              style={[
                styles.typeCard,
                { backgroundColor: hexToRgba(baseHex, 0.5), borderColor: hexToRgba(accent, 0.2) },
              ]}
            >
              <Icon name={listingKindIcon(kind)} size={26} color={accent} />
              <Text
                style={[styles.typeLabel, { color: theme.colors.text.primary }]}
                numberOfLines={2}
                ellipsizeMode="tail"
              >
                {t(listingKindLabelKey(kind))}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </KeyboardAwareScrollView>
  );

  const renderSourceStep = () => {
    // Structured kinds: the per-kind SourcePickerStep owns the whole step
    // (empty/loading/error/populated + multi-select count).
    if (structuredFlow && listingKind && hasStructuredPayload(listingKind)) {
      // Structured kinds draw their content FROM a local character, so the
      // profile chooser comes first, then the per-kind picker over that
      // character's content.
      return (
        <View style={styles.flex}>
          {characters.length > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.profileStrip}
            >
              {characters.map(c => (
                <Pressable
                  key={c.id}
                  onPress={() => {
                    setSourceProfileId(c.id);
                    // A different character invalidates the picked content.
                    setSourceSelection([]);
                    setStructuredPayload(null);
                  }}
                  style={[
                    styles.profileChip,
                    {
                      borderColor: hexToRgba(accent, sourceProfileId === c.id ? 0.8 : 0.2),
                    },
                  ]}
                >
                  <Icon name="account-heart" size={14} color={accent} />
                  <Text
                    style={[styles.profileChipText, { color: theme.colors.text.primary }]}
                    numberOfLines={1}
                  >
                    {c.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          <SourcePickerStep
            kind={listingKind}
            profileId={sourceProfileId}
            selectedIds={sourceSelection.map(c => c.id)}
            onSelectionChange={handleSelectionChange}
          />
        </View>
      );
    }
    if (itemType === 'character' || editableTextType) {
      if (characters.length === 0 && editableTextType) {
        return (
          <KeyboardAwareScrollView style={styles.flex} contentContainerStyle={styles.stepContent}>
            <Text style={[styles.stepTitle, { color: theme.colors.text.primary }]}>
              {t('sellStepSource')}
            </Text>
            <Pressable
              onPress={() => setTextMode(textMode === 'scratch' ? 'fromCharacter' : 'scratch')}
              style={[styles.modeRow, { borderColor: hexToRgba(accent, 0.3) }]}
            >
              <Icon name={textMode === 'scratch' ? 'pencil-outline' : 'account-heart'} size={18} color={accent} />
              <Text style={[styles.modeText, { color: theme.colors.text.primary }]}>
                {textMode === 'scratch' ? t('writeFromScratch') : t('fromCharacter')}
              </Text>
            </Pressable>
            {textMode === 'scratch' ? (
              <TextInput
                multiline
                style={[styles.scratchInput, { backgroundColor: inputBg, borderColor: hexToRgba(accent, 0.25), color: theme.colors.text.primary }]}
                placeholder={t('summaryPlaceholder')}
                placeholderTextColor={theme.colors.text.disabled}
                value={scratchText}
                onChangeText={setScratchText}
              />
            ) : (
              <Text style={[styles.hint, { color: theme.colors.text.muted }]}>
                {t('noCharactersHint')}
              </Text>
            )}
          </KeyboardAwareScrollView>
        );
      }
      return (
        <KeyboardAwareScrollView style={styles.flex} contentContainerStyle={styles.stepContent}>
          <Text style={[styles.stepTitle, { color: theme.colors.text.primary }]}>
            {t('sellStepSource')}
          </Text>
          {characters.map(c => (
            <Pressable
              key={c.id}
              onPress={() => setSourceProfileId(c.id)}
              style={[styles.charRow, { borderColor: hexToRgba(accent, sourceProfileId === c.id ? 0.8 : 0.2) }]}
            >
              <Icon name="account-heart" size={18} color={accent} />
              <Text style={[styles.charName, { color: theme.colors.text.primary }]}>{c.name}</Text>
              {sourceProfileId === c.id ? (
                <Icon name="check-circle" size={18} color="#2ea043" />
              ) : null}
            </Pressable>
          ))}
          {editableTextType && (
            <>
              <Pressable
                onPress={() => setTextMode('scratch')}
                style={[styles.modeRow, { borderColor: hexToRgba(accent, 0.3) }]}
              >
                <Icon name="pencil-outline" size={18} color={accent} />
                <Text style={[styles.modeText, { color: theme.colors.text.primary }]}>
                  {t('writeFromScratch')}
                </Text>
              </Pressable>
              {textMode === 'scratch' && (
                <TextInput
                  multiline
                  style={[styles.scratchInput, { backgroundColor: inputBg, borderColor: hexToRgba(accent, 0.25), color: theme.colors.text.primary }]}
                  placeholder={t('summaryPlaceholder')}
                  placeholderTextColor={theme.colors.text.disabled}
                  value={scratchText}
                  onChangeText={setScratchText}
                />
              )}
            </>
          )}
        </KeyboardAwareScrollView>
      );
    }
    // theme & other — placeholder
    return (
      <KeyboardAwareScrollView style={styles.flex} contentContainerStyle={styles.stepContent}>
        <Text style={[styles.stepTitle, { color: theme.colors.text.primary }]}>
          {t('sellStepSource')}
        </Text>
        <Text style={[styles.hint, { color: theme.colors.text.muted }]}>
          {t('noCharactersHint')}
        </Text>
      </KeyboardAwareScrollView>
    );
  };

  const renderDetailsStep = () => (
    <KeyboardAwareScrollView style={styles.flex} contentContainerStyle={styles.stepContent}>
      <Text style={[styles.stepTitle, { color: theme.colors.text.primary }]}>
        {t('sellStepDetails')}
      </Text>
      <TextInput
        style={[styles.input, { backgroundColor: inputBg, borderColor: hexToRgba(accent, 0.25), color: theme.colors.text.primary }]}
        placeholder={t('titlePlaceholder')}
        placeholderTextColor={theme.colors.text.disabled}
        value={title}
        onChangeText={setTitle}
      />
      <TextInput
        style={[styles.input, { backgroundColor: inputBg, borderColor: hexToRgba(accent, 0.25), color: theme.colors.text.primary }]}
        placeholder={t('summaryPlaceholder')}
        placeholderTextColor={theme.colors.text.disabled}
        value={summary}
        onChangeText={setSummary}
        multiline
      />
      <TextInput
        style={[styles.input, { backgroundColor: inputBg, borderColor: hexToRgba(accent, 0.25), color: theme.colors.text.primary }]}
        placeholder={t('tagsPlaceholder')}
        placeholderTextColor={theme.colors.text.disabled}
        value={tags}
        onChangeText={setTags}
      />

      {/* ── Photo (editable right here — create AND edit) ─────────────── */}
      <Text style={[styles.sectionLabel, { color: theme.colors.text.primary }]}>
        {photoData ? t('changePhoto') : t('addPhoto')}
      </Text>
      <Pressable onPress={handlePickPhoto}>
        <View style={[styles.previewMedia, { borderColor: hexToRgba(accent, 0.3) }]}>
          {photoData && photoMime ? (
            <Image
              source={{ uri: `data:${photoMime};base64,${photoData}` }}
              style={styles.previewImage}
              resizeMode="cover"
            />
          ) : (
            <View style={[styles.previewIcon, { backgroundColor: hexToRgba(accent, 0.14) }]}>
              <Icon name={itemTypeIcon(itemType ?? 'character')} size={28} color={accent} />
            </View>
          )}
          {/* Type tag overlay */}
          <View style={[styles.typeTag, { backgroundColor: hexToRgba('#0b0b10', 0.78) }]}>
            <Icon name={itemTypeIcon(itemType ?? 'character')} size={11} color={accent} />
            <Text style={[styles.typeTagText, { color: accent }]}>
              {t(itemTypeLabelKey(itemType ?? 'backstory'))}
            </Text>
          </View>
          <View style={[styles.photoOverlayBadge, { backgroundColor: hexToRgba(accent, 0.85) }]}>
            <Icon name={photoData ? 'image-edit-outline' : 'image-plus'} size={16} color="#fff" />
          </View>
        </View>
      </Pressable>
    </KeyboardAwareScrollView>
  );

  const renderPreviewStep = () => (
    <KeyboardAwareScrollView style={styles.flex} contentContainerStyle={styles.stepContent}>
      <Text style={[styles.stepTitle, { color: theme.colors.text.primary }]}>
        {t('sellStepPreview')}
      </Text>

      <View style={[styles.previewCard, { backgroundColor: hexToRgba(baseHex, 0.5), borderColor: hexToRgba(accent, 0.25) }]}>
        {/* Photo (with type tag overlay) OR icon placeholder */}
        <View style={[styles.previewMedia, { borderColor: hexToRgba(accent, 0.3) }]}>
          {photoData && photoMime ? (
            <Image
              source={{ uri: `data:${photoMime};base64,${photoData}` }}
              style={styles.previewImage}
              resizeMode="cover"
            />
          ) : (
            <View style={[styles.previewIcon, { backgroundColor: hexToRgba(accent, 0.14) }]}>
              <Icon name={itemTypeIcon(itemType ?? 'character')} size={28} color={accent} />
            </View>
          )}
          {/* Type tag pinned over the photo */}
          <View style={[styles.typeTag, { backgroundColor: hexToRgba('#0b0b10', 0.78) }]}>
            <Icon name={itemTypeIcon(itemType ?? 'character')} size={11} color={accent} />
            <Text style={[styles.typeTagText, { color: accent }]}>
              {t(itemTypeLabelKey(itemType ?? 'backstory'))}
            </Text>
          </View>
        </View>

        {/* Add / change photo */}
        <Pressable
          onPress={handlePickPhoto}
          style={[styles.photoBtn, { borderColor: hexToRgba(accent, 0.4) }]}
        >
          <Icon name={photoData ? 'image-edit-outline' : 'image-plus'} size={16} color={accent} />
          <Text style={[styles.photoBtnText, { color: accent }]}>
            {photoData ? (isEdit ? t('changePhotoEdit') : t('changePhoto')) : t('addPhoto')}
          </Text>
        </Pressable>
        <Text style={[styles.previewTitle, { color: theme.colors.text.primary }]}>
          {title.trim() || (itemType === 'character' ? characters.find(c => c.id === sourceProfileId)?.name : t('itemType' + cap(itemType ?? 'backstory')))}
        </Text>
        {summary.trim() ? (
          <Text style={[styles.previewSummary, { color: theme.colors.text.muted }]} numberOfLines={2}>
            {summary}
          </Text>
        ) : null}
        {isFree || price === '0' ? (
          <Text style={[styles.freeText, { color: '#2ea043' }]}>{t('listFree')}</Text>
        ) : (
          <Text style={[styles.priceText, { color: accent }]}>
            {t('bits')}: {price || '0'}
          </Text>
        )}
      </View>

      {/* Price + Free toggle */}
      <View style={[styles.priceCard, { backgroundColor: inputBg, borderColor: hexToRgba(accent, 0.25) }]}>
        <Text style={[styles.priceLabel, { color: theme.colors.text.primary }]}>{t('priceLabel')}</Text>
        <View style={styles.priceRow}>
          <TextInput
            style={[styles.priceInput, { color: theme.colors.text.primary }]}
            keyboardType="numeric"
            value={price}
            onChangeText={setPrice}
            editable={!isFree}
            placeholder="0"
            placeholderTextColor={theme.colors.text.disabled}
          />
          <Pressable
            onPress={() => setIsFree(v => !v)}
            style={[styles.freeToggle, isFree && { backgroundColor: 'rgba(46,160,67,0.2)', borderColor: '#2ea043' }]}
          >
            <Icon name={isFree ? 'check' : 'gift-outline'} size={16} color={isFree ? '#2ea043' : theme.colors.text.muted} />
            <Text style={[styles.freeToggleText, { color: isFree ? '#2ea043' : theme.colors.text.muted }]}>
              {t('freeToggle')}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Visibility & Sharing — availability intent for the future backend.
          The listing published here IS marketplace content, so the section
          starts on Marketplace with the current price; the private/public
          options persist as draft-state classification (the stub ignores
          them beyond marketplace semantics — see VisibilitySettingsSection). */}
      <VisibilitySettingsSection
        value={visibility}
        onChange={setVisibility}
        priceCoins={isFree ? 0 : Number(price) || 0}
        onPriceChange={n => {
          setPrice(String(n));
          if (n > 0) setIsFree(false);
        }}
      />
    </KeyboardAwareScrollView>
  );

  /**
   * True when the current flow takes the extra structured payload step.
   *
   * Keyed on the ROUTE (`structuredFlow`), not on the wire kind — a legacy text
   * field is a `text_pack` on the wire yet keeps its four-step flow.
   */
  const takesPayloadStep = structuredFlow && !!listingKind && hasStructuredPayload(listingKind);

  /** The payload step's verdict (recomputed on each render; UX-only). */
  const payloadVerdict = takesPayloadStep
    ? validatePayload(listingKind, structuredPayload)
    : ({ valid: true } as PayloadValidation);

  const canContinue =
    step === 'type'
      ? takesPayloadStep
        ? !!listingKind
        : !!itemType
      : step === 'source'
        ? takesPayloadStep
          ? sourceSelection.length > 0
          : itemType === 'character'
            ? !!sourceProfileId
            : editableTextType
              ? textMode === 'scratch'
                ? scratchText.trim().length > 0
                : !!sourceProfileId
              : true // theme & other — lightweight payload, nothing to pick
          : step === 'details'
            ? (title.trim().length > 0 || !!sourceProfileId || textMode === 'scratch')
            : step === 'payload'
              ? payloadVerdict.valid
              : true;

  // ── EDIT MODE: a single scrollable form (details + photo + price + Save) ──
  const renderEditForm = () => (
    <KeyboardAwareScrollView style={styles.flex} contentContainerStyle={[styles.stepContent, { paddingBottom: safeBottom + 140 }]}>
      <Text style={[styles.stepTitle, { color: theme.colors.text.primary }]}>
        {t('sellStepDetails')}
      </Text>

      <TextInput
        style={[styles.input, { backgroundColor: inputBg, borderColor: hexToRgba(accent, 0.25), color: theme.colors.text.primary }]}
        placeholder={t('titlePlaceholder')}
        placeholderTextColor={theme.colors.text.disabled}
        value={title}
        onChangeText={setTitle}
      />
      <TextInput
        style={[styles.input, { backgroundColor: inputBg, borderColor: hexToRgba(accent, 0.25), color: theme.colors.text.primary }]}
        placeholder={t('summaryPlaceholder')}
        placeholderTextColor={theme.colors.text.disabled}
        value={summary}
        onChangeText={setSummary}
        multiline
      />
      <TextInput
        style={[styles.input, { backgroundColor: inputBg, borderColor: hexToRgba(accent, 0.25), color: theme.colors.text.primary }]}
        placeholder={t('tagsPlaceholder')}
        placeholderTextColor={theme.colors.text.disabled}
        value={tags}
        onChangeText={setTags}
      />

      {/* Photo (tap to change) */}
      <Text style={[styles.sectionLabel, { color: theme.colors.text.primary }]}>
        {photoData ? t('changePhoto') : t('addPhoto')}
      </Text>
      <Pressable onPress={handlePickPhoto}>
        <View style={[styles.previewMedia, { borderColor: hexToRgba(accent, 0.3) }]}>
          {photoData && photoMime ? (
            <Image
              source={{ uri: `data:${photoMime};base64,${photoData}` }}
              style={styles.previewImage}
              resizeMode="cover"
            />
          ) : (
            <View style={[styles.previewIcon, { backgroundColor: hexToRgba(accent, 0.14) }]}>
              <Icon name={itemTypeIcon(itemType ?? 'character')} size={28} color={accent} />
            </View>
          )}
          <View style={[styles.typeTag, { backgroundColor: hexToRgba('#0b0b10', 0.78) }]}>
            <Icon name={itemTypeIcon(itemType ?? 'character')} size={11} color={accent} />
            <Text style={[styles.typeTagText, { color: accent }]}>
              {t(itemTypeLabelKey(itemType ?? 'backstory'))}
            </Text>
          </View>
          <View style={[styles.photoOverlayBadge, { backgroundColor: hexToRgba(accent, 0.85) }]}>
            <Icon name={photoData ? 'image-edit-outline' : 'image-plus'} size={16} color="#fff" />
          </View>
        </View>
      </Pressable>

      {/* Price + free toggle */}
      <View style={[styles.priceCard, { backgroundColor: inputBg, borderColor: hexToRgba(accent, 0.25) }]}>
        <Text style={[styles.priceLabel, { color: theme.colors.text.primary }]}>{t('priceLabel')}</Text>
        <View style={styles.priceRow}>
          <TextInput
            style={[styles.priceInput, { color: theme.colors.text.primary }]}
            keyboardType="numeric"
            value={price}
            onChangeText={setPrice}
            editable={!isFree}
            placeholder="0"
            placeholderTextColor={theme.colors.text.disabled}
          />
          <Pressable
            onPress={() => setIsFree(v => !v)}
            style={[styles.freeToggle, isFree && { backgroundColor: 'rgba(46,160,67,0.2)', borderColor: '#2ea043' }]}
          >
            <Icon name={isFree ? 'check' : 'gift-outline'} size={16} color={isFree ? '#2ea043' : theme.colors.text.muted} />
            <Text style={[styles.freeToggleText, { color: isFree ? '#2ea043' : theme.colors.text.muted }]}>
              {t('freeToggle')}
            </Text>
          </Pressable>
        </View>
      </View>
    </KeyboardAwareScrollView>
  );

  return (
    <ThemedView variant="base" style={styles.container}>
      <ScreenHeader
        title={isEdit ? t('editListingTitle') : t('sellTitle')}
        subtitle={isEdit ? t('editListingSubtitle') : t('sellSubtitle')}
        onBack={() => {
          // In edit mode, Back always leaves the screen back to My Listings.
          if (isEdit) {
            navigation.goBack();
            return;
          }
          if (step !== 'type') {
            setStep(prevStep(step, takesPayloadStep));
          } else {
            navigation.goBack();
          }
        }}
      />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={80}
      >
        {isEdit ? (
          renderEditForm()
        ) : (
          <>
            {step === 'type' && renderTypeStep()}
            {step === 'source' && renderSourceStep()}
            {step === 'details' && renderDetailsStep()}
            {step === 'payload' && takesPayloadStep && listingKind ? (
              <PayloadSummaryStep
                kind={listingKind}
                payload={structuredPayload}
                validation={payloadVerdict}
              />
            ) : null}
            {step === 'preview' && renderPreviewStep()}
          </>
        )}

        <View style={[styles.actions, { paddingBottom: safeBottom + 12 }]}>
          {isEdit ? (
            <ThemedButton
              label={publishing ? '...' : t('saveChanges')}
              variant="primary"
              icon="content-save-outline"
              style={styles.flex}
              disabled={publishing}
              onPress={handlePublish}
            />
          ) : (
            <>
              {step !== 'type' && (
                <ThemedButton
                  label="← Back"
                  variant="ghost"
                  onPress={() => {
                    setStep(prevStep(step, takesPayloadStep));
                  }}
                  style={styles.backBtn}
                />
              )}
              {step !== 'preview' ? (
                <ThemedButton
                  label={step === 'type' ? t('itemTypeCharacter') : t('nextStep')}
                  variant="secondary"
                  style={styles.flex}
                  disabled={!canContinue}
                  onPress={() => {
                    setStep(nextStep(step, takesPayloadStep));
                  }}
                />
              ) : (
                <ThemedButton
                  label={publishing ? '...' : t('publish')}
                  variant="primary"
                  icon="storefront-outline"
                  style={styles.flex}
                  disabled={publishing}
                  onPress={handlePublish}
                />
              )}
            </>
          )}
        </View>
      </KeyboardAvoidingView>
      {publishing && (
        <View style={styles.loadingOverlay}>
          <ActivityIndicator size="large" color={accent} />
        </View>
      )}
    </ThemedView>
  );
};

// ── Helpers ─────────────────────────────────────────────────────────────

function parseTags(raw: string): string[] {
  return raw
    .split(',')
    .map(x => x.trim())
    .filter(Boolean);
}

/**
 * The next wizard step, skipping `payload` entirely when the current flow does
 * not take it (the three legacy kinds keep their original four-step sequence).
 */
function nextStep(step: Step, takesPayloadStep: boolean): Step {
  switch (step) {
    case 'type':
      return 'source';
    case 'source':
      return 'details';
    case 'details':
      return takesPayloadStep ? 'payload' : 'preview';
    case 'payload':
      return 'preview';
    default:
      return step;
  }
}

/** The previous wizard step, with the same payload-step skip. */
function prevStep(step: Step, takesPayloadStep: boolean): Step {
  switch (step) {
    case 'source':
      return 'type';
    case 'details':
      return 'source';
    case 'payload':
      return 'details';
    case 'preview':
      return takesPayloadStep ? 'payload' : 'details';
    default:
      return step;
  }
}

/**
 * Map a wire kind back onto the LEGACY item type whose four-step flow it uses.
 * Only `character_card` and `theme` reach this; the structured kinds are routed
 * by `startStructuredFlow` instead.
 */
function legacyKindToItemType(kind: MarketplaceListingKind): MarketplaceItemType {
  return kind === 'theme' ? 'theme' : 'character';
}

/**
 * Narrow a picked image's MIME onto the three the wire accepts.
 * Anything else degrades to JPEG (the picker's own default).
 */
function normalizePackMime(
  mime: string | undefined,
): 'image/png' | 'image/jpeg' | 'image/webp' {
  if (mime === 'image/png' || mime === 'image/webp') return mime;
  return 'image/jpeg';
}

/**
 * Build the frozen character-card snapshot for a publish draft (upload-copy
 * semantics, A4). Reads the local profile + primary image; the local character
 * card is NEVER touched by the publish itself. A manually-picked photo
 * overrides the primary image so it is always used as the listing thumbnail.
 */
async function buildSnapshot(
  profileId: string,
  photoData: string | null,
  photoMime: string | null,
): Promise<CharacterSnapshot> {
  const profile = await getCharacterProfile(profileId);
  if (!profile) {
    throw new Error('character_profile_not_found');
  }

  let imageData: string | null = null;
  let imageMime: string | null = null;
  try {
    const primary = await getPrimaryImage(profileId);
    if (primary) {
      imageData = primary.image_data;
      imageMime = primary.mime_type;
    }
  } catch {
    // image is optional
  }

  return {
    name: profile.name,
    description: profile.description,
    personality: profile.personality,
    base_prompt: profile.base_prompt,
    scenario: profile.scenario,
    mes_example: profile.mes_example ?? '',
    voice_characteristics: profile.voice_characteristics,
    typing_speed_wpm: profile.typing_speed_wpm,
    audio_response_chance_percent: profile.audio_response_chance_percent,
    image_data: photoData ?? imageData,
    image_mime: photoMime ?? imageMime,
  };
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Extract a single text field from a character profile for a text listing
 * (restored old wizard path). `backstory` was a profile-description publish;
 * description/personality/prompt/dialogue map to the profile columns.
 */
async function getProfileField(
  profileId: string | null,
  itemType: MarketplaceItemType,
): Promise<string> {
  if (!profileId) return '';
  const profile = await getCharacterProfile(profileId);
  if (!profile) return '';
  switch (itemType) {
    case 'description':
      return profile.description ?? '';
    case 'personality':
      return profile.personality ?? '';
    case 'prompt':
      return profile.base_prompt ?? '';
    case 'dialogue':
      return profile.mes_example ?? '';
    default:
      return '';
  }
}

/** Default title for a text listing when the user leaves the title empty. */
function defaultTextTitle(type: MarketplaceItemType): string {
  switch (type) {
    case 'backstory':
      return 'Backstory';
    case 'description':
      return 'Description';
    case 'personality':
      return 'Personality';
    case 'prompt':
      return 'Prompt';
    case 'dialogue':
      return 'Example Dialogues';
    default:
      return 'Content';
  }
}

/**
 * Blank frozen card for text/theme listings. The stub stores a `cardSnapshot`
 * on every listing record, but a text/theme asset is delivered from its
 * `text` payload (see assetFromListing) — the card is never consumed.
 */
function emptySnapshot(): CharacterSnapshot {
  return {
    name: '',
    description: null,
    personality: null,
    base_prompt: null,
    scenario: null,
    mes_example: null,
    voice_characteristics: null,
    typing_speed_wpm: null,
    audio_response_chance_percent: null,
    image_data: null,
    image_mime: null,
  };
}

export default MarketplacePublishScreen;

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  stepContent: { padding: 20 },
  stepTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 16,
  },
  typeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  typeCard: {
    width: '48%',
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 20,
    alignItems: 'center',
    marginBottom: 10,
  },
  typeLabel: {
    marginTop: 8,
    fontSize: 13,
    fontWeight: '600',
  },
  charRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
  },
  charName: { flex: 1, fontSize: 15, fontWeight: '600' },
  modeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 4,
  },
  modeText: { fontSize: 14, fontWeight: '600' },
  scratchInput: {
    marginTop: 12,
    minHeight: 120,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    textAlignVertical: 'top',
  },
  hint: { fontSize: 14, marginTop: 8 },
  input: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 10,
    fontSize: 14,
  },
  previewCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    alignItems: 'center',
    marginBottom: 16,
  },
  previewIcon: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  previewMedia: {
    width: '100%',
    aspectRatio: 3 / 4,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: 12,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  sectionLabel: {
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 8,
    marginTop: 12,
  },
  photoOverlayBadge: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
  },
  typeTag: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  typeTagText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.3 },
  photoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 9,
    paddingHorizontal: 14,
    marginBottom: 12,
  },
  photoBtnText: { fontSize: 13, fontWeight: '600' },
  previewTitle: { fontSize: 17, fontWeight: '700', textAlign: 'center' },
  previewSummary: { fontSize: 13, textAlign: 'center', marginTop: 6 },
  priceText: { fontSize: 15, fontWeight: '700', marginTop: 8 },
  freeText: { fontSize: 15, fontWeight: '700', marginTop: 8 },
  priceCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  priceLabel: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  priceInput: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    borderWidth: 1,
    borderColor: 'transparent',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  freeToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(128,128,128,0.3)',
  },
  freeToggleText: { fontSize: 13, fontWeight: '600' },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  backBtn: { paddingHorizontal: 8 },
  profileStrip: {
    paddingHorizontal: 20,
    paddingTop: 12,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  profileChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  profileChipText: { fontSize: 13, fontWeight: '600', maxWidth: 140 },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.3)',
  },
});