/**
 * ContentAssetScreen — read a delivered library asset, render its per-kind body,
 * copy it, apply/import it, or hide it from the library.
 *
 * ── Data path ────────────────────────────────────────────────────────────
 *
 * Two steps, because the seam returns a PRESIGNED URL and not bytes
 * (plan 09.1-09 deviation 7; KIND-SCHEMAS A8 / D-MKT-04):
 *
 *   1. getContentAsset(entryId) → ContentAsset whose `text` is the URL
 *   2. fetch(url) → JSON body → decode per kind (utils/marketAssetPayload)
 *
 * The URL is short-lived. An expired link surfaces as an honest error with a
 * retry that re-mints it, never as an empty asset pretending to be empty.
 *
 * ── What is NOT here ─────────────────────────────────────────────────────
 *
 * The legacy `applyToCharacter` handler wrote `entry.text` into a character's
 * DESCRIPTION field. That write is GONE (CONTEXT deferred list: "Legacy
 * free-form 'text' apply-to-character mapping — superseded by structured pack
 * kinds with real apply flows"). Applying is now per-kind and lives in
 * ApplyImportSheet.
 *
 * ── Soft-hide ────────────────────────────────────────────────────────────
 *
 * `removeLibraryEntry` sets `hidden_at` (KIND-SCHEMAS A5). Ownership and asset
 * access SURVIVE. The copy therefore says "hide", never "refund" or "revoke".
 */
import React, { useCallback, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, ActivityIndicator } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import Clipboard from '@react-native-clipboard/clipboard';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/AppToastContext';
import { useAppAlert } from '../contexts/AppAlertContext';
import { ThemedView } from '../components/themed/ThemedView';
import { ScreenHeader } from '../components/themed/ScreenHeader';
import { ThemedButton } from '../components/themed/ThemedButton';
import { ThemedEmptyState } from '../components/themed/ThemedEmptyState';
import { hexToRgba } from '../utils/colorUtils';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  getContentAsset,
  getLibrary,
  removeLibraryEntry,
  type ContentAsset,
} from '../services/marketplace/MarketplaceService';
import {
  fetchAndDecodeAsset,
  type DecodedAsset,
} from '../utils/marketAssetPayload';
import {
  CharacterCardBody,
  ImagePackBody,
  InferencePresetBody,
  TextPackBody,
  ThemeBody,
  UndecodableBody,
  VoiceDesignBody,
} from '../components/market/AssetDetailBodies';
import { ApplyImportSheet } from '../components/market/ApplyImportSheet';
import { listingKindLabelKey } from '../utils/marketTypes';
import type { RootStackParamList } from '../navigation/AppNavigator';

type RouteParams = RouteProp<RootStackParamList, 'ContentAsset'>;

/** Which kinds can be applied/imported into the user's own content. */
const APPLICABLE_KINDS = new Set([
  'character_card',
  'theme',
  'text_pack',
  'image_pack',
  'voice_design',
  'inference_preset',
]);

export const ContentAssetScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<RouteParams>();
  const {
    entryId,
    kind: routeKind,
    title: routeTitle,
    removedFromMarket: routeRemoved,
  } = route.params;
  const { t } = useTranslation('market');
  const { theme } = useAppTheme();
  const { showToast } = useToast();
  const { showAlert } = useAppAlert();
  const { bottom: safeBottom } = useSafeAreaInsets();

  const [entry, setEntry] = useState<ContentAsset | null>(null);
  const [decoded, setDecoded] = useState<DecodedAsset | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  /** No kind could be established from the route, the asset, or the library. */
  const [kindUnresolved, setKindUnresolved] = useState(false);
  const [applyOpen, setApplyOpen] = useState(false);
  /**
   * A8 — whether the listing this copy came from was removed from the Market.
   *
   * Seeded from the ROUTE (the library row already knew) and NEVER fabricated:
   * a caller that cannot resolve it leaves it false, and the asset then renders
   * with no note rather than a false removal claim (UI-SPEC A8 error row).
   */
  // Read-only by design: the flag is established ONCE from the route. Nothing
  // in this screen may flip it afterwards, because a removal is a server fact
  // and not a local UI state.
  const [removedFromMarket] = useState<boolean>(Boolean(routeRemoved));

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    setKindUnresolved(false);
    try {
      const asset = await getContentAsset(entryId);
      if (!asset.text) {
        // No presigned URL on the response: the body genuinely is not available
        // to this caller, which is not an error state — the screen still renders
        // the asset metadata and the kind's empty body.
        setEntry(asset);
        setDecoded(null);
        return;
      }

      // ── Resolve the kind, in order of authority ────────────────────────
      //
      //  1. the ROUTE (the library put it there — see MyLibraryScreen)
      //  2. the ASSET response (only the stub ever populates this)
      //  3. the LIBRARY record, looked up by entryId
      //
      // The presigned asset endpoint returns only {url, expiresAt}, so a
      // deep link or a pre-existing entry lands here without a kind. A guessed
      // default is EXACTLY the bug this replaces: it silently decoded text
      // packs / themes / voices / presets as character cards (creating a junk
      // profile on apply). When nothing resolves, say so — never guess.
      let kind = routeKind ?? asset.kind;

      let libraryTitle = '';
      if (!kind || !(routeTitle ?? asset.title)) {
        try {
          const library = await getLibrary();
          const record = library.find(e => e.asset.id === entryId);
          if (!kind) kind = record?.asset.kind;
          libraryTitle = record?.title ?? '';
        } catch {
          // A failed library read only removes a fallback — it is not fatal.
        }
      }

      if (!kind) {
        // Honest dead end: we cannot name this item's family, so we must not
        // render a body for it. The entry metadata is still shown.
        setEntry({
          ...asset,
          title: routeTitle ?? asset.title ?? libraryTitle,
        });
        setDecoded(null);
        setKindUnresolved(true);
        return;
      }

      setEntry({
        ...asset,
        kind,
        title: routeTitle || asset.title || libraryTitle,
      });

      const result = await fetchAndDecodeAsset(kind, asset.text);
      setDecoded(result);
    } catch {
      // A failed read never leaves a previously decoded body on screen.
      setEntry(null);
      setDecoded(null);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [entryId, routeKind, routeTitle]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleCopy = () => {
    const text = decoded?.rawText ?? entry?.text ?? '';
    if (!text) return;
    Clipboard.setString(text);
    showToast(t('copiedToast'));
  };

  const handleRemove = () => {
    if (!entry) return;
    showAlert(
      t('deleteEntry'),
      t('deleteEntryConfirm'),
      [
        { text: t('buyCancel'), style: 'cancel' },
        {
          text: t('deleteEntry'),
          style: 'destructive',
          onPress: async () => {
            try {
              // The route param is the CONTENT ASSET id, which for a delivered
              // asset IS the ownership row id (the library uses entryId as the
              // asset id); resolve the entry defensively anyway.
              const library = await getLibrary();
              const libEntry = library.find(e => e.asset.id === entryId);
              if (!libEntry) {
                showToast(t('publishFailed'));
                return;
              }
              await removeLibraryEntry(libEntry.id);
              // SOFT HIDE — say exactly that. Access is retained.
              showToast(t('libraryRemovedToast'));
              navigation.goBack();
            } catch {
              showToast(t('publishFailed'));
            }
          },
        },
      ],
      { icon: 'eye-off-outline' },
    );
  };

  if (!theme) return null;
  const accent = theme.colors.accent.primary;
  const baseHex = theme.colors.background.base;

  if (loading) {
    return (
      <ThemedView variant="base" style={styles.flex}>
        <ScreenHeader title={t('myLibrary')} onBack={() => navigation.goBack()} />
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={accent} />
        </View>
      </ThemedView>
    );
  }

  if (loadError || !entry) {
    return (
      <ThemedView variant="base" style={styles.flex}>
        <ScreenHeader title={t('myLibrary')} onBack={() => navigation.goBack()} />
        <ThemedEmptyState
          icon="cloud-off-outline"
          title={t('assetLoadFailed')}
          subtitle={t('assetLoadFailedHint')}
          action={
            <ThemedButton
              label={t('retryAction')}
              variant="secondary"
              icon="reload"
              onPress={() => void load()}
            />
          }
        />
      </ThemedView>
    );
  }

  if (kindUnresolved || !entry.kind) {
    // HONEST DEAD END. The wire carries no kind, the route carried none, and
    // the library lookup could not name one. Rendering a body here would mean
    // guessing — and a guess is what produced junk characters on apply.
    return (
      <ThemedView variant="base" style={styles.flex}>
        <ScreenHeader title={entry.title || t('myLibrary')} onBack={() => navigation.goBack()} />
        <ThemedEmptyState
          icon="help-circle-outline"
          title={t('assetKindUnknownTitle')}
          subtitle={t('assetKindUnknownHint')}
          action={
            <ThemedButton
              label={t('retryAction')}
              variant="secondary"
              icon="reload"
              onPress={() => void load()}
            />
          }
        />
      </ThemedView>
    );
  }

  // Past the guard above, `entry.kind` is a real kind. Bind it once so the
  // render body below never has to re-narrow.
  const kind = entry.kind;
  const kindLabel = t(listingKindLabelKey(kind));
  const canApply = APPLICABLE_KINDS.has(kind);

  return (
    <ThemedView variant="base" style={styles.flex}>
      <ScreenHeader title={entry.title || kindLabel} onBack={() => navigation.goBack()} />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.content, { paddingBottom: safeBottom + 120 }]}
      >
        {/* Kind chip — tells the user what family they are looking at. */}
        <View style={[styles.kindChip, { borderColor: hexToRgba(accent, 0.3) }]}>
          <Icon name="package-variant-closed" size={12} color={accent} />
          <Text style={[styles.kindChipText, { color: accent }]}>{kindLabel}</Text>
        </View>

        {/*
          A8 — buyer-facing removal note (UI-SPEC Surface 6).

          INFO treatment, cause-agnostic, and it says the OPPOSITE of revoked:
          the copy is kept. It must never promise or imply a refund and never
          suggest access is or will be taken back — grandfathering here is
          architectural (D-MKT-04 / D-ECO-10), not a favor being extended.
        */}
        {removedFromMarket ? (
          <View
            style={[
              styles.removedNote,
              {
                borderColor: hexToRgba(
                  (theme.colors.status as { info?: string } | undefined)?.info ??
                    theme.colors.text.secondary,
                  0.4,
                ),
              },
            ]}
            testID="asset-removed-note"
          >
            <Icon
              name="information-outline"
              size={15}
              color={
                (theme.colors.status as { info?: string } | undefined)?.info ??
                theme.colors.text.secondary
              }
            />
            <Text
              style={[
                styles.removedNoteText,
                {
                  color:
                    (theme.colors.status as { info?: string } | undefined)?.info ??
                    theme.colors.text.secondary,
                },
              ]}
            >
              {t('removedFromMarketNote')}
            </Text>
          </View>
        ) : null}

        <AssetBody
          kind={kind}
          decoded={decoded}
          t={t}
          kindLabel={kindLabel}
        />
      </ScrollView>

      <View style={[styles.actions, { paddingBottom: safeBottom + 12 }]}>
        <ThemedButton
          label={t('copy')}
          variant="secondary"
          icon="content-copy"
          onPress={handleCopy}
          style={styles.actionBtn}
        />
        {canApply ? (
          <ThemedButton
            label={applyButtonLabel(kind, t)}
            variant="secondary"
            icon={applyButtonIcon(kind)}
            onPress={() => setApplyOpen(true)}
            style={styles.actionBtn}
          />
        ) : null}
        <ThemedButton
          label={t('deleteEntry')}
          variant="ghost"
          icon="trash-can-outline"
          onPress={handleRemove}
          style={styles.actionBtn}
        />
      </View>

      <ApplyImportSheet
        visible={applyOpen}
        kind={kind}
        title={entry.title}
        decoded={decoded}
        onClose={() => setApplyOpen(false)}
        onApplied={() => {
          setApplyOpen(false);
          showToast(t('appliedToast'));
        }}
      />
    </ThemedView>
  );
};

/** The per-kind detail body dispatch. Every branch renders something explicit. */
const AssetBody: React.FC<{
  kind: ContentAsset['kind'];
  decoded: DecodedAsset | null;
  t: (key: string, opts?: Record<string, unknown>) => string;
  kindLabel: string;
}> = ({ kind, decoded, t, kindLabel }) => {
  if (!decoded || !decoded.payload) {
    return <UndecodableBody t={t} kindLabel={kindLabel} />;
  }
  const payload = decoded.payload;
  switch (payload.kind) {
    case 'character_card':
      return <CharacterCardBody t={t} payload={payload} />;
    case 'text_pack':
      return <TextPackBody t={t} payload={payload} />;
    case 'image_pack':
      return <ImagePackBody t={t} payload={payload} />;
    case 'voice_design':
      return <VoiceDesignBody t={t} payload={payload} />;
    case 'inference_preset':
      return <InferencePresetBody t={t} payload={payload} />;
    case 'theme':
      return <ThemeBody t={t} payload={payload} />;
    default:
      return <UndecodableBody t={t} kindLabel={kindLabel} />;
  }
};

/** Per-kind apply action label (the sheet title states the target). */
function applyButtonLabel(
  kind: ContentAsset['kind'],
  t: (key: string) => string,
): string {
  switch (kind) {
    case 'text_pack':
      return t('applyTextPackTitle');
    case 'image_pack':
      return t('applyImagePackTitle');
    case 'voice_design':
      return t('applyVoiceTitle');
    case 'inference_preset':
      return t('applyPresetTitle');
    case 'character_card':
      return t('applyCardTitle');
    case 'theme':
      return t('applyTheme');
    default:
      return t('applySheetTitle');
  }
}

function applyButtonIcon(kind: ContentAsset['kind']): string {
  switch (kind) {
    case 'image_pack':
      return 'image-plus';
    case 'voice_design':
      return 'waveform';
    case 'inference_preset':
      return 'tune-variant';
    case 'theme':
      return 'palette-outline';
    case 'character_card':
      return 'account-plus-outline';
    default:
      return 'book-plus-outline';
  }
}

export default ContentAssetScreen;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    padding: 20,
  },
  kindChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    marginBottom: 16,
  },
  kindChipText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.3 },
  removedNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  removedNoteText: { flex: 1, fontSize: 12, lineHeight: 17 },
  actions: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 12,
    backgroundColor: 'rgba(10,10,14,0.85)',
  },
  actionBtn: { flex: 1 },
});
