/**
 * ApplyImportSheet — the per-kind apply/import flow (D-MKT-20, UI-SPEC §C).
 *
 * ══ WHAT THIS REPLACES ═══════════════════════════════════════════════════
 *
 * `ContentAssetScreen` used to expose a single `applyToCharacter` action that
 * wrote `entry.text` into a character's DESCRIPTION field. That write is gone
 * (CONTEXT deferred list: "Legacy free-form 'text' apply-to-character mapping —
 * superseded by structured pack kinds with real apply flows"). NOTHING in this
 * file can write a character description: a `text_pack` writes STRUCTURED
 * entries into `character_book` (the lorebook) or appends them to `base_prompt`.
 *
 * ══ PER-KIND TARGET REALITY ══════════════════════════════════════════════
 *
 *   text_pack        → target character + entry scope + target field
 *                      (lorebook → `character_book`; prompt → `base_prompt`)
 *                      GENUINELY WIRED (engine character-profiles route).
 *   image_pack       → target character + image scope
 *                      GENUINELY WIRED (`createCharacterImage` → engine upload).
 *   voice_design     → engine voice list (`POST /api/voices {name, config}`)
 *                      GENUINELY WIRED.
 *   inference_preset → engine preset store (`POST /api/presets {name, content}`)
 *                      GENUINELY WIRED.
 *   character_card   → create the character locally (+ its image)
 *                      GENUINELY WIRED.
 *   theme            → `importTheme` from the theme context
 *                      GENUINELY WIRED.
 *
 * ══ INTERACTION CONTRACT ═════════════════════════════════════════════════
 *
 *   • The scope line ALWAYS states applied/total/unit.
 *   • The sheet IS the confirmation — but an ADDITIONAL confirm fires when the
 *     target already has content that would be REPLACED (an existing lorebook
 *     entry set, a voice of the same name, a preset of the same name). Vanishing
 *     content must never be surprising (T-09.1-10-01).
 *   • Writes are ALL-OR-NOTHING per apply. Everything is validated first; a
 *     failure on any item rolls back what was written and the sheet reports
 *     "Some items couldn't be applied. Nothing was changed." A partial apply is
 *     never reported as success.
 *   • Apply is disabled while targets resolve, and when there are zero targets
 *     the sheet renders a documented empty state with Apply disabled.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  Modal,
  ScrollView,
  Pressable,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useAppAlert } from '../../contexts/AppAlertContext';
import { ThemedButton } from '../themed/ThemedButton';
import { ThemedText } from '../themed/ThemedText';
import { ThemedGradient } from '../themed/ThemedGradient';
import { hexToRgba } from '../../utils/colorUtils';
import { engineApiClient } from '../../services/engine/EngineApiClient';
import {
  createCharacterImage,
  createCharacterProfile,
  deleteCharacterImage,
  deleteCharacterProfile,
  getCharacterProfile,
  getUserCharacterProfiles,
  updateCharacterProfile,
} from '../../database/repositories';
import { parseLorebook } from '../character-card/lorebook';
import { buildPresetYamlFromCapability } from '../../utils/presetYaml';
import { generateId } from '../../utils/uuid';
import {
  textPackEntryTitle,
  type DecodedAsset,
} from '../../utils/marketAssetPayload';
import type { CharacterBook, CharacterBookEntry } from '../../utils/charactercard/types';
import type { MarketplaceListingKind } from '../../utils/marketTypes';
import type { CharacterProfile } from '../../database/models';

type TranslateFn = (key: string, opts?: Record<string, unknown>) => string;

interface ApplyImportSheetProps {
  visible: boolean;
  kind: MarketplaceListingKind;
  /** The asset's display title (fallback naming only). */
  title: string;
  /** The decoded payload (null when the body could not be read). */
  decoded: DecodedAsset | null;
  onClose: () => void;
  /** Fired only after a fully successful apply/import. */
  onApplied: () => void;
}

/** A character a pack can be applied to. */
interface CharacterTarget {
  id: string;
  name: string;
}

/** A named engine row (voice or preset). */
interface NamedTarget {
  name: string;
}

/** The text-pack destination field. */
type TextPackDestination = 'lorebook' | 'prompt';

/**
 * Sentinel rejected by `confirmThenWrite` when the user chooses Cancel. It is
 * NOT a failure: a cancelled apply leaves the target untouched and reports
 * nothing, which is exactly what the user asked for.
 */
const APPLY_CANCELLED = 'apply_cancelled';

export const ApplyImportSheet: React.FC<ApplyImportSheetProps> = ({
  visible,
  kind,
  title,
  decoded,
  onClose,
  onApplied,
}) => {
  const { t } = useTranslation('market');
  // ONE theme-context read: the same hook supplies both the palette and the
  // theme-import writer used by the `theme` apply branch.
  const { theme, importTheme } = useAppTheme();
  const { showAlert } = useAppAlert();

  // ── Shared state ───────────────────────────────────────────────────────
  const [busy, setBusy] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);

  // Character-target kinds (text_pack, image_pack).
  const [characters, setCharacters] = useState<CharacterTarget[]>([]);
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [targetsFailed, setTargetsFailed] = useState(false);
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null);

  // text_pack scope.
  const [selectedEntryIndexes, setSelectedEntryIndexes] = useState<number[]>([]);
  const [destination, setDestination] = useState<TextPackDestination>('lorebook');

  // image_pack scope.
  const [selectedImageIndexes, setSelectedImageIndexes] = useState<number[]>([]);

  // Engine-row kinds (voice_design, inference_preset).
  const [existingNames, setExistingNames] = useState<Set<string>>(new Set());
  const [engineRowsLoading, setEngineRowsLoading] = useState(false);

  // The payload's entries/images, defensively typed.
  const textEntries = useMemo(
    () => (decoded?.payload?.kind === 'text_pack' ? decoded.payload.entries : []),
    [decoded],
  );
  const imageItems = useMemo(
    () => (decoded?.payload?.kind === 'image_pack' ? decoded.payload.images : []),
    [decoded],
  );

  const needsCharacterTarget = kind === 'text_pack' || kind === 'image_pack';

  // ── Reset on open ──────────────────────────────────────────────────────
  useEffect(() => {
    if (!visible) return;
    setBusy(false);
    setFatal(null);
    setSelectedCharacterId(null);
    setDestination('lorebook');
    setSelectedEntryIndexes(textEntries.map((_, i) => i));
    setSelectedImageIndexes(imageItems.map((_, i) => i));
  }, [visible, textEntries, imageItems]);

  // ── Target resolution ──────────────────────────────────────────────────
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;

    if (needsCharacterTarget) {
      setTargetsLoading(true);
      setTargetsFailed(false);
      getUserCharacterProfiles(false)
        .then(profiles => {
          if (cancelled) return;
          setCharacters(profiles.map(p => ({ id: p.id, name: p.name })));
        })
        .catch(() => {
          if (cancelled) return;
          setCharacters([]);
          setTargetsFailed(true);
        })
        .finally(() => {
          if (!cancelled) setTargetsLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [visible, needsCharacterTarget]);

  // Engine rows exist only to tell the user a write REPLACES something.
  useEffect(() => {
    if (!visible) return;
    if (kind !== 'voice_design' && kind !== 'inference_preset') return;
    let cancelled = false;
    setEngineRowsLoading(true);
    const load =
      kind === 'voice_design'
        ? engineApiClient
            .listVoiceConfigs()
            .then(res => new Set(res.voices.map(v => v.name)))
        : engineApiClient
            .listPresets()
            .then(res => new Set((res.presets ?? []).map(p => p.name)));
    load
      .then(names => {
        if (!cancelled) setExistingNames(names);
      })
      .catch(() => {
        // A failed read here is not fatal: it only means we cannot warn about a
        // replacement before the write. The engine still refuses or overwrites
        // deterministically, and the write itself reports honestly.
        if (!cancelled) setExistingNames(new Set());
      })
      .finally(() => {
        if (!cancelled) setEngineRowsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, kind]);

  // ── Scope computation ──────────────────────────────────────────────────
  const payloadName = useMemo(() => {
    if (!decoded?.payload) return '';
    const p = decoded.payload;
    if (p.kind === 'voice_design' || p.kind === 'inference_preset') return p.name;
    if (p.kind === 'text_pack') return p.name ?? '';
    return '';
  }, [decoded]);

  const willOverwrite = useMemo(() => {
    if (kind === 'voice_design' || kind === 'inference_preset') {
      return payloadName.trim() !== '' && existingNames.has(payloadName.trim());
    }
    return false;
  }, [kind, payloadName, existingNames]);

  /** The [applied, total, unitKey] triple the scope line renders. */
  const scope = useMemo<{ applied: number; total: number; unitKey: string }>(() => {
    if (kind === 'text_pack') {
      return {
        applied: selectedEntryIndexes.length,
        total: textEntries.length,
        unitKey: 'unitEntries',
      };
    }
    if (kind === 'image_pack') {
      return {
        applied: selectedImageIndexes.length,
        total: imageItems.length,
        unitKey: 'unitImages',
      };
    }
    if (kind === 'voice_design') {
      return { applied: 1, total: 1, unitKey: 'unitVoices' };
    }
    if (kind === 'inference_preset') {
      return { applied: 1, total: 1, unitKey: 'unitPresets' };
    }
    return { applied: 1, total: 1, unitKey: 'unitItems' };
  }, [kind, selectedEntryIndexes, textEntries, selectedImageIndexes, imageItems]);

  const zeroTargets =
    needsCharacterTarget && !targetsLoading && !targetsFailed && characters.length === 0;
  const nothingSelected =
    (kind === 'text_pack' && selectedEntryIndexes.length === 0) ||
    (kind === 'image_pack' && selectedImageIndexes.length === 0);
  const missingPayload = !decoded?.payload;
  const applyDisabled =
    busy || targetsLoading || engineRowsLoading || zeroTargets || nothingSelected || missingPayload;

  // ── The write ──────────────────────────────────────────────────────────
  const runApply = useCallback(async () => {
    if (applyDisabled) return;
    setBusy(true);
    setFatal(null);
    try {
      await applyPerKind();
      onApplied();
    } catch (error) {
      // A user CANCEL is not a failure and must not be reported as one.
      if (error instanceof Error && error.message === APPLY_CANCELLED) return;
      // NOTHING was left behind — the per-kind writer rolled back.
      setFatal(t('applyPartialFailure'));
    } finally {
      setBusy(false);
    }
  }, [applyDisabled, t]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * The per-kind writer. Each branch validates EVERYTHING first and then writes,
   * rolling back anything already written if a later item fails. A thrown error
   * therefore means "unchanged", not "mostly applied".
   */
  const applyPerKind = async (): Promise<void> => {
    const payload = decoded?.payload;

    switch (kind) {
      // ── text_pack → character lorebook / prompt ──────────────────────
      case 'text_pack': {
        if (!payload || payload.kind !== 'text_pack' || !selectedCharacterId) {
          throw new Error('invalid_target');
        }
        const profile = await getCharacterProfile(selectedCharacterId);
        if (!profile) throw new Error('character_not_found');

        const chosen = selectedEntryIndexes
          .map(i => textEntries[i])
          .filter((e): e is NonNullable<typeof e> => Boolean(e));
        if (chosen.length === 0) throw new Error('no_entries');

        // The lorebook/prompt write ADDS to whatever is already there — nothing
        // is destroyed. The confirmation below therefore states an append, not
        // a replacement; lying about that would be worse than no confirm.
        const hasExistingContent =
          destination === 'lorebook'
            ? (parseLorebook(profile.character_book)?.entries.length ?? 0) > 0
            : (profile.base_prompt ?? '').trim().length > 0;

        const doWrite = async () => {
          if (destination === 'lorebook') {
            const existing = parseLorebook(profile.character_book);
            const book: CharacterBook = {
              ...(existing ?? { extensions: {}, entries: [] }),
              entries: [...(existing?.entries ?? []), ...chosen.map(toBookEntry)],
              extensions: existing?.extensions ?? {},
            };
            await updateCharacterProfile({
              ...profile,
              character_book: JSON.stringify(book),
            });
          } else {
            // The PROMPT target appends each entry as a labelled block to
            // `base_prompt`. It never touches `description`.
            const appended = chosen
              .map((entry, i) => {
                const label = textPackEntryTitle(entry, i);
                return `## ${label}\n${entry.content.trim()}`;
              })
              .join('\n\n');
            const current = (profile.base_prompt ?? '').trim();
            await updateCharacterProfile({
              ...profile,
              base_prompt: current ? `${current}\n\n${appended}` : appended,
            });
          }
        };

        if (hasExistingContent) {
          const targetLabel =
            destination === 'lorebook'
              ? t('overwriteTargetLorebook')
              : t('overwriteTargetPrompt');
          await confirmThenWrite(targetLabel, doWrite, {
            bodyKey: 'appendConfirmBody',
            actionKey: 'appendConfirmAction',
          });
        } else {
          await doWrite();
        }
        return;
      }

      // ── image_pack → character image set ─────────────────────────────
      case 'image_pack': {
        if (!payload || payload.kind !== 'image_pack' || !selectedCharacterId) {
          throw new Error('invalid_target');
        }
        const profile = await getCharacterProfile(selectedCharacterId);
        if (!profile) throw new Error('character_not_found');

        const chosen = selectedImageIndexes
          .map(i => imageItems[i])
          .filter((img): img is NonNullable<typeof img> => Boolean(img));
        if (chosen.length === 0) throw new Error('no_images');

        // Images are ADDED, never replaced, so no overwrite confirm is required
        // (nothing existing is destroyed).
        const uploaded: string[] = [];
        try {
          for (let i = 0; i < chosen.length; i += 1) {
            const image = chosen[i];
            const id = await createCharacterImage({
              character_profile_id: profile.id,
              image_data: image.image_data,
              mime_type: image.mime_type,
              description: image.description ?? '',
              is_primary: image.is_primary ?? false,
              display_order: image.display_order ?? i,
              vl_model_interpretation: '',
              vl_model: '',
              updated_at: new Date(),
            });
            uploaded.push(id);
          }
        } catch (error) {
          // All-or-nothing: delete every image this apply already uploaded so a
          // partial set is never left attached to the character.
          //
          // `deleteCharacterImage` is a STATIC import on purpose. It used to be
          // a dynamic `await import(...)` here, which fails at runtime wherever
          // the bundler/runtime has no dynamic-import callback (Jest's CJS VM is
          // one; so is any environment that builds the sheet as CommonJS). The
          // surrounding `try/catch` then swallowed the TypeError, so the rollback
          // silently did nothing while the sheet still printed "Nothing was
          // changed" — the exact half-applied state this block exists to prevent.
          for (const imageId of uploaded) {
            try {
              await deleteCharacterImage(imageId, profile.id);
            } catch {
              // Best-effort rollback; the reported outcome stays honest either
              // way because we still throw.
            }
          }
          throw error;
        }
        return;
      }

      // ── voice_design → engine voice list (POST /api/voices) ──────────
      case 'voice_design': {
        if (!payload || payload.kind !== 'voice_design') throw new Error('invalid_payload');
        const name = payload.name.trim();
        if (!name) throw new Error('missing_name');
        const config = toVoiceConfig(payload.config);

        const doWrite = async () => {
          if (existingNames.has(name)) {
            // Same name → PUT replaces the stored voice config.
            await engineApiClient.updateVoiceConfig(name, config);
          } else {
            await engineApiClient.createVoiceConfig(name, config);
          }
        };

        if (existingNames.has(name)) {
          await confirmThenWrite(t('overwriteTargetVoice'), doWrite);
        } else {
          await doWrite();
        }
        return;
      }

      // ── inference_preset → engine preset store (POST /api/presets) ───
      case 'inference_preset': {
        if (!payload || payload.kind !== 'inference_preset') throw new Error('invalid_payload');
        const name = payload.name.trim();
        if (!name) throw new Error('missing_name');
        const yaml = buildPresetYamlFromCapability(
          payload.params as Record<string, unknown>,
          payload.description,
        );
        if (!yaml.trim()) throw new Error('empty_preset');

        // `savePreset` is create-or-overwrite on the engine (it writes
        // `<DataDir>/presets/<name>.yaml`), so one POST is the whole write.
        const doWrite = async () => {
          await engineApiClient.savePreset(name, yaml);
        };

        if (existingNames.has(name)) {
          await confirmThenWrite(t('overwriteTargetPreset'), doWrite);
        } else {
          await doWrite();
        }
        return;
      }

      // ── character_card → create the character locally ────────────────
      case 'character_card': {
        if (!payload || payload.kind !== 'character_card') throw new Error('invalid_payload');
        const snap = payload.snapshot;
        // The engine mints the profile id; `id` here is only a placeholder for
        // the required field on the local type.
        const created = await createCharacterProfile({
          id: generateId(),
          name: snap.name,
          description: snap.description ?? '',
          personality: snap.personality ?? '',
          base_prompt: snap.base_prompt ?? '',
          scenario: snap.scenario ?? '',
          mes_example: snap.mes_example ?? '',
          voice_characteristics: snap.voice_characteristics ?? '',
          typing_speed_wpm: snap.typing_speed_wpm ?? 0,
          audio_response_chance_percent: snap.audio_response_chance_percent ?? 0,
          vision_config_id: null,
          lifecycle_config: '{}',
        } as Omit<CharacterProfile, 'created_at' | 'updated_at' | 'deleted_at'>);
        if (snap.image_data && snap.image_mime) {
          try {
            await createCharacterImage({
              character_profile_id: created.id,
              image_data: snap.image_data,
              mime_type: snap.image_mime,
              description: snap.name,
              is_primary: true,
              display_order: 0,
              vl_model_interpretation: '',
              vl_model: '',
              updated_at: new Date(),
            });
          } catch (error) {
            // All-or-nothing: this import's ONLY product is the profile, and it
            // was already created. Leaving it behind would be a nameless,
            // image-less duplicate that the user never asked for while the sheet
            // reports "Nothing was changed" — so delete it before rethrowing.
            try {
              await deleteCharacterProfile(created.id);
            } catch {
              // Best-effort rollback; we still throw, so the outcome stays
              // honest either way.
            }
            throw error;
          }
        }
        return;
      }

      // ── theme → importTheme ──────────────────────────────────────────
      case 'theme': {
        if (!decoded) throw new Error('invalid_payload');
        await importTheme(decoded.rawText);
        return;
      }

      default:
        throw new Error('unsupported_kind');
    }
  };

  /**
   * Ask before a REPLACING write, then run it. Resolves only when the write ran;
   * rejects when the user cancelled so the caller never reports a false success.
   */
  /**
   * Ask before a write that lands on a non-empty target, then run it.
   *
   * `copy` selects BETWEEN vs ON TOP OF wording: a replacing write says what it
   * overwrites; an appending write says what it adds to. Claiming a replacement
   * for an append would be a lie the user cannot verify before consenting.
   *
   * Resolves only when the write ran. A CANCEL rejects with {@link APPLY_CANCELLED}
   * so the caller can distinguish "user said no" from "the write failed".
   */
  const confirmThenWrite = (
    targetLabel: string,
    write: () => Promise<void>,
    copy?: { bodyKey: string; actionKey: string },
  ) =>
    new Promise<void>((resolve, reject) => {
      showAlert(
        copy
          ? t('appendConfirmTitle', { target: targetLabel })
          : t('overwriteConfirmTitle', { target: targetLabel }),
        t(copy?.bodyKey ?? 'overwriteConfirmBody'),
        [
          {
            text: t('buyCancel'),
            style: 'cancel',
            onPress: () => reject(new Error(APPLY_CANCELLED)),
          },
          {
            text: copy ? t(copy.actionKey) : t('overwriteConfirmAction'),
            style: 'destructive',
            onPress: () => {
              void write().then(resolve).catch(reject);
            },
          },
        ],
        { icon: 'alert-outline', blockBackdropDismiss: true },
      );
    });

  if (!theme) return null;
  const accent = theme.colors.accent.primary;
  const surface = theme.colors.background.surface;

  const sheetTitle = sheetTitleFor(kind, t);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: surface, borderColor: hexToRgba(accent, 0.3) }]}>
          {/* Top accent stripe — the obsidian-glass language. */}
          <ThemedGradient gradient="primary" style={styles.accentStripe} />

          <View style={styles.sheetHeader}>
            <ThemedText variant="primary" weight="bold" size={16} numberOfLines={2}>
              {sheetTitle}
            </ThemedText>
            <Pressable onPress={onClose} disabled={busy} style={styles.closeBtn}>
              <Icon name="close" size={20} color={theme.colors.text.muted} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
            {/* Scope line — ALWAYS present (applied / total / unit). */}
            <View style={[styles.scopeLine, { borderColor: hexToRgba(accent, 0.25) }]}>
              <Icon name="check-circle-outline" size={14} color={accent} />
              <Text style={[styles.scopeText, { color: accent }]} numberOfLines={2}>
                {t('applyScopeLine', {
                  applied: scope.applied,
                  total: scope.total,
                  unit: t(scope.unitKey),
                })}
              </Text>
            </View>

            {fatal ? (
              <View style={[styles.errorBox, { borderColor: theme.colors.status.error }]}>
                <Icon name="alert-circle-outline" size={16} color={theme.colors.status.error} />
                <Text style={[styles.errorText, { color: theme.colors.status.error }]}>
                  {fatal}
                </Text>
              </View>
            ) : null}

            {/* ── Character target picker (text_pack / image_pack) ────── */}
            {needsCharacterTarget ? (
              <>
                <ThemedText variant="muted" weight="bold" size={11} style={styles.sectionLabel}>
                  {String(t('applyTargetLabel')).toUpperCase()}
                </ThemedText>
                {targetsLoading ? (
                  <View style={styles.inlineCenter}>
                    <ActivityIndicator color={accent} />
                    <Text style={[styles.hint, { color: theme.colors.text.muted }]}>
                      {t('applyTargetsLoading')}
                    </Text>
                  </View>
                ) : targetsFailed ? (
                  <Text style={[styles.hint, { color: theme.colors.status.error }]}>
                    {t('applyTargetsFailed')}
                  </Text>
                ) : characters.length === 0 ? (
                  <View
                    style={[
                      styles.emptyTargets,
                      { borderColor: hexToRgba(accent, 0.2) },
                    ]}
                  >
                    <Icon name="account-off-outline" size={18} color={accent} />
                    <Text style={[styles.hint, { color: theme.colors.text.muted }]}>
                      {t('applyNoTargetsTitle')}. {t('applyNoTargetsHint')}
                    </Text>
                  </View>
                ) : (
                  <View style={styles.targetList}>
                    {characters.map(character => {
                      const active = character.id === selectedCharacterId;
                      return (
                        <Pressable
                          key={character.id}
                          onPress={() => setSelectedCharacterId(character.id)}
                          style={[
                            styles.targetRow,
                            {
                              borderColor: hexToRgba(accent, active ? 0.6 : 0.2),
                              backgroundColor: active ? hexToRgba(accent, 0.14) : 'transparent',
                            },
                          ]}
                        >
                          <Icon
                            name={active ? 'radiobox-marked' : 'radiobox-blank'}
                            size={16}
                            color={active ? accent : theme.colors.text.muted}
                          />
                          <Text
                            style={[
                              styles.targetName,
                              { color: active ? accent : theme.colors.text.primary },
                            ]}
                            numberOfLines={1}
                          >
                            {character.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </>
            ) : null}

            {/* ── text_pack: destination field + entry scope ─────────── */}
            {kind === 'text_pack' && !missingPayload ? (
              <>
                <ThemedText variant="muted" weight="bold" size={11} style={styles.sectionLabel}>
                  {String(t('applyTargetFieldLabel')).toUpperCase()}
                </ThemedText>
                <View style={styles.destinationRow}>
                  {(['lorebook', 'prompt'] as TextPackDestination[]).map(dest => {
                    const active = destination === dest;
                    return (
                      <Pressable
                        key={dest}
                        onPress={() => setDestination(dest)}
                        style={[
                          styles.destinationBtn,
                          {
                            borderColor: hexToRgba(accent, active ? 0.7 : 0.25),
                            backgroundColor: active ? hexToRgba(accent, 0.16) : 'transparent',
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.destinationText,
                            { color: active ? accent : theme.colors.text.primary },
                          ]}
                        >
                          {dest === 'lorebook'
                            ? t('applyTargetFieldLorebook')
                            : t('applyTargetFieldPrompt')}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <ThemedText variant="muted" weight="bold" size={11} style={styles.sectionLabel}>
                  {String(t('assetSectionEntries')).toUpperCase()}
                </ThemedText>
                {textEntries.length === 0 ? (
                  <Text style={[styles.hint, { color: theme.colors.text.muted }]}>
                    {t('textPackEmpty')}
                  </Text>
                ) : (
                  textEntries.map((entry, index) => {
                    const checked = selectedEntryIndexes.includes(index);
                    return (
                      <Pressable
                        key={`entry-${index}`}
                        onPress={() => setSelectedEntryIndexes(toggle(index))}
                        style={[
                          styles.checkRow,
                          {
                            borderColor: hexToRgba(accent, checked ? 0.6 : 0.18),
                            backgroundColor: checked ? hexToRgba(accent, 0.1) : 'transparent',
                          },
                        ]}
                      >
                        <Icon
                          name={checked ? 'checkbox-marked' : 'checkbox-blank-outline'}
                          size={16}
                          color={checked ? accent : theme.colors.text.muted}
                        />
                        <Text
                          style={[styles.checkLabel, { color: theme.colors.text.primary }]}
                          numberOfLines={1}
                        >
                          {textPackEntryTitle(entry, index)}
                        </Text>
                      </Pressable>
                    );
                  })
                )}
              </>
            ) : null}

            {/* ── image_pack: image scope ────────────────────────────── */}
            {kind === 'image_pack' && !missingPayload ? (
              <>
                <ThemedText variant="muted" weight="bold" size={11} style={styles.sectionLabel}>
                  {String(t('assetSectionImages')).toUpperCase()}
                </ThemedText>
                {imageItems.length === 0 ? (
                  <Text style={[styles.hint, { color: theme.colors.text.muted }]}>
                    {t('imagePackEmpty')}
                  </Text>
                ) : (
                  imageItems.map((image, index) => {
                    const checked = selectedImageIndexes.includes(index);
                    return (
                      <Pressable
                        key={`image-${index}`}
                        onPress={() => setSelectedImageIndexes(toggle(index))}
                        style={[
                          styles.checkRow,
                          {
                            borderColor: hexToRgba(accent, checked ? 0.6 : 0.18),
                            backgroundColor: checked ? hexToRgba(accent, 0.1) : 'transparent',
                          },
                        ]}
                      >
                        <Icon
                          name={checked ? 'checkbox-marked' : 'checkbox-blank-outline'}
                          size={16}
                          color={checked ? accent : theme.colors.text.muted}
                        />
                        <Text
                          style={[styles.checkLabel, { color: theme.colors.text.primary }]}
                          numberOfLines={1}
                        >
                          {image.description?.trim()
                            ? image.description
                            : `${t('imageFallbackLabel')} ${index + 1}`}
                        </Text>
                      </Pressable>
                    );
                  })
                )}
              </>
            ) : null}

            {/* ── engine-row kinds: name + existing badge ────────────── */}
            {(kind === 'voice_design' || kind === 'inference_preset') && !missingPayload ? (
              <>
                <ThemedText variant="muted" weight="bold" size={11} style={styles.sectionLabel}>
                  {String(t('applyTargetLabel')).toUpperCase()}
                </ThemedText>
                <View style={[styles.checkRow, { borderColor: hexToRgba(accent, 0.25) }]}>
                  <Icon name="cube-outline" size={16} color={accent} />
                  <Text
                    style={[styles.checkLabel, { color: theme.colors.text.primary }]}
                    numberOfLines={1}
                  >
                    {payloadName || title}
                  </Text>
                  {willOverwrite ? (
                    <View style={[styles.existingBadge, { borderColor: accent }]}>
                      <Text style={[styles.existingText, { color: accent }]}>
                        {kind === 'voice_design'
                          ? t('voiceExistingBadge')
                          : t('presetExistingBadge')}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {engineRowsLoading ? (
                  <Text style={[styles.hint, { color: theme.colors.text.muted }]}>
                    {t('applyTargetsLoading')}
                  </Text>
                ) : null}
              </>
            ) : null}

            {/* ── IO kinds with no target choice ─────────────────────── */}
            {(kind === 'character_card' || kind === 'theme') && !missingPayload ? (
              <Text style={[styles.hint, { color: theme.colors.text.muted }]}>
                {kind === 'character_card' ? t('characterImportToast') : t('themeAppliedToast')}
              </Text>
            ) : null}

            {missingPayload ? (
              <Text style={[styles.hint, { color: theme.colors.status.error }]}>
                {t('applyFailed')}
              </Text>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <ThemedButton
              label={t('buyCancel')}
              variant="ghost"
              onPress={onClose}
              disabled={busy}
              style={styles.footerBtn}
            />
            <ThemedButton
              label={
                busy
                  ? '…'
                  : kind === 'image_pack' || kind === 'character_card'
                    ? t('applyImportConfirm')
                    : t('applyConfirm')
              }
              variant="primary"
              icon="check"
              disabled={applyDisabled}
              onPress={() => void runApply()}
              style={styles.footerBtn}
            />
          </View>

          {busy ? (
            <View style={styles.busyOverlay}>
              <ActivityIndicator size="large" color={accent} />
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
};

// ── Helpers ──────────────────────────────────────────────────────────────

/** Toggle membership in an index list (immutably). */
function toggle(index: number): (prev: number[]) => number[] {
  return prev =>
    prev.includes(index) ? prev.filter(i => i !== index) : [...prev, index];
}

/** Map a decoded text-pack entry onto the engine `CharacterBookEntry` shape. */
function toBookEntry(entry: {
  keys: string[];
  content: string;
  enabled: boolean;
  name?: string;
  comment?: string;
  insertion_order?: number;
  case_sensitive?: boolean;
  use_regex?: boolean;
  constant?: boolean;
  priority?: number;
  id?: number;
  selective?: boolean;
  secondary_keys?: string[];
  position?: 'before_char' | 'after_char';
}): CharacterBookEntry {
  return {
    keys: entry.keys.filter(k => k.trim().length > 0),
    content: entry.content,
    enabled: entry.enabled,
    extensions: {},
    insertion_order: entry.insertion_order ?? 10,
    name: entry.name,
    comment: entry.comment,
    case_sensitive: entry.case_sensitive,
    use_regex: entry.use_regex,
    constant: entry.constant,
    priority: entry.priority,
    id: entry.id,
    selective: entry.selective,
    secondary_keys: entry.secondary_keys,
    position: entry.position ?? 'before_char',
  };
}

/**
 * Build the engine `voices/<name>.json` config object from a `voice_design`
 * payload. The marketplace payload's `config` is the engine's
 * `HarmonySpeechVoiceConfig` verbatim (KIND-SCHEMAS), so only present keys are
 * forwarded — absent stays absent (pointer semantics), never a default.
 */
function toVoiceConfig(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (value === undefined) continue;
    out[key] = value;
  }
  return out;
}

function sheetTitleFor(kind: MarketplaceListingKind, t: TranslateFn): string {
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
      return t('applyThemeTitle');
    default:
      return t('applySheetTitle');
  }
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '88%',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  accentStripe: {
    height: 3,
    width: '100%',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 8,
  },
  closeBtn: {
    padding: 4,
    marginTop: -2,
  },
  body: { flexShrink: 1 },
  bodyContent: {
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  scopeLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 12,
  },
  scopeText: { fontSize: 13, fontWeight: '600', flexShrink: 1 },
  sectionLabel: {
    letterSpacing: 1,
    marginTop: 10,
    marginBottom: 6,
  },
  inlineCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  targetList: { gap: 6 },
  targetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    // Long target lists scroll inside the sheet body without displacing the
    // scope line or the Apply action (both live outside the ScrollView).
  },
  targetName: { fontSize: 14, fontWeight: '600', flexShrink: 1 },
  destinationRow: {
    flexDirection: 'row',
    gap: 8,
  },
  destinationBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  destinationText: { fontSize: 13, fontWeight: '600' },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 6,
  },
  checkLabel: { fontSize: 14, flexShrink: 1, flex: 1 },
  emptyTargets: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
  },
  hint: { fontSize: 13, lineHeight: 18 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  errorText: { fontSize: 13, flexShrink: 1, flex: 1 },
  footer: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 20,
  },
  footerBtn: { flex: 1 },
  existingBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  existingText: { fontSize: 10, fontWeight: '700' },
  busyOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
});

export default ApplyImportSheet;
