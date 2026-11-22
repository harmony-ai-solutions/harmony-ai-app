'use strict';

// src/transport.ts
function createFetchTransport(baseUrl = "", options = {}) {
  const origin = normalizeBaseUrl(baseUrl);
  return async (request) => {
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    if (typeof fetchImpl !== "function") {
      throw new Error(
        "no fetch implementation available: pass FetchTransportOptions.fetchImpl or inject a Transport"
      );
    }
    const headers = {
      Accept: "application/json, */*",
      ...request.headers
    };
    let body;
    if (request.multipart !== void 0) {
      body = buildFormData(request.multipart);
    } else if (request.body !== void 0) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(request.body);
    }
    const response = await fetchImpl(joinPath(origin, request.path), {
      method: request.method,
      headers,
      ...body === void 0 ? {} : { body }
    });
    if (request.binary === true && response.status >= 200 && response.status < 300) {
      return { status: response.status, body: await response.arrayBuffer() };
    }
    return { status: response.status, body: await readBody(response) };
  };
}
function normalizeBaseUrl(baseUrl) {
  const trimmed = baseUrl.trim();
  return trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
}
function joinPath(baseUrl, path) {
  if (baseUrl === "") return path;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return path;
  return `${normalizeBaseUrl(baseUrl)}${path.startsWith("/") ? path : `/${path}`}`;
}
async function readBody(response) {
  if (response.status === 204 || response.status === 205) return null;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.toLowerCase().includes("json")) {
    const text2 = await response.text();
    if (text2.trim() === "") return null;
    try {
      return JSON.parse(text2);
    } catch {
      return text2;
    }
  }
  const text = await response.text();
  return text === "" ? null : text;
}
function buildFormData(multipart) {
  if (typeof FormData === "undefined") {
    throw new Error("this runtime has no FormData: inject a Transport that can send multipart bodies");
  }
  const form = new FormData();
  for (const [name, value] of Object.entries(multipart.fields ?? {})) {
    form.append(name, value);
  }
  for (const file of multipart.files) {
    form.append(file.field, toBlob(file.data, file.contentType), file.filename);
  }
  return form;
}
function toBlob(data, contentType) {
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return contentType === void 0 ? data : new Blob([data], { type: contentType });
  }
  const part = data;
  return contentType === void 0 ? new Blob([part]) : new Blob([part], { type: contentType });
}

// src/wire.ts
function readString(record, key, fallback = "") {
  const value = record[key];
  return typeof value === "string" ? value : fallback;
}
function readNullableString(record, key) {
  const value = record[key];
  return typeof value === "string" ? value : null;
}
function readNumber(record, key, fallback = 0) {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function readNullableNumber(record, key) {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function readBoolean(record, key, fallback = false) {
  const value = record[key];
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  return fallback;
}
function readArray(record, key) {
  const value = record[key];
  return Array.isArray(value) ? value : [];
}
function readStringArray(record, key) {
  return readArray(record, key).filter((item) => typeof item === "string");
}
function readRecord(record, key) {
  const value = record[key];
  return isWireRecord(value) ? value : {};
}
function readNumberMap(record, key) {
  const value = record[key];
  if (!isWireRecord(value)) return void 0;
  const out = {};
  for (const [name, raw] of Object.entries(value)) {
    if (typeof raw === "number" && Number.isFinite(raw)) out[name] = raw;
  }
  return out;
}
function isWireRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function parseJsonColumn(raw) {
  if (typeof raw !== "string") return raw === void 0 ? null : raw;
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "null") return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}
function parseKeySubset(raw) {
  if (Array.isArray(raw)) return raw.filter((item) => typeof item === "string");
  const decoded = parseJsonColumn(raw);
  if (!Array.isArray(decoded)) return null;
  return decoded.filter((item) => typeof item === "string");
}
function mapAsset(wire) {
  const decodedFlags = parseJsonColumn(readString(wire, "flags_json"));
  const asset = {
    id: readString(wire, "id"),
    libraryItemId: readString(wire, "library_item_id"),
    contentSha256: readString(wire, "content_sha256"),
    kind: readString(wire, "kind"),
    path: readString(wire, "path"),
    byteSize: readNumber(wire, "byte_size"),
    mime: readString(wire, "mime"),
    width: readNullableNumber(wire, "width"),
    height: readNullableNumber(wire, "height"),
    durationMs: readNullableNumber(wire, "duration_ms"),
    flags: isWireRecord(decodedFlags) ? decodedFlags : {},
    flagsJson: readString(wire, "flags_json"),
    createdAt: readString(wire, "created_at"),
    updatedAt: readString(wire, "updated_at"),
    deletedAt: readNullableString(wire, "deleted_at")
  };
  const url = readString(wire, "url");
  const posterUrl = readString(wire, "poster_url");
  const thumbUrl = readString(wire, "thumb_url");
  if (url !== "") asset.url = url;
  if (posterUrl !== "") asset.posterUrl = posterUrl;
  if (thumbUrl !== "") asset.thumbUrl = thumbUrl;
  return asset;
}
function mapLibraryItem(wire) {
  return {
    id: readString(wire, "id"),
    name: readString(wire, "name"),
    variant: readString(wire, "variant"),
    manifestJson: readString(wire, "manifest_json"),
    manifest: parseJsonColumn(readString(wire, "manifest_json")),
    provenanceJson: readString(wire, "provenance_json"),
    provenance: parseJsonColumn(readString(wire, "provenance_json")),
    posterAssetId: readNullableString(wire, "poster_asset_id"),
    thumbAssetId: readNullableString(wire, "thumb_asset_id"),
    createdAt: readString(wire, "created_at"),
    updatedAt: readString(wire, "updated_at"),
    deletedAt: readNullableString(wire, "deleted_at"),
    assets: readArray(wire, "assets").filter(isWireRecord).map(mapAsset)
  };
}
function mapManifestAsset(wire) {
  return {
    id: readString(wire, "id"),
    kind: readString(wire, "kind"),
    mime: readString(wire, "mime"),
    width: readNullableNumber(wire, "width"),
    height: readNullableNumber(wire, "height"),
    durationMs: readNullableNumber(wire, "duration_ms"),
    byteSize: readNumber(wire, "byte_size"),
    contentSha256: readString(wire, "content_sha256"),
    url: readString(wire, "url"),
    posterUrl: readString(wire, "poster_url"),
    thumbUrl: readString(wire, "thumb_url"),
    flags: readRecord(wire, "flags"),
    usable: readBoolean(wire, "usable", true),
    rejectReasons: readStringArray(wire, "reject_reasons"),
    warnings: readStringArray(wire, "warnings")
  };
}
function mapManifest(wire) {
  return {
    libraryItemId: readString(wire, "library_item_id"),
    name: readString(wire, "name"),
    variant: readString(wire, "variant"),
    manifest: wire["manifest"] ?? {},
    provenance: wire["provenance"] ?? {},
    posterAssetId: readNullableString(wire, "poster_asset_id"),
    thumbAssetId: readNullableString(wire, "thumb_asset_id"),
    assets: readArray(wire, "assets").filter(isWireRecord).map(mapManifestAsset)
  };
}
function mapAppearance(wire) {
  return {
    id: readString(wire, "id"),
    characterProfileId: readString(wire, "character_profile_id"),
    libraryItemId: readString(wire, "library_item_id"),
    label: readString(wire, "label"),
    gatingText: readString(wire, "gating_text"),
    visibility: readString(wire, "visibility"),
    expressionKeys: parseKeySubset(wire["expression_keys_json"]),
    stanceKeys: parseKeySubset(wire["stance_keys_json"]),
    isActive: readBoolean(wire, "is_active"),
    sortOrder: readNumber(wire, "sort_order"),
    createdAt: readString(wire, "created_at"),
    updatedAt: readString(wire, "updated_at"),
    deletedAt: readNullableString(wire, "deleted_at")
  };
}
function mapImportFileResult(wire) {
  const asset = wire["asset"];
  return {
    asset: isWireRecord(asset) ? mapAsset(asset) : null,
    filename: readString(wire, "filename"),
    usable: readBoolean(wire, "usable", true),
    reasons: readStringArray(wire, "reasons"),
    warnings: readStringArray(wire, "warnings"),
    flags: readRecord(wire, "flags")
  };
}
function mapImportResult(wire) {
  const result = {
    results: readArray(wire, "results").filter(isWireRecord).map(mapImportFileResult),
    posterAssetId: readNullableString(wire, "poster_asset_id"),
    thumbAssetId: readNullableString(wire, "thumb_asset_id"),
    warnings: readStringArray(wire, "warnings")
  };
  const code = readString(wire, "code");
  if (code !== "") result.code = code;
  return result;
}
function mapBundleInstallResult(wire) {
  const result = {
    alreadyInstalled: readBoolean(wire, "already_installed"),
    bundleSha256: readString(wire, "bundle_sha256"),
    assetsImported: readNumber(wire, "assets_imported"),
    assetsReused: readNumber(wire, "assets_reused"),
    warnings: readStringArray(wire, "warnings")
  };
  const item = wire["item"];
  if (isWireRecord(item)) result.item = mapLibraryItem(item);
  return result;
}
function mapDeleteResult(wire) {
  return { status: readString(wire, "status"), id: readString(wire, "id") };
}
function mapCharacterExpression(wire) {
  const expression = {
    emotionalState: readString(wire, "emotional_state"),
    facialExpression: readString(wire, "facial_expression")
  };
  const optionalStrings = [
    ["expressionKey", "expression_key"],
    ["expressionSet", "expression_set"],
    ["stanceKey", "stance_key"],
    ["source", "source"],
    ["dominantEmotion", "dominant_emotion"],
    ["intensityLabel", "intensity_label"],
    ["entityId", "entity_id"],
    ["messageId", "message_id"]
  ];
  for (const [target, source] of optionalStrings) {
    const value = readString(wire, source);
    if (value !== "") Object.assign(expression, { [target]: value });
  }
  if (wire["dominant_intensity"] !== void 0) {
    expression.dominantIntensity = readNumber(wire, "dominant_intensity");
  }
  const intensities = readNumberMap(wire, "emotion_intensities");
  if (intensities !== void 0) expression.emotionIntensities = intensities;
  const baselines = readNumberMap(wire, "emotion_baselines");
  if (baselines !== void 0) expression.emotionBaselines = baselines;
  const dyads = readArray(wire, "active_dyads").filter(isWireRecord);
  if (dyads.length > 0) {
    expression.activeDyads = dyads.map((dyad) => ({
      keyword: readString(dyad, "keyword"),
      type: readString(dyad, "type"),
      sourceEmotions: readStringArray(dyad, "source_emotions"),
      sourceIntensities: readArray(dyad, "source_intensities").filter(
        (item) => typeof item === "number"
      ),
      combinedIntensity: readNumber(dyad, "combined_intensity"),
      description: readString(dyad, "description")
    }));
  }
  const topEmotions = readArray(wire, "top_emotions").filter(isWireRecord);
  if (topEmotions.length > 0) {
    expression.topEmotions = topEmotions.map((entry) => ({
      emotion: readString(entry, "emotion"),
      intensity: readNumber(entry, "intensity"),
      label: readString(entry, "label")
    }));
  }
  return expression;
}
function mapPresenceSummary(wire) {
  return {
    pluginId: readString(wire, "plugin_id"),
    expressions: readNumber(wire, "expressions"),
    stances: readNumber(wire, "stances")
  };
}
function mapExpressionSetRef(wire) {
  const ref = {
    set: readString(wire, "set"),
    registry: readBoolean(wire, "registry"),
    presences: readArray(wire, "presences").filter(isWireRecord).map(mapPresenceSummary)
  };
  const pluginId = readString(wire, "plugin_id");
  if (pluginId !== "") ref.pluginId = pluginId;
  return ref;
}
function mapEntityState(wire) {
  const current = wire["current_expression"];
  const active = wire["active_appearance"];
  return {
    entityId: readString(wire, "entity_id"),
    currentExpression: isWireRecord(current) ? mapCharacterExpression(current) : null,
    activeAppearance: isWireRecord(active) ? mapAppearance(active) : null,
    availableAppearances: readArray(wire, "available_appearances").filter(isWireRecord).map(mapAppearance),
    expressionSetRef: mapExpressionSetRef(readRecord(wire, "expression_set_ref"))
  };
}
function mapEffectiveEntry(wire) {
  const entry = { key: readString(wire, "key") };
  const description = readString(wire, "description");
  const source = readString(wire, "source");
  const pluginId = readString(wire, "plugin_id");
  if (description !== "") entry.description = description;
  if (source !== "") entry.source = source;
  if (pluginId !== "") entry.pluginId = pluginId;
  return entry;
}
function mapEntityExpressionSet(wire) {
  const effective = readRecord(wire, "effective_set");
  return {
    entityId: readString(wire, "entity_id"),
    pluginId: readString(wire, "plugin_id"),
    effectiveSet: {
      expressions: readArray(effective, "expressions").filter(isWireRecord).map(mapEffectiveEntry),
      stances: readArray(effective, "stances").filter(isWireRecord).map(mapEffectiveEntry)
    },
    mergeNote: readStringArray(wire, "merge_note")
  };
}
function mapRelationship(wire) {
  const meters = readRecord(wire, "meters");
  const achievements = readRecord(wire, "achievements");
  const relationship = {
    entityId: readString(wire, "entity_id"),
    partnerId: readString(wire, "partner_id"),
    hasHistory: readBoolean(wire, "has_history"),
    meters: {
      interactionsCount: readNumber(meters, "interactions_count"),
      voiceMinutes: readNumber(meters, "voice_minutes"),
      activeDays: readNumber(meters, "active_days"),
      messagesCount: readNumber(meters, "messages_count"),
      trust: readNumber(meters, "trust"),
      affection: readNumber(meters, "affection"),
      missing: readNumber(meters, "missing"),
      missingElapsedDays: readNumber(meters, "missing_elapsed_days")
    },
    achievements: {
      appearanceUnlocks: readStringArray(achievements, "appearance_unlocks"),
      milestones: readStringArray(achievements, "milestones")
    }
  };
  const first = readNullableString(wire, "first_interaction_at");
  const last = readNullableString(wire, "last_interaction_at");
  if (first !== null) relationship.firstInteractionAt = first;
  if (last !== null) relationship.lastInteractionAt = last;
  const live = readNumberMap(wire, "live");
  const baselines = readNumberMap(wire, "baselines");
  if (live !== void 0) relationship.live = live;
  if (baselines !== void 0) relationship.baselines = baselines;
  return relationship;
}

// src/client.ts
var REJECT_REASON_CODES = [
  "audio_track",
  "interlaced",
  "bit_depth",
  "too_long",
  "too_many_frames",
  "oversize_dimensions",
  "oversize_bytes",
  "not_faststart",
  "animated_still",
  "sole_webm_source",
  "watermark_detected",
  "invalid_container",
  "licence_missing"
];
var AvatarClientError = class extends Error {
  code;
  reason;
  fields;
  status;
  body;
  constructor(init) {
    super(init.reason ?? init.code);
    this.name = "AvatarClientError";
    this.code = init.code;
    this.reason = init.reason;
    this.fields = init.fields;
    this.status = init.status;
    this.body = init.body;
    if (init.cause !== void 0) this.cause = init.cause;
  }
};
function isAvatarClientError(value) {
  return value instanceof AvatarClientError;
}
function httpCodeForStatus(status) {
  switch (status) {
    case 400:
      return "bad_request";
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    case 422:
      return "unprocessable";
    case 503:
      return "unavailable";
    default:
      return status >= 500 ? "server_error" : "bad_request";
  }
}
function errorFromResponse(response) {
  const body = response.body;
  const record = isWireRecord(body) ? body : {};
  const reason = typeof record["error"] === "string" ? record["error"] : void 0;
  const engineCode = typeof record["code"] === "string" ? record["code"].trim() : "";
  const code = engineCode !== "" ? engineCode : httpCodeForStatus(response.status);
  let fields;
  if (Array.isArray(record["results"])) {
    const mapped = mapImportResult(record);
    fields = {
      results: mapped.results,
      posterAssetId: mapped.posterAssetId,
      thumbAssetId: mapped.thumbAssetId,
      warnings: mapped.warnings
    };
  }
  return new AvatarClientError({
    code,
    ...reason === void 0 ? {} : { reason },
    ...fields === void 0 ? {} : { fields },
    status: response.status,
    body
  });
}
var LIBRARY_PATH = "/api/avatar/library";
var ENTITIES_PATH = "/api/avatar/entities";
var ASSETS_PATH = "/api/avatar/assets";
var CHARACTERS_PATH = "/api/avatar/characters";
function segment(value) {
  return encodeURIComponent(value);
}
function libraryItemPath(itemId) {
  return `${LIBRARY_PATH}/${segment(itemId)}`;
}
function appearancesPath(profileId) {
  return `${CHARACTERS_PATH}/${segment(profileId)}/appearances`;
}
function createAvatarClient(options = {}) {
  const baseUrl = options.baseUrl ?? "";
  const transport = options.transport ?? createFetchTransport(
    baseUrl,
    options.fetchImpl === void 0 ? {} : { fetchImpl: options.fetchImpl }
  );
  const origin = baseUrl.trim().endsWith("/") ? baseUrl.trim().slice(0, -1) : baseUrl.trim();
  async function dispatch(request) {
    let response;
    try {
      response = await transport(request);
    } catch (error) {
      throw new AvatarClientError({
        code: "network_error",
        reason: error instanceof Error ? error.message : String(error),
        cause: error
      });
    }
    if (response.status < 200 || response.status >= 300) {
      throw errorFromResponse(response);
    }
    return response;
  }
  function expectRecord(body, endpoint) {
    if (!isWireRecord(body)) {
      throw new AvatarClientError({
        code: "invalid_response",
        reason: `${endpoint} answered ${typeof body} instead of a JSON object`,
        body
      });
    }
    return body;
  }
  async function send(request) {
    const response = await dispatch(request);
    return expectRecord(response.body, `${request.method} ${request.path}`);
  }
  return {
    transport,
    resolveUrl(path) {
      if (origin === "" || /^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return path;
      return `${origin}${path.startsWith("/") ? path : `/${path}`}`;
    },
    // -- Library ------------------------------------------------------------
    async listLibrary() {
      const body = await send({ method: "GET", path: LIBRARY_PATH });
      const items = Array.isArray(body["items"]) ? body["items"] : [];
      return items.filter(isWireRecord).map(mapLibraryItem);
    },
    async getLibraryItem(itemId) {
      return mapLibraryItem(await send({ method: "GET", path: libraryItemPath(itemId) }));
    },
    async createLibraryItem(input) {
      const body = { name: input.name, variant: input.variant };
      if (input.manifest !== void 0) body["manifest_json"] = input.manifest;
      if (input.provenance !== void 0) body["provenance_json"] = input.provenance;
      return mapLibraryItem(await send({ method: "POST", path: LIBRARY_PATH, body }));
    },
    async updateLibraryItem(itemId, input) {
      const body = {};
      if (input.name !== void 0) body["name"] = input.name;
      if (input.variant !== void 0) body["variant"] = input.variant;
      if (input.manifest !== void 0) body["manifest_json"] = input.manifest;
      if (input.provenance !== void 0) body["provenance_json"] = input.provenance;
      return mapLibraryItem(
        await send({ method: "PUT", path: libraryItemPath(itemId), body })
      );
    },
    async deleteLibraryItem(itemId) {
      return mapDeleteResult(await send({ method: "DELETE", path: libraryItemPath(itemId) }));
    },
    async getLibraryManifest(itemId) {
      return mapManifest(
        await send({ method: "GET", path: `${libraryItemPath(itemId)}/manifest` })
      );
    },
    async exportLibraryItemBundle(itemId) {
      const response = await dispatch({
        method: "GET",
        path: `${libraryItemPath(itemId)}/export`,
        binary: true
      });
      const body = response.body;
      if (body instanceof ArrayBuffer) return new Uint8Array(body);
      if (ArrayBuffer.isView(body)) {
        const view = body;
        return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
      }
      throw new AvatarClientError({
        code: "invalid_response",
        reason: `GET ${libraryItemPath(itemId)}/export answered without bytes`,
        body
      });
    },
    async installBundle(input) {
      if ("filename" in input) {
        const body = { filename: input.filename };
        if (input.source !== void 0) body["source"] = input.source;
        return mapBundleInstallResult(
          await send({ method: "POST", path: `${LIBRARY_PATH}/install-bundle`, body })
        );
      }
      const fields = {};
      if (input.source !== void 0) fields["source"] = input.source;
      const file = {
        field: "bundle",
        filename: input.bundle.filename,
        data: input.bundle.data
      };
      if (input.bundle.contentType !== void 0) file.contentType = input.bundle.contentType;
      return mapBundleInstallResult(
        await send({
          method: "POST",
          path: `${LIBRARY_PATH}/install-bundle`,
          multipart: { fields, files: [file] }
        })
      );
    },
    async importLibraryAssets(itemId, input) {
      return mapImportResult(
        await send({
          method: "POST",
          path: `${libraryItemPath(itemId)}/assets`,
          multipart: { fields: input.fields ?? {}, files: input.files }
        })
      );
    },
    // -- Appearance bindings ------------------------------------------------
    async listAppearances(profileId) {
      const body = await send({ method: "GET", path: appearancesPath(profileId) });
      const items = Array.isArray(body["items"]) ? body["items"] : [];
      return items.filter(isWireRecord).map(mapAppearance);
    },
    async createAppearance(profileId, input) {
      const body = { library_item_id: input.libraryItemId };
      if (input.label !== void 0) body["label"] = input.label;
      if (input.gatingText !== void 0) body["gating_text"] = input.gatingText;
      if (input.visibility !== void 0) body["visibility"] = input.visibility;
      if ("expressionKeys" in input) body["expression_keys_json"] = input.expressionKeys ?? null;
      if ("stanceKeys" in input) body["stance_keys_json"] = input.stanceKeys ?? null;
      if (input.isActive !== void 0) body["is_active"] = input.isActive;
      if (input.sortOrder !== void 0) body["sort_order"] = input.sortOrder;
      return mapAppearance(
        await send({ method: "POST", path: appearancesPath(profileId), body })
      );
    },
    async updateAppearance(profileId, appearanceId, input) {
      const body = {};
      if (input.label !== void 0) body["label"] = input.label;
      if (input.gatingText !== void 0) body["gating_text"] = input.gatingText;
      if (input.visibility !== void 0) body["visibility"] = input.visibility;
      if ("expressionKeys" in input) body["expression_keys_json"] = input.expressionKeys ?? null;
      if ("stanceKeys" in input) body["stance_keys_json"] = input.stanceKeys ?? null;
      if (input.isActive !== void 0) body["is_active"] = input.isActive;
      if (input.sortOrder !== void 0) body["sort_order"] = input.sortOrder;
      return mapAppearance(
        await send({
          method: "PUT",
          path: `${appearancesPath(profileId)}/${segment(appearanceId)}`,
          body
        })
      );
    },
    async deleteAppearance(profileId, appearanceId) {
      return mapDeleteResult(
        await send({
          method: "DELETE",
          path: `${appearancesPath(profileId)}/${segment(appearanceId)}`
        })
      );
    },
    // -- Assets (read) ------------------------------------------------------
    assetPath(assetId) {
      return `${ASSETS_PATH}/${segment(assetId)}`;
    },
    assetPosterPath(assetId) {
      return `${ASSETS_PATH}/${segment(assetId)}/poster`;
    },
    assetThumbPath(assetId) {
      return `${ASSETS_PATH}/${segment(assetId)}/thumb`;
    },
    assetMetaPath(assetId) {
      return `${ASSETS_PATH}/${segment(assetId)}/meta`;
    },
    async getAssetMeta(assetId) {
      const body = await send({ method: "GET", path: `${ASSETS_PATH}/${segment(assetId)}/meta` });
      return mapAsset(body);
    },
    // -- Entity reads -------------------------------------------------------
    async getEntityState(entityId) {
      return mapEntityState(
        await send({ method: "GET", path: `${ENTITIES_PATH}/${segment(entityId)}/state` })
      );
    },
    async getEntityExpressionSet(entityId, query) {
      const presence = query?.presence?.trim() ?? "";
      const suffix = presence === "" ? "" : `?presence=${segment(presence)}`;
      return mapEntityExpressionSet(
        await send({
          method: "GET",
          path: `${ENTITIES_PATH}/${segment(entityId)}/expression-set${suffix}`
        })
      );
    },
    async getEntityRelationship(entityId, partnerId) {
      return mapRelationship(
        await send({
          method: "GET",
          path: `${ENTITIES_PATH}/${segment(entityId)}/relationships/${segment(partnerId)}`
        })
      );
    }
  };
}

// src/expressionSet.ts
var EXPRESSION_SCHEMA_VERSION = 1;
var NEUTRAL_KEY = "neutral";
var LEGACY_NEUTRAL_ALIAS = "normal";
var ENTRY_KIND_EXPRESSION = "expression";
var ENTRY_KIND_STANCE = "stance";
var ENTRY_SOURCE_CORE = "core";
var ENTRY_SOURCE_CUSTOM = "custom";
var RULE_OP_GTE = ">=";
var RULE_OP_LTE = "<=";
var IDLE_SIGNAL_MISSING = "missing";
var MAX_EXPRESSION_ENTRIES = 256;
var MAX_IDLE_RULES = 64;
var EKMAN8_NAMES = [
  "joy",
  "sadness",
  "trust",
  "disgust",
  "fear",
  "anger",
  "surprise",
  "anticipation"
];
var CORE_EXPRESSION_KEYS = [...EKMAN8_NAMES, NEUTRAL_KEY];
var IDLE_RULE_EMOTIONS = [...CORE_EXPRESSION_KEYS, IDLE_SIGNAL_MISSING];
var RULE_OPS = [RULE_OP_GTE, RULE_OP_LTE];
var EXPRESSION_KEY_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
var EXPRESSION_KEY_PATTERN_SOURCE = "^[a-z][a-z0-9_]{0,31}$";
var ExpressionSetValidationError = class extends Error {
  code;
  issues;
  constructor(issues) {
    const first = issues[0] ?? {
      code: "expression_set_schema",
      message: "invalid expression set"
    };
    super(first.message);
    this.name = "ExpressionSetValidationError";
    this.code = first.code;
    this.issues = issues;
  }
};
var DOCUMENT_FIELDS = /* @__PURE__ */ new Set(["version", "entries", "idle_rules"]);
var ENTRY_FIELDS = /* @__PURE__ */ new Set(["key", "kind", "source", "description", "hidden", "variants"]);
var WHEN_FIELDS = /* @__PURE__ */ new Set(["emotion", "op", "value"]);
var THEN_FIELDS = /* @__PURE__ */ new Set(["key", "stance"]);
function schemaIssue(message, path) {
  return path === void 0 ? { code: "expression_set_schema", message } : { code: "expression_set_schema", message, path };
}
function isPlainObject(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function describeType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}
function rejectUnknownFields(record, allowed, path) {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      return schemaIssue(
        `unknown field ${JSON.stringify(key)}`,
        path === "" ? key : `${path}.${key}`
      );
    }
  }
  return null;
}
function readString2(record, field, path) {
  const raw = record[field];
  if (raw === void 0 || raw === null) return { ok: true, value: "" };
  if (typeof raw !== "string") {
    return { ok: false, issue: schemaIssue(`${path} must be a string (got ${describeType(raw)})`, path) };
  }
  return { ok: true, value: raw };
}
function readBoolean2(record, field, path) {
  const raw = record[field];
  if (raw === void 0 || raw === null) return { ok: true, value: false };
  if (typeof raw !== "boolean") {
    return {
      ok: false,
      issue: schemaIssue(`${path} must be a boolean (got ${describeType(raw)})`, path)
    };
  }
  return { ok: true, value: raw };
}
function readNumber2(record, field, path) {
  const raw = record[field];
  if (raw === void 0 || raw === null) return { ok: true, value: 0 };
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return {
      ok: false,
      issue: schemaIssue(`${path} must be a number (got ${describeType(raw)})`, path)
    };
  }
  return { ok: true, value: raw };
}
function readVariants(record, path) {
  const raw = record["variants"];
  if (raw === void 0 || raw === null) return { ok: true, value: void 0 };
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      issue: schemaIssue(`${path} must be an object of strings (got ${describeType(raw)})`, path)
    };
  }
  const variants = {};
  for (const [name, value] of Object.entries(raw)) {
    if (value === null) {
      variants[name] = "";
      continue;
    }
    if (typeof value !== "string") {
      return {
        ok: false,
        issue: schemaIssue(
          `${path}.${name} must be a string (got ${describeType(value)})`,
          `${path}.${name}`
        )
      };
    }
    variants[name] = value;
  }
  return { ok: true, value: variants };
}
function readEntry(raw, index) {
  const path = `entries[${index}]`;
  if (raw === null) return { ok: true, value: emptyRawEntry(path) };
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      issue: schemaIssue(`${path} must be an object (got ${describeType(raw)})`, path)
    };
  }
  const unknown = rejectUnknownFields(raw, ENTRY_FIELDS, path);
  if (unknown) return { ok: false, issue: unknown };
  const key = readString2(raw, "key", `${path}.key`);
  if (!key.ok) return key;
  const kind = readString2(raw, "kind", `${path}.kind`);
  if (!kind.ok) return kind;
  const source = readString2(raw, "source", `${path}.source`);
  if (!source.ok) return source;
  const description = readString2(raw, "description", `${path}.description`);
  if (!description.ok) return description;
  const hidden = readBoolean2(raw, "hidden", `${path}.hidden`);
  if (!hidden.ok) return hidden;
  const variants = readVariants(raw, `${path}.variants`);
  if (!variants.ok) return variants;
  return {
    ok: true,
    value: {
      path,
      key: key.value,
      kind: kind.value,
      source: source.value,
      description: description.value,
      hidden: hidden.value,
      variants: variants.value
    }
  };
}
function emptyRawEntry(path) {
  return { path, key: "", kind: "", source: "", description: "", hidden: false, variants: void 0 };
}
function readRule(raw, index) {
  const path = `idle_rules[${index}]`;
  if (raw === null) return { ok: true, value: emptyRawRule(path) };
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      issue: schemaIssue(`${path} must be an object (got ${describeType(raw)})`, path)
    };
  }
  const unknown = rejectUnknownFields(raw, /* @__PURE__ */ new Set(["when", "then"]), path);
  if (unknown) return { ok: false, issue: unknown };
  const whenRaw = raw["when"];
  let when = {};
  if (whenRaw !== void 0 && whenRaw !== null) {
    if (!isPlainObject(whenRaw)) {
      return {
        ok: false,
        issue: schemaIssue(
          `${path}.when must be an object (got ${describeType(whenRaw)})`,
          `${path}.when`
        )
      };
    }
    const unknownWhen = rejectUnknownFields(whenRaw, WHEN_FIELDS, `${path}.when`);
    if (unknownWhen) return { ok: false, issue: unknownWhen };
    when = whenRaw;
  }
  const thenRaw = raw["then"];
  let then = {};
  if (thenRaw !== void 0 && thenRaw !== null) {
    if (!isPlainObject(thenRaw)) {
      return {
        ok: false,
        issue: schemaIssue(
          `${path}.then must be an object (got ${describeType(thenRaw)})`,
          `${path}.then`
        )
      };
    }
    const unknownThen = rejectUnknownFields(thenRaw, THEN_FIELDS, `${path}.then`);
    if (unknownThen) return { ok: false, issue: unknownThen };
    then = thenRaw;
  }
  const emotion = readString2(when, "emotion", `${path}.when.emotion`);
  if (!emotion.ok) return emotion;
  const op = readString2(when, "op", `${path}.when.op`);
  if (!op.ok) return op;
  const value = readNumber2(when, "value", `${path}.when.value`);
  if (!value.ok) return value;
  const key = readString2(then, "key", `${path}.then.key`);
  if (!key.ok) return key;
  const stance = readString2(then, "stance", `${path}.then.stance`);
  if (!stance.ok) return stance;
  return {
    ok: true,
    value: {
      path,
      emotion: emotion.value,
      op: op.value,
      value: value.value,
      key: key.value,
      stance: stance.value
    }
  };
}
function emptyRawRule(path) {
  return { path, emotion: "", op: "", value: 0, key: "", stance: "" };
}
function readArrayField(record, field, path) {
  const raw = record[field];
  if (raw === void 0 || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      issue: schemaIssue(`${path} must be an array (got ${describeType(raw)})`, path)
    };
  }
  return { ok: true, value: raw };
}
function decodeDocument(value) {
  if (!isPlainObject(value)) {
    return {
      ok: false,
      issue: schemaIssue(`the expression set must be a JSON object (got ${describeType(value)})`)
    };
  }
  const unknown = rejectUnknownFields(value, DOCUMENT_FIELDS, "");
  if (unknown) return { ok: false, issue: unknown };
  const version = readNumber2(value, "version", "version");
  if (!version.ok) return version;
  const entriesRaw = readArrayField(value, "entries", "entries");
  if (!entriesRaw.ok) return entriesRaw;
  const rulesRaw = readArrayField(value, "idle_rules", "idle_rules");
  if (!rulesRaw.ok) return rulesRaw;
  const entries = [];
  for (let i = 0; i < entriesRaw.value.length; i += 1) {
    const entry = readEntry(entriesRaw.value[i], i);
    if (!entry.ok) return entry;
    entries.push(entry.value);
  }
  const rules = [];
  for (let i = 0; i < rulesRaw.value.length; i += 1) {
    const rule = readRule(rulesRaw.value[i], i);
    if (!rule.ok) return rule;
    rules.push(rule.value);
  }
  return { ok: true, value: { version: version.value, entries, rules } };
}
function keyIssue(message, path) {
  return { code: "expression_entry_key", message, path };
}
function isCoreExpressionKeyValue(key) {
  return CORE_EXPRESSION_KEYS.includes(key);
}
function isCoreExpressionKey(key) {
  return isCoreExpressionKeyValue(key);
}
function hasVisibleKey(entries, key, kind) {
  return entries.some((entry) => entry.key === key && entry.kind === kind && !entry.hidden);
}
function formatNumber(value) {
  return Object.is(value, -0) ? "0" : String(value);
}
function normalizeDocument(raw) {
  if (!Number.isInteger(raw.version)) {
    return {
      ok: false,
      issue: schemaIssue(`version must be an integer (got ${formatNumber(raw.version)})`, "version")
    };
  }
  if (raw.version !== EXPRESSION_SCHEMA_VERSION) {
    return {
      ok: false,
      issue: {
        code: "expression_set_version",
        message: `version must be ${EXPRESSION_SCHEMA_VERSION} (got ${formatNumber(raw.version)})`,
        path: "version"
      }
    };
  }
  if (raw.entries.length > MAX_EXPRESSION_ENTRIES) {
    return {
      ok: false,
      issue: schemaIssue(
        `at most ${MAX_EXPRESSION_ENTRIES} entries are allowed (got ${raw.entries.length})`,
        "entries"
      )
    };
  }
  if (raw.rules.length > MAX_IDLE_RULES) {
    return {
      ok: false,
      issue: {
        code: "expression_idle_rule",
        message: `at most ${MAX_IDLE_RULES} idle rules are allowed (got ${raw.rules.length})`,
        path: "idle_rules"
      }
    };
  }
  const byKey = /* @__PURE__ */ new Map();
  const entries = [];
  for (let i = 0; i < raw.entries.length; i += 1) {
    const rawEntry = raw.entries[i];
    if (rawEntry === void 0) continue;
    const key = rawEntry.key.trim();
    if (key === "") {
      return { ok: false, issue: keyIssue(`${rawEntry.path} has no key`, `${rawEntry.path}.key`) };
    }
    if (key !== rawEntry.key) {
      return {
        ok: false,
        issue: keyIssue(
          `${rawEntry.path} key ${JSON.stringify(rawEntry.key)} must not carry surrounding whitespace`,
          `${rawEntry.path}.key`
        )
      };
    }
    if (key === LEGACY_NEUTRAL_ALIAS) {
      return {
        ok: false,
        issue: keyIssue(
          `${rawEntry.path} key ${JSON.stringify(key)} is the reserved legacy alias of ${JSON.stringify(NEUTRAL_KEY)}`,
          `${rawEntry.path}.key`
        )
      };
    }
    if (!EXPRESSION_KEY_PATTERN.test(key)) {
      return {
        ok: false,
        issue: keyIssue(
          `${rawEntry.path} key ${JSON.stringify(key)} must match ${EXPRESSION_KEY_PATTERN_SOURCE}`,
          `${rawEntry.path}.key`
        )
      };
    }
    const previous = byKey.get(key);
    if (previous !== void 0) {
      return {
        ok: false,
        issue: {
          code: "expression_entry_duplicate",
          message: `key ${JSON.stringify(key)} appears at entries[${previous}] and entries[${i}]`,
          path: `${rawEntry.path}.key`
        }
      };
    }
    byKey.set(key, i);
    const kind = rawEntry.kind === "" ? ENTRY_KIND_EXPRESSION : rawEntry.kind;
    if (kind !== ENTRY_KIND_EXPRESSION && kind !== ENTRY_KIND_STANCE) {
      return {
        ok: false,
        issue: {
          code: "expression_entry_kind",
          message: `key ${JSON.stringify(key)} kind must be ${JSON.stringify(ENTRY_KIND_EXPRESSION)} or ${JSON.stringify(ENTRY_KIND_STANCE)} (got ${JSON.stringify(rawEntry.kind)})`,
          path: `${rawEntry.path}.kind`
        }
      };
    }
    const core = isCoreExpressionKeyValue(key);
    if (kind === ENTRY_KIND_STANCE && core) {
      return {
        ok: false,
        issue: {
          code: "expression_entry_kind",
          message: `core key ${JSON.stringify(key)} cannot be a ${ENTRY_KIND_STANCE} entry`,
          path: `${rawEntry.path}.kind`
        }
      };
    }
    switch (rawEntry.source) {
      case "":
        break;
      case ENTRY_SOURCE_CORE:
        if (!core) {
          return {
            ok: false,
            issue: {
              code: "expression_entry_source",
              message: `key ${JSON.stringify(key)} is not a core key and cannot declare source ${JSON.stringify(ENTRY_SOURCE_CORE)}`,
              path: `${rawEntry.path}.source`
            }
          };
        }
        break;
      case ENTRY_SOURCE_CUSTOM:
        if (core) {
          return {
            ok: false,
            issue: {
              code: "expression_entry_source",
              message: `core key ${JSON.stringify(key)} cannot declare source ${JSON.stringify(ENTRY_SOURCE_CUSTOM)}`,
              path: `${rawEntry.path}.source`
            }
          };
        }
        break;
      default:
        return {
          ok: false,
          issue: {
            code: "expression_entry_source",
            message: `key ${JSON.stringify(key)} source must be ${JSON.stringify(ENTRY_SOURCE_CORE)} or ${JSON.stringify(ENTRY_SOURCE_CUSTOM)} (got ${JSON.stringify(rawEntry.source)})`,
            path: `${rawEntry.path}.source`
          }
        };
    }
    if (!core && rawEntry.description.trim() === "") {
      return {
        ok: false,
        issue: {
          code: "expression_entry_description",
          message: `entry ${JSON.stringify(key)} is not a core key and requires a description`,
          path: `${rawEntry.path}.description`
        }
      };
    }
    const entry = {
      key,
      kind,
      source: core ? ENTRY_SOURCE_CORE : ENTRY_SOURCE_CUSTOM
    };
    if (rawEntry.description !== "") entry.description = rawEntry.description;
    if (rawEntry.hidden) entry.hidden = true;
    if (rawEntry.variants !== void 0 && Object.keys(rawEntry.variants).length > 0) {
      entry.variants = { ...rawEntry.variants };
    }
    entries.push(entry);
  }
  for (const key of CORE_EXPRESSION_KEYS) {
    if (byKey.has(key)) continue;
    byKey.set(key, entries.length);
    entries.push({ key, kind: ENTRY_KIND_EXPRESSION, source: ENTRY_SOURCE_CORE });
  }
  if (!hasVisibleKey(entries, NEUTRAL_KEY, ENTRY_KIND_EXPRESSION)) {
    return {
      ok: false,
      issue: {
        code: "expression_set_neutral",
        message: `${JSON.stringify(NEUTRAL_KEY)} must exist as a visible ${ENTRY_KIND_EXPRESSION} entry`,
        path: "entries"
      }
    };
  }
  const idleRules = [];
  for (const rule of raw.rules) {
    const emotionOk = CORE_EXPRESSION_KEYS.includes(rule.emotion) || rule.emotion === IDLE_SIGNAL_MISSING;
    if (!emotionOk) {
      return {
        ok: false,
        issue: {
          code: "expression_idle_rule",
          message: `${rule.path}.when.emotion ${JSON.stringify(rule.emotion)} is not an Ekman8 emotion`,
          path: `${rule.path}.when.emotion`
        }
      };
    }
    if (rule.op !== RULE_OP_GTE && rule.op !== RULE_OP_LTE) {
      return {
        ok: false,
        issue: {
          code: "expression_idle_rule",
          message: `${rule.path}.when.op must be ${JSON.stringify(RULE_OP_GTE)} or ${JSON.stringify(RULE_OP_LTE)} (got ${JSON.stringify(rule.op)})`,
          path: `${rule.path}.when.op`
        }
      };
    }
    if (rule.emotion === IDLE_SIGNAL_MISSING) {
      if (rule.value < 0 || rule.value > 1) {
        return {
          ok: false,
          issue: {
            code: "expression_idle_rule",
            message: `${rule.path}.when.value must be within [0,1] for the ${JSON.stringify(IDLE_SIGNAL_MISSING)} signal (got ${formatNumber(rule.value)})`,
            path: `${rule.path}.when.value`
          }
        };
      }
    } else if (rule.value < 0 || rule.value > 10) {
      return {
        ok: false,
        issue: {
          code: "expression_idle_rule",
          message: `${rule.path}.when.value must be within [0,10] (got ${formatNumber(rule.value)})`,
          path: `${rule.path}.when.value`
        }
      };
    }
    if (!hasVisibleKey(entries, rule.key, ENTRY_KIND_EXPRESSION)) {
      return {
        ok: false,
        issue: {
          code: "expression_idle_rule",
          message: `${rule.path}.then.key ${JSON.stringify(rule.key)} is not a visible expression key`,
          path: `${rule.path}.then.key`
        }
      };
    }
    if (rule.stance !== "" && !hasVisibleKey(entries, rule.stance, ENTRY_KIND_STANCE)) {
      return {
        ok: false,
        issue: {
          code: "expression_idle_rule",
          message: `${rule.path}.then.stance ${JSON.stringify(rule.stance)} is not a visible stance key`,
          path: `${rule.path}.then.stance`
        }
      };
    }
    const idleRule2 = {
      when: {
        emotion: rule.emotion,
        op: rule.op,
        value: rule.value
      },
      then: { key: rule.key }
    };
    if (rule.stance !== "") idleRule2.then.stance = rule.stance;
    idleRules.push(idleRule2);
  }
  return { ok: true, value: { version: EXPRESSION_SCHEMA_VERSION, entries, idleRules } };
}
function decodeInput(raw) {
  if (raw === void 0 || raw === null) return { kind: "absent" };
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed === "null") return { kind: "absent" };
    try {
      return { kind: "value", value: JSON.parse(trimmed) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { kind: "invalid", issue: schemaIssue(`malformed JSON: ${message}`) };
    }
  }
  return { kind: "value", value: raw };
}
function normalizeInput(raw) {
  const decoded = decodeInput(raw);
  if (decoded.kind === "absent") return { ok: true, value: null };
  if (decoded.kind === "invalid") return { ok: false, issue: decoded.issue };
  const document = decodeDocument(decoded.value);
  if (!document.ok) return document;
  return normalizeDocument(document.value);
}
function parse(raw) {
  const result = tryParse(raw);
  if (!result.ok) throw new ExpressionSetValidationError(result.issues);
  return result.doc;
}
function tryParse(raw) {
  const result = normalizeInput(raw);
  if (!result.ok) return { ok: false, issues: [result.issue] };
  return { ok: true, doc: result.value };
}
function validate(raw) {
  const result = tryParse(raw);
  return result.ok ? [] : result.issues;
}
function isValidExpressionSet(raw) {
  return tryParse(raw).ok;
}
function emptyExpressionSet() {
  const doc = parse({ version: EXPRESSION_SCHEMA_VERSION, entries: [] });
  if (doc === null) throw new ExpressionSetValidationError([]);
  return doc;
}
function toWireDocument(doc) {
  const entries = doc.entries.map((entry) => {
    const out2 = {
      key: entry.key,
      kind: entry.kind,
      source: entry.source
    };
    if (entry.description !== void 0 && entry.description !== "") {
      out2["description"] = entry.description;
    }
    if (entry.hidden) out2["hidden"] = true;
    if (entry.variants !== void 0 && Object.keys(entry.variants).length > 0) {
      out2["variants"] = { ...entry.variants };
    }
    return out2;
  });
  const out = { version: EXPRESSION_SCHEMA_VERSION, entries };
  if (doc.idleRules.length > 0) {
    out["idle_rules"] = doc.idleRules.map((rule) => {
      const then = { key: rule.then.key };
      if (rule.then.stance !== void 0 && rule.then.stance !== "") {
        then["stance"] = rule.then.stance;
      }
      return {
        when: {
          emotion: rule.when.emotion,
          op: rule.when.op,
          value: rule.when.value
        },
        then
      };
    });
  }
  return out;
}
function toWireShape(doc) {
  if (doc === null) return null;
  return toWireDocument(normalizeOrThrow(doc));
}
function serialize(doc) {
  if (doc === null) return "null";
  return JSON.stringify(toWireDocument(normalizeOrThrow(doc)));
}
function normalizeOrThrow(doc) {
  const result = normalizeInput(projectDoc(doc));
  if (!result.ok) throw new ExpressionSetValidationError([result.issue]);
  if (result.value === null) throw new ExpressionSetValidationError([]);
  return result.value;
}
function projectDoc(doc) {
  return {
    version: doc.version,
    entries: doc.entries,
    idle_rules: doc.idleRules
  };
}
function createEditorState(raw) {
  const doc = raw === void 0 ? emptyExpressionSet() : parse(raw) ?? emptyExpressionSet();
  return { doc, past: [], future: [] };
}
function canUndo(state) {
  return state.past.length > 0;
}
function canRedo(state) {
  return state.future.length > 0;
}
function cloneEntry(entry) {
  const clone = { key: entry.key, kind: entry.kind, source: entry.source };
  if (entry.description !== void 0) clone.description = entry.description;
  if (entry.hidden !== void 0) clone.hidden = entry.hidden;
  if (entry.variants !== void 0) clone.variants = { ...entry.variants };
  return clone;
}
function cloneRule(rule) {
  const clone = {
    when: { emotion: rule.when.emotion, op: rule.when.op, value: rule.when.value },
    then: { key: rule.then.key }
  };
  if (rule.then.stance !== void 0) clone.then.stance = rule.then.stance;
  return clone;
}
function cloneDoc(doc) {
  return {
    version: EXPRESSION_SCHEMA_VERSION,
    entries: doc.entries.map(cloneEntry),
    idleRules: doc.idleRules.map(cloneRule)
  };
}
function commit(state, next) {
  const result = normalizeInput(projectDoc(next));
  if (!result.ok) throw new ExpressionSetValidationError([result.issue]);
  if (result.value === null) throw new ExpressionSetValidationError([]);
  return { doc: result.value, past: [...state.past, state.doc], future: [] };
}
function editorIssue(code, message, path) {
  return new ExpressionSetValidationError([path === void 0 ? { code, message } : { code, message, path }]);
}
function addEntry(state, input) {
  const next = cloneDoc(state.doc);
  const entry = {
    key: input.key,
    kind: input.kind ?? ENTRY_KIND_EXPRESSION,
    source: isCoreExpressionKeyValue(input.key.trim()) ? ENTRY_SOURCE_CORE : ENTRY_SOURCE_CUSTOM
  };
  if (input.description !== void 0) entry.description = input.description;
  if (input.hidden) entry.hidden = true;
  if (input.variants !== void 0) entry.variants = { ...input.variants };
  next.entries.push(entry);
  return commit(state, next);
}
function removeEntry(state, key) {
  const index = state.doc.entries.findIndex((entry) => entry.key === key);
  if (index < 0) {
    throw editorIssue("expression_entry_unknown", `entry ${JSON.stringify(key)} does not exist`);
  }
  if (isCoreExpressionKeyValue(key)) {
    throw editorIssue(
      "expression_entry_locked",
      `core key ${JSON.stringify(key)} is locked present; hide it instead of removing it`
    );
  }
  const next = cloneDoc(state.doc);
  next.entries.splice(index, 1);
  return commit(state, next);
}
function setDescription(state, key, description) {
  const index = state.doc.entries.findIndex((entry2) => entry2.key === key);
  if (index < 0) {
    throw editorIssue("expression_entry_unknown", `entry ${JSON.stringify(key)} does not exist`);
  }
  const next = cloneDoc(state.doc);
  const entry = next.entries[index];
  if (entry === void 0) throw editorIssue("expression_entry_unknown", `entry ${JSON.stringify(key)} does not exist`);
  if (description === "") {
    delete entry.description;
  } else {
    entry.description = description;
  }
  return commit(state, next);
}
function toggleHidden(state, key) {
  const index = state.doc.entries.findIndex((entry2) => entry2.key === key);
  if (index < 0) {
    throw editorIssue("expression_entry_unknown", `entry ${JSON.stringify(key)} does not exist`);
  }
  const next = cloneDoc(state.doc);
  const entry = next.entries[index];
  if (entry === void 0) throw editorIssue("expression_entry_unknown", `entry ${JSON.stringify(key)} does not exist`);
  if (entry.hidden) {
    delete entry.hidden;
  } else {
    entry.hidden = true;
  }
  return commit(state, next);
}
function editIdleRule(state, index, rule) {
  if (!Number.isInteger(index) || index < 0 || index >= state.doc.idleRules.length) {
    throw editorIssue("expression_idle_rule_unknown", `idle_rules[${index}] does not exist`);
  }
  const next = cloneDoc(state.doc);
  next.idleRules[index] = cloneRule(rule);
  return commit(state, next);
}
function addIdleRule(state, rule) {
  const next = cloneDoc(state.doc);
  next.idleRules.push(cloneRule(rule));
  return commit(state, next);
}
function removeIdleRule(state, index) {
  if (!Number.isInteger(index) || index < 0 || index >= state.doc.idleRules.length) {
    throw editorIssue("expression_idle_rule_unknown", `idle_rules[${index}] does not exist`);
  }
  const next = cloneDoc(state.doc);
  next.idleRules.splice(index, 1);
  return commit(state, next);
}
function undo(state) {
  const previous = state.past[state.past.length - 1];
  if (previous === void 0) return state;
  return {
    doc: previous,
    past: state.past.slice(0, -1),
    future: [state.doc, ...state.future]
  };
}
function redo(state) {
  const next = state.future[0];
  if (next === void 0) return state;
  return {
    doc: next,
    past: [...state.past, state.doc],
    future: state.future.slice(1)
  };
}
function serializeEditor(state) {
  return serialize(state.doc);
}
function visibleExpressionKeys(doc) {
  return doc.entries.filter((entry) => entry.kind === ENTRY_KIND_EXPRESSION && !entry.hidden).map((entry) => entry.key);
}
function visibleStanceKeys(doc) {
  return doc.entries.filter((entry) => entry.kind === ENTRY_KIND_STANCE && !entry.hidden).map((entry) => entry.key);
}
function idleRuleValueBounds(emotion) {
  return emotion === IDLE_SIGNAL_MISSING ? { min: 0, max: 1 } : { min: 0, max: 10 };
}
function idleRule(input) {
  if (!IDLE_RULE_EMOTIONS.includes(input.emotion)) {
    throw editorIssue(
      "expression_idle_rule",
      `when.emotion ${JSON.stringify(input.emotion)} is not an Ekman8 emotion`,
      "when.emotion"
    );
  }
  if (input.op !== RULE_OP_GTE && input.op !== RULE_OP_LTE) {
    throw editorIssue(
      "expression_idle_rule",
      `when.op must be ${JSON.stringify(RULE_OP_GTE)} or ${JSON.stringify(RULE_OP_LTE)} (got ${JSON.stringify(input.op)})`,
      "when.op"
    );
  }
  const bounds = idleRuleValueBounds(input.emotion);
  if (!Number.isFinite(input.value) || input.value < bounds.min || input.value > bounds.max) {
    const range = input.emotion === IDLE_SIGNAL_MISSING ? `[0,1] for the ${JSON.stringify(IDLE_SIGNAL_MISSING)} signal` : "[0,10]";
    throw editorIssue(
      "expression_idle_rule",
      `when.value must be within ${range} (got ${formatNumber(input.value)})`,
      "when.value"
    );
  }
  if (input.key.trim() === "") {
    throw editorIssue("expression_idle_rule", "then.key is required", "then.key");
  }
  const rule = {
    when: {
      emotion: input.emotion,
      op: input.op,
      value: input.value
    },
    then: { key: input.key.trim() }
  };
  if (input.stance !== void 0 && input.stance.trim() !== "") {
    rule.then.stance = input.stance.trim();
  }
  return rule;
}

// src/gating.ts
var GATING_TEXT_MAX_LENGTH = 280;
var OTHER_PARTNER_PHRASES = [
  /\banother partner\b/iu,
  /\bother partners?\b/iu,
  /\bother (?:users?|people|persons?)\b/iu,
  /\bsomeone else\b/iu,
  /\banyone else\b/iu,
  /\byour other (?:girlfriend|boyfriend|partner|lover|husband|wife|user)\b/iu,
  /\b(?:previous|former) partner\b/iu,
  /\bex[- ](?:girlfriend|boyfriend|partner)\b/iu
];
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function namePattern(name) {
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])(${escapeRegExp(name)})(?:$|[^\\p{L}\\p{N}])`, "iu");
}
function lintGatingText(text, options = {}) {
  const maxLength = options.maxLength ?? GATING_TEXT_MAX_LENGTH;
  const length = Array.from(text).length;
  const issues = [];
  if (length > maxLength) {
    issues.push({
      code: "gating_text_too_long",
      severity: "error",
      message: `gating text is ${length} characters; the author budget is ${maxLength}`
    });
  }
  const matches = [];
  for (const phrase of OTHER_PARTNER_PHRASES) {
    const match = phrase.exec(text);
    if (match?.[0] !== void 0) matches.push(match[0]);
  }
  for (const name of options.partners ?? []) {
    const candidate = name.trim();
    if (Array.from(candidate).length < 3) continue;
    const match = namePattern(candidate).exec(text);
    if (match?.[1] !== void 0) matches.push(match[1]);
  }
  if (matches.length > 0) {
    const unique = Array.from(new Set(matches));
    issues.push({
      code: "gating_text_mentions_another_partner",
      severity: "warning",
      message: "gating text appears to reference another partner; the availability block is rendered per partner, so this reads as if it were about someone else",
      match: unique.join(", ")
    });
  }
  return {
    ok: !issues.some((issue) => issue.severity === "error"),
    length,
    issues
  };
}
function gatingTextIsAuthorable(text, options = {}) {
  return lintGatingText(text, options).ok;
}

exports.AvatarClientError = AvatarClientError;
exports.CORE_EXPRESSION_KEYS = CORE_EXPRESSION_KEYS;
exports.EKMAN8_NAMES = EKMAN8_NAMES;
exports.ENTRY_KIND_EXPRESSION = ENTRY_KIND_EXPRESSION;
exports.ENTRY_KIND_STANCE = ENTRY_KIND_STANCE;
exports.ENTRY_SOURCE_CORE = ENTRY_SOURCE_CORE;
exports.ENTRY_SOURCE_CUSTOM = ENTRY_SOURCE_CUSTOM;
exports.EXPRESSION_KEY_PATTERN = EXPRESSION_KEY_PATTERN;
exports.EXPRESSION_KEY_PATTERN_SOURCE = EXPRESSION_KEY_PATTERN_SOURCE;
exports.EXPRESSION_SCHEMA_VERSION = EXPRESSION_SCHEMA_VERSION;
exports.ExpressionSetValidationError = ExpressionSetValidationError;
exports.GATING_TEXT_MAX_LENGTH = GATING_TEXT_MAX_LENGTH;
exports.IDLE_RULE_EMOTIONS = IDLE_RULE_EMOTIONS;
exports.IDLE_SIGNAL_MISSING = IDLE_SIGNAL_MISSING;
exports.LEGACY_NEUTRAL_ALIAS = LEGACY_NEUTRAL_ALIAS;
exports.MAX_EXPRESSION_ENTRIES = MAX_EXPRESSION_ENTRIES;
exports.MAX_IDLE_RULES = MAX_IDLE_RULES;
exports.NEUTRAL_KEY = NEUTRAL_KEY;
exports.REJECT_REASON_CODES = REJECT_REASON_CODES;
exports.RULE_OPS = RULE_OPS;
exports.RULE_OP_GTE = RULE_OP_GTE;
exports.RULE_OP_LTE = RULE_OP_LTE;
exports.addEntry = addEntry;
exports.addIdleRule = addIdleRule;
exports.canRedo = canRedo;
exports.canUndo = canUndo;
exports.createAvatarClient = createAvatarClient;
exports.createEditorState = createEditorState;
exports.createFetchTransport = createFetchTransport;
exports.editIdleRule = editIdleRule;
exports.emptyExpressionSet = emptyExpressionSet;
exports.gatingTextIsAuthorable = gatingTextIsAuthorable;
exports.idleRule = idleRule;
exports.idleRuleValueBounds = idleRuleValueBounds;
exports.isAvatarClientError = isAvatarClientError;
exports.isCoreExpressionKey = isCoreExpressionKey;
exports.isValidExpressionSet = isValidExpressionSet;
exports.isWireRecord = isWireRecord;
exports.joinPath = joinPath;
exports.lintGatingText = lintGatingText;
exports.mapAppearance = mapAppearance;
exports.mapAsset = mapAsset;
exports.mapBundleInstallResult = mapBundleInstallResult;
exports.mapDeleteResult = mapDeleteResult;
exports.mapEntityExpressionSet = mapEntityExpressionSet;
exports.mapEntityState = mapEntityState;
exports.mapImportFileResult = mapImportFileResult;
exports.mapImportResult = mapImportResult;
exports.mapLibraryItem = mapLibraryItem;
exports.mapManifest = mapManifest;
exports.mapManifestAsset = mapManifestAsset;
exports.mapRelationship = mapRelationship;
exports.parse = parse;
exports.parseJsonColumn = parseJsonColumn;
exports.parseKeySubset = parseKeySubset;
exports.readArray = readArray;
exports.readBoolean = readBoolean;
exports.readNullableNumber = readNullableNumber;
exports.readNullableString = readNullableString;
exports.readNumber = readNumber;
exports.readNumberMap = readNumberMap;
exports.readRecord = readRecord;
exports.readString = readString;
exports.readStringArray = readStringArray;
exports.redo = redo;
exports.removeEntry = removeEntry;
exports.removeIdleRule = removeIdleRule;
exports.serialize = serialize;
exports.serializeEditor = serializeEditor;
exports.setDescription = setDescription;
exports.toWireShape = toWireShape;
exports.toggleHidden = toggleHidden;
exports.tryParse = tryParse;
exports.undo = undo;
exports.validate = validate;
exports.visibleExpressionKeys = visibleExpressionKeys;
exports.visibleStanceKeys = visibleStanceKeys;
//# sourceMappingURL=index.cjs.map
//# sourceMappingURL=index.cjs.map