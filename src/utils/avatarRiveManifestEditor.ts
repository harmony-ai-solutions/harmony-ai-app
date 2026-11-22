/**
 * Rive manifest editor model (avatar feature 6-2, extending 5-2's advanced
 * tier; desktop `avatarRiveManifestEditor.js` parity).
 *
 * The authored variant document lives in the library item's `manifest_json`
 * (the engine never rewrites it):
 *
 * ```json
 * {
 *   "artboard": "Character",
 *   "stateMachine": "Main",
 *   "defaultState": "neutral",
 *   "mappings": { "joy": { "input": "expr_joy", "value": true } },
 *   "visemes":  { "aa": "mouth_aa" },
 *   "stances":  { "bow": { "input": "is_bowing", "value": true } },
 *   "triggers": { "speaking": "on_speak" }
 * }
 * ```
 *
 * This module owns the three pure translations the editor needs, so the React
 * component stays presentation-only and jest can pin the rules:
 *
 *   draftFromManifest()  any accepted document → editable rows
 *   manifestFromDraft()  editable rows → the authored JSON object
 *   validateDraft()      rows + the item's resolved assets →
 *                        `validateRiveManifest()` (the package's structured
 *                        issues, never a re-implementation)
 *
 * Values are edited as text and coerced on save: an empty value means "let the
 * adapter use its default" (boolean `true`, number `1`); a trigger row ignores
 * the value entirely (the adapter fires it).
 */

import {
  CANONICAL_VISEMES,
  normalizeViseme,
} from '@soulbitsai/avatar-stage';
import {
  validateRiveManifest,
  type RiveManifestValidation,
} from '@soulbitsai/avatar-stage/adapters/rive';

/** Value kinds a mapping row can carry. */
export const RIVE_VALUE_KINDS = Object.freeze([
  'unset',
  'boolean',
  'number',
] as const);

/** Activity triggers the adapter understands. */
export const RIVE_TRIGGER_KEYS = Object.freeze([
  'speaking',
  'listening',
  'thinking',
] as const);

export type RiveValueKind = (typeof RIVE_VALUE_KINDS)[number];
export type RiveTriggerKey = (typeof RIVE_TRIGGER_KEYS)[number];

/** One expression/stance mapping row. */
export interface RiveValueRow {
  /** expression/stance key (the manifest's object key) */
  key: string;
  /** state-machine input name */
  input: string;
  valueKind: RiveValueKind;
  /** the text the user typed */
  valueText: string;
}

/** One viseme mapping row. */
export interface RiveVisemeRow {
  viseme: string;
  input: string;
}

/** The editable draft. */
export interface RiveEditorDraft {
  artboard: string;
  stateMachine: string;
  defaultState: string;
  mappings: RiveValueRow[];
  visemes: RiveVisemeRow[];
  stances: RiveValueRow[];
  triggers: Record<RiveTriggerKey, string>;
  /** unknown authored fields, preserved on save */
  extras: Record<string, unknown>;
}

/** Keys this editor authors; everything else is preserved on save. */
const KNOWN_KEYS: readonly string[] = Object.freeze([
  'artboard',
  'artboard_name',
  'artboardName',
  'stateMachine',
  'state_machine',
  'stateMachineName',
  'state_machine_name',
  'defaultState',
  'default_state',
  'mappings',
  'inputs',
  'visemes',
  'viseme_map',
  'stances',
  'stance_mappings',
  'triggers',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : '';
}

function maybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (text === '' || (text[0] !== '{' && text[0] !== '[')) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * Find the authored variant document inside any accepted shape (authored
 * object, resolved manifest `{manifest, assets}`, or a `.sba` JSON string).
 */
export function authoredDocumentOf(source: unknown): {
  doc: Record<string, unknown>;
  extras: Record<string, unknown>;
} {
  const decoded = maybeJson(source);
  let doc: Record<string, unknown> = {};
  if (isRecord(decoded)) {
    const nested = maybeJson(decoded.manifest);
    if (isRecord(nested)) doc = nested;
    else if (isRecord(decoded.rive)) {
      const inner = maybeJson(decoded.rive);
      doc = isRecord(inner) ? inner : {};
    } else doc = decoded;
  }
  /** Only the variant document's unknown fields are preserved — never the
   * resolved wrapper's `library_item_id`/`variant`/`provenance`. */
  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(doc)) {
    if (KNOWN_KEYS.includes(key)) continue;
    extras[key] = value;
  }
  return { doc, extras };
}

function mappingRowFrom(key: string, raw: unknown): RiveValueRow {
  if (typeof raw === 'string') {
    return { key, input: raw.trim(), valueKind: 'unset', valueText: '' };
  }
  if (!isRecord(raw)) {
    return { key, input: '', valueKind: 'unset', valueText: '' };
  }
  const input =
    asString(raw.input) || asString(raw.name) || asString(raw.key);
  if (typeof raw.value === 'boolean') {
    return {
      key,
      input,
      valueKind: 'boolean',
      valueText: raw.value ? 'true' : 'false',
    };
  }
  if (typeof raw.value === 'number' && Number.isFinite(raw.value)) {
    return { key, input, valueKind: 'number', valueText: String(raw.value) };
  }
  return { key, input, valueKind: 'unset', valueText: '' };
}

function rowsFrom(raw: unknown): RiveValueRow[] {
  if (!isRecord(raw)) return [];
  const rows: RiveValueRow[] = [];
  for (const [key, value] of Object.entries(raw)) {
    rows.push(mappingRowFrom(key, value));
  }
  return rows;
}

function triggerName(
  raw: Record<string, unknown> | null | undefined,
  aliases: readonly string[],
): string {
  for (const alias of aliases) {
    const value = raw?.[alias];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
    if (isRecord(value)) {
      const input =
        asString(value.input) || asString(value.name) || asString(value.key);
      if (input !== '') return input;
    }
  }
  return '';
}

/**
 * Translate any accepted manifest document into editable rows. Never throws.
 */
export function draftFromManifest(source: unknown): RiveEditorDraft {
  const { doc, extras } = authoredDocumentOf(source);
  const mappingRaw = isRecord(doc.mappings)
    ? doc.mappings
    : isRecord(doc.inputs)
      ? doc.inputs
      : {};
  const visemeRaw = isRecord(doc.visemes)
    ? doc.visemes
    : isRecord(doc.viseme_map)
      ? doc.viseme_map
      : {};
  const stanceRaw = isRecord(doc.stances)
    ? doc.stances
    : isRecord(doc.stance_mappings)
      ? doc.stance_mappings
      : {};
  const triggerRaw = isRecord(doc.triggers) ? doc.triggers : {};

  const visemes: RiveVisemeRow[] = [];
  for (const [viseme, value] of Object.entries(visemeRaw)) {
    if (typeof value === 'string') {
      visemes.push({ viseme, input: value.trim() });
    } else if (isRecord(value)) {
      visemes.push({
        viseme,
        input:
          asString(value.input) ||
          asString(value.name) ||
          asString(value.key),
      });
    } else {
      visemes.push({ viseme, input: '' });
    }
  }

  return {
    artboard:
      asString(doc.artboard) ||
      asString(doc.artboard_name) ||
      asString(doc.artboardName),
    stateMachine:
      asString(doc.stateMachine) ||
      asString(doc.state_machine) ||
      asString(doc.stateMachineName) ||
      asString(doc.state_machine_name),
    defaultState:
      asString(doc.defaultState) || asString(doc.default_state) || 'neutral',
    mappings: rowsFrom(mappingRaw),
    visemes,
    stances: rowsFrom(stanceRaw),
    triggers: {
      speaking: triggerName(triggerRaw, [
        'speaking',
        'speakingStart',
        'speaking_start',
      ]),
      listening: triggerName(triggerRaw, [
        'listening',
        'listeningStart',
        'listening_start',
      ]),
      thinking: triggerName(triggerRaw, [
        'thinking',
        'thinkingStart',
        'thinking_start',
      ]),
    },
    extras,
  };
}

function mappingValueOf(row: RiveValueRow): boolean | number | undefined {
  if (row.valueKind === 'boolean') {
    return row.valueText.trim().toLowerCase() !== 'false';
  }
  if (row.valueKind === 'number') {
    const numeric = Number(row.valueText);
    if (Number.isFinite(numeric)) return numeric;
  }
  return undefined;
}

function rowsToObject(rows: RiveValueRow[] | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = typeof row?.key === 'string' ? row.key.trim() : '';
    const input = typeof row?.input === 'string' ? row.input.trim() : '';
    if (key === '' || input === '') continue;
    const value = mappingValueOf(row);
    out[key] = value === undefined ? { input } : { input, value };
  }
  return out;
}

/**
 * Turn the editable rows back into the authored manifest object. Rows missing a
 * key or an input are dropped (the validator would skip them anyway).
 */
export function manifestFromDraft(
  draft: RiveEditorDraft | null | undefined,
): Record<string, unknown> {
  const authored: Record<string, unknown> = {
    ...(draft?.extras && isRecord(draft.extras) ? draft.extras : {}),
  };
  const artboard = typeof draft?.artboard === 'string' ? draft.artboard.trim() : '';
  const stateMachine =
    typeof draft?.stateMachine === 'string' ? draft.stateMachine.trim() : '';
  const defaultState =
    typeof draft?.defaultState === 'string' ? draft.defaultState.trim() : '';
  if (artboard !== '') authored.artboard = artboard;
  if (stateMachine !== '') authored.stateMachine = stateMachine;
  if (defaultState !== '') authored.defaultState = defaultState;

  authored.mappings = rowsToObject(draft?.mappings);

  const visemes: Record<string, unknown> = {};
  for (const row of Array.isArray(draft?.visemes) ? draft!.visemes : []) {
    const viseme = typeof row?.viseme === 'string' ? row.viseme.trim() : '';
    const input = typeof row?.input === 'string' ? row.input.trim() : '';
    if (viseme !== '' && input !== '') visemes[viseme] = { input };
  }
  authored.visemes = visemes;
  authored.stances = rowsToObject(draft?.stances);

  const triggers: Record<string, unknown> = {};
  for (const key of RIVE_TRIGGER_KEYS) {
    const input =
      typeof draft?.triggers?.[key] === 'string'
        ? draft!.triggers[key].trim()
        : '';
    if (input !== '') triggers[key] = { input };
  }
  authored.triggers = triggers;

  // The editor authors canonical keys; aliases are never emitted.
  for (const alias of [
    'artboard_name',
    'artboardName',
    'state_machine',
    'stateMachineName',
    'state_machine_name',
    'default_state',
    'inputs',
    'viseme_map',
    'stance_mappings',
  ]) {
    delete authored[alias];
  }
  return authored;
}

/** A resolved asset row the editor/rive adapter can inspect. */
interface ResolvedAssetRecord {
  [key: string]: unknown;
}

/**
 * The `.riv` assets of a resolved manifest (what the adapter will decode).
 */
export function riveAssetsOf(
  resolved: { assets?: unknown[] } | null | undefined,
): ResolvedAssetRecord[] {
  const assets = Array.isArray(resolved?.assets) ? resolved!.assets : [];
  return (assets as unknown[]).filter((asset): asset is ResolvedAssetRecord => {
    if (!isRecord(asset)) return false;
    const kind = typeof asset.kind === 'string' ? asset.kind.toLowerCase() : '';
    if (kind === 'riv' || kind === 'rive') return true;
    const url =
      typeof asset.url === 'string'
        ? asset.url.toLowerCase().split(/[?#]/)[0]
        : '';
    return url.endsWith('.riv');
  });
}

/**
 * Artboard / state-machine names the engine's gate inventoried, for the
 * editor's suggestion lists. Best effort — the gate marks its inventory as
 * heuristic and may return nothing.
 */
export function riveInventoryOf(
  resolved: { assets?: unknown[] } | null | undefined,
): { artboards: string[]; stateMachines: string[] } {
  const artboards: string[] = [];
  const stateMachines: string[] = [];
  for (const asset of Array.isArray(resolved?.assets)
    ? (resolved!.assets as ResolvedAssetRecord[])
    : []) {
    const flags = isRecord(asset?.flags) ? asset.flags : {};
    for (const name of Array.isArray(flags.artboards) ? flags.artboards : []) {
      if (typeof name === 'string' && name !== '' && !artboards.includes(name)) {
        artboards.push(name);
      }
    }
    for (const name of Array.isArray(flags.state_machines)
      ? flags.state_machines
      : []) {
      if (
        typeof name === 'string' &&
        name !== '' &&
        !stateMachines.includes(name)
      ) {
        stateMachines.push(name);
      }
    }
  }
  return { artboards, stateMachines };
}

/**
 * Validate the edited rows through the package's `validateRiveManifest`.
 *
 * The resolved assets are supplied alongside the authored object so the
 * validator can resolve the `.riv` source (a bare authored document has none
 * and would always error `missing_source`).
 */
export function validateDraft(
  draft: RiveEditorDraft,
  assets: ResolvedAssetRecord[] | null = null,
): RiveManifestValidation {
  const authored = manifestFromDraft(draft);
  const list = Array.isArray(assets) ? assets : [];
  const source = list.length > 0 ? { manifest: authored, assets: list } : authored;
  return validateRiveManifest(source);
}

/**
 * Canonical viseme options for the viseme rows, with an "already authored"
 * escape hatch for aliases that the editor must show verbatim.
 */
export function visemeOptions(extra: string[] = []): string[] {
  const out: string[] = [...CANONICAL_VISEMES];
  for (const value of extra) {
    const canonical = normalizeViseme(value);
    if (canonical && !out.includes(canonical)) out.push(canonical);
  }
  return out;
}

/**
 * True when a viseme row's key normalizes to a canonical viseme (the validator
 * warns `unknown_viseme` otherwise).
 */
export function isCanonicalViseme(value: string): boolean {
  return normalizeViseme(value) !== null;
}
