// src/texture.ts
var TEXTURE_QUALITY_VALUES = [
  "auto",
  "high",
  "medium",
  "low"
];
var DEFAULT_TEXTURE_QUALITY = "auto";
var TEXTURE_QUALITY_CAPS = {
  high: 2048,
  medium: 1024,
  low: 512
};
var TEXTURE_QUALITY_FLOOR_CAP = 256;
var TEXTURE_QUALITY_CAP_STEPS = [
  TEXTURE_QUALITY_CAPS.high,
  TEXTURE_QUALITY_CAPS.medium,
  TEXTURE_QUALITY_CAPS.low,
  TEXTURE_QUALITY_FLOOR_CAP
];
var TEXTURE_MIB = 1024 * 1024;
var TEXTURE_BUDGET_BYTES_PER_GIB = 128 * TEXTURE_MIB;
var TEXTURE_BUDGET_MIN_BYTES = 256 * TEXTURE_MIB;
var TEXTURE_BUDGET_MAX_BYTES = 768 * TEXTURE_MIB;
var TEXTURE_BUDGET_DEFAULT_BYTES = 384 * TEXTURE_MIB;
var STAGE_HOST_EVENT_TYPE = {
  TEXTURE_QUALITY: "texture_quality"
};
function isTextureQuality(value) {
  return typeof value === "string" && TEXTURE_QUALITY_VALUES.includes(value);
}
function parseTextureQuality(value) {
  if (value === void 0 || value === null) {
    return { quality: DEFAULT_TEXTURE_QUALITY, valid: true, warning: null };
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (isTextureQuality(normalized)) {
      return { quality: normalized, valid: true, warning: null };
    }
  }
  return {
    quality: DEFAULT_TEXTURE_QUALITY,
    valid: false,
    warning: `unknown textureQuality ${JSON.stringify(value)}; using "${DEFAULT_TEXTURE_QUALITY}"`
  };
}
function parseTextureBudgetBytes(value) {
  if (value === void 0 || value === null) {
    return { budgetBytes: null, valid: true, warning: null };
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return { budgetBytes: Math.max(1, Math.floor(value)), valid: true, warning: null };
  }
  return {
    budgetBytes: null,
    valid: false,
    warning: `invalid textureBudgetBytes ${JSON.stringify(value)}; using the device budget`
  };
}
function deviceTextureBudgetBytes(navigatorLike) {
  const nav = navigatorLike === void 0 ? globalThis.navigator : navigatorLike;
  const memory = nav?.deviceMemory;
  if (typeof memory === "number" && Number.isFinite(memory) && memory > 0) {
    const raw = Math.round(memory * TEXTURE_BUDGET_BYTES_PER_GIB);
    return Math.min(TEXTURE_BUDGET_MAX_BYTES, Math.max(TEXTURE_BUDGET_MIN_BYTES, raw));
  }
  return TEXTURE_BUDGET_DEFAULT_BYTES;
}
function resolveTextureBudgetBytes(documentBudget, navigatorLike) {
  const parsed = parseTextureBudgetBytes(documentBudget);
  if (parsed.budgetBytes !== null) {
    return { budgetBytes: parsed.budgetBytes, source: "document", warning: null };
  }
  const budget = deviceTextureBudgetBytes(navigatorLike);
  const nav = navigatorLike === void 0 ? globalThis.navigator : navigatorLike;
  const hasDevice = typeof nav?.deviceMemory === "number" && Number.isFinite(nav.deviceMemory) && nav.deviceMemory > 0;
  return {
    budgetBytes: budget,
    source: hasDevice ? "device" : "default",
    warning: parsed.warning
  };
}
function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return new Uint8Array(input);
}
function readU16BE(bytes, offset) {
  return (bytes[offset] ?? 0) << 8 | (bytes[offset + 1] ?? 0);
}
function readU32BE(bytes, offset) {
  return (bytes[offset] ?? 0) * 16777216 + ((bytes[offset + 1] ?? 0) << 16 | (bytes[offset + 2] ?? 0) << 8 | (bytes[offset + 3] ?? 0));
}
function readU32LE(bytes, offset) {
  return (bytes[offset] ?? 0) | (bytes[offset + 1] ?? 0) << 8 | (bytes[offset + 2] ?? 0) << 16 | (bytes[offset + 3] ?? 0) << 24;
}
function isPng(bytes) {
  return bytes.length >= 24 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10 && bytes[12] === 73 && bytes[13] === 72 && bytes[14] === 68 && bytes[15] === 82;
}
function pngDimensions(input) {
  const bytes = toBytes(input);
  if (!isPng(bytes)) return null;
  const width = readU32BE(bytes, 16);
  const height = readU32BE(bytes, 20);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}
function jpegDimensions(bytes) {
  if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216) return null;
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 255) {
      offset += 1;
      continue;
    }
    let marker = bytes[offset + 1] ?? 0;
    offset += 2;
    while (marker === 255) {
      marker = bytes[offset] ?? 0;
      offset += 1;
    }
    if (marker === 216 || marker === 217 || marker >= 208 && marker <= 215) continue;
    if (offset + 2 > bytes.length) return null;
    const length = readU16BE(bytes, offset);
    if (length < 2 || offset + length > bytes.length) return null;
    const isSof = marker >= 192 && marker <= 195 || marker >= 197 && marker <= 199 || marker >= 201 && marker <= 203 || marker >= 205 && marker <= 207;
    if (isSof && offset + 7 <= bytes.length) {
      const height = readU16BE(bytes, offset + 3);
      const width = readU16BE(bytes, offset + 5);
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    offset += length;
  }
  return null;
}
function webpDimensions(bytes) {
  if (bytes.length < 30 || bytes[0] !== 82 || bytes[1] !== 73 || bytes[2] !== 70 || bytes[3] !== 70 || bytes[8] !== 87 || bytes[9] !== 69 || bytes[10] !== 66 || bytes[11] !== 80) {
    return null;
  }
  const chunk = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0);
  if (chunk === "VP8X") {
    const width = 1 + ((bytes[24] ?? 0) | (bytes[25] ?? 0) << 8 | (bytes[26] ?? 0) << 16);
    const height = 1 + ((bytes[27] ?? 0) | (bytes[28] ?? 0) << 8 | (bytes[29] ?? 0) << 16);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8 " && bytes.length >= 30) {
    if (bytes[23] !== 157 || bytes[24] !== 1 || bytes[25] !== 42) return null;
    const width = (bytes[26] ?? 0) | (bytes[27] ?? 0) << 8;
    const height = (bytes[28] ?? 0) | (bytes[29] ?? 0) << 8;
    const w = width & 16383;
    const h = height & 16383;
    return w > 0 && h > 0 ? { width: w, height: h } : null;
  }
  if (chunk === "VP8L" && bytes.length >= 25) {
    if (bytes[20] !== 47) return null;
    const bits = readU32LE(bytes, 21);
    const width = (bits & 16383) + 1;
    const height = (bits >> 14 & 16383) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}
function gifDimensions(bytes) {
  if (bytes.length < 10 || bytes[0] !== 71 || bytes[1] !== 73 || bytes[2] !== 70 || bytes[3] !== 56) {
    return null;
  }
  const width = (bytes[6] ?? 0) | (bytes[7] ?? 0) << 8;
  const height = (bytes[8] ?? 0) | (bytes[9] ?? 0) << 8;
  return width > 0 && height > 0 ? { width, height } : null;
}
function imageDimensions(input) {
  const bytes = toBytes(input);
  return pngDimensions(bytes) ?? jpegDimensions(bytes) ?? webpDimensions(bytes) ?? gifDimensions(bytes);
}
function mimeFromBytes(bytes) {
  if (isPng(bytes)) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
    return "image/jpeg";
  }
  if (bytes.length >= 12 && bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70 && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80) {
    return "image/webp";
  }
  return "image/png";
}
function decodeBase64(text) {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}
function dataUriBytes(uri) {
  if (!uri.startsWith("data:")) return null;
  const comma = uri.indexOf(",");
  if (comma < 0) return null;
  const header = uri.slice(0, comma);
  const payload = uri.slice(comma + 1);
  const mime = header.slice(5).split(";")[0] || "image/png";
  if (header.toLowerCase().includes(";base64")) {
    const bytes = decodeBase64(payload);
    return bytes ? { bytes, mimeType: mime } : null;
  }
  try {
    return { bytes: new TextEncoder().encode(decodeURIComponent(payload)), mimeType: mime };
  } catch {
    return null;
  }
}
function asNonNegativeInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}
function parseGlbTextureImages(input) {
  const bytes = toBytes(input);
  if (bytes.length < 20 || bytes[0] !== 103 || bytes[1] !== 108 || bytes[2] !== 84 || bytes[3] !== 70) {
    return [];
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(4, true);
  if (version !== 2) return [];
  const totalLength = Math.min(bytes.length, view.getUint32(8, true));
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset + 8 <= totalLength) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    offset += 8;
    if (offset + chunkLength > bytes.length) return [];
    const chunk = bytes.subarray(offset, offset + chunkLength);
    offset += chunkLength;
    if (chunkType === 1313821514 && json === null) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(chunk));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          json = parsed;
        } else {
          return [];
        }
      } catch {
        return [];
      }
    } else if (chunkType === 5130562 && bin === null) {
      bin = chunk;
    }
  }
  if (!json) return [];
  const images = Array.isArray(json.images) ? json.images : [];
  if (images.length === 0) return [];
  const textures = Array.isArray(json.textures) ? json.textures : [];
  const bufferViews = Array.isArray(json.bufferViews) ? json.bufferViews : [];
  const imageBytes = (imageIndex) => {
    const image = images[imageIndex];
    if (!image) return null;
    const bvIndex = asNonNegativeInt(image.bufferView);
    if (bvIndex !== null) {
      const bv = bufferViews[bvIndex];
      if (!bv || !bin) return null;
      if (bv.buffer !== void 0 && bv.buffer !== 0) return null;
      const byteOffset = asNonNegativeInt(bv.byteOffset) ?? 0;
      const byteLength = asNonNegativeInt(bv.byteLength) ?? 0;
      if (byteLength <= 0 || byteOffset + byteLength > bin.length) return null;
      const data = bin.subarray(byteOffset, byteOffset + byteLength);
      return {
        bytes: data,
        mimeType: typeof image.mimeType === "string" && image.mimeType.trim() !== "" ? image.mimeType.trim() : mimeFromBytes(data)
      };
    }
    if (typeof image.uri === "string") {
      return dataUriBytes(image.uri);
    }
    return null;
  };
  const referenced = /* @__PURE__ */ new Map();
  if (textures.length > 0) {
    for (let textureIndex = 0; textureIndex < textures.length; textureIndex += 1) {
      const texture = textures[textureIndex];
      const sourceIndex = asNonNegativeInt(texture?.source);
      if (sourceIndex === null || !images[sourceIndex] || referenced.has(sourceIndex)) continue;
      const image = images[sourceIndex];
      const textureName = typeof texture?.name === "string" && texture.name.trim() !== "" ? texture.name : typeof image.name === "string" && image.name.trim() !== "" ? image.name : `texture_${sourceIndex}`;
      referenced.set(sourceIndex, { name: textureName, textureIndex });
    }
  }
  const info = [];
  for (let imageIndex = 0; imageIndex < images.length; imageIndex += 1) {
    const ref = referenced.get(imageIndex);
    if (textures.length > 0 && !ref) continue;
    const image = images[imageIndex];
    if (!image) continue;
    const raw = imageBytes(imageIndex);
    if (!raw) continue;
    const dims = imageDimensions(raw.bytes);
    if (!dims) continue;
    const name = ref?.name ?? (typeof image.name === "string" && image.name.trim() !== "" ? image.name : `texture_${imageIndex}`);
    const entry = {
      name,
      width: dims.width,
      height: dims.height,
      imageIndex,
      mimeType: typeof image.mimeType === "string" && image.mimeType.trim() !== "" ? image.mimeType.trim() : raw.mimeType
    };
    if (ref) entry.textureIndex = ref.textureIndex;
    info.push(entry);
  }
  return info;
}
function cappedTextureSize(width, height, cap) {
  if (typeof cap !== "number" || !Number.isFinite(cap) || cap <= 0 || width <= 0 || height <= 0) {
    return { width, height };
  }
  const capPixels = Math.max(1, Math.floor(cap));
  const longest = Math.max(width, height);
  if (longest <= capPixels) return { width, height };
  const scale = capPixels / longest;
  return {
    width: Math.max(1, Math.min(capPixels, Math.round(width * scale))),
    height: Math.max(1, Math.min(capPixels, Math.round(height * scale)))
  };
}
function textureMemoryBytes(width, height, cap) {
  const size = cappedTextureSize(width, height, cap);
  const base = size.width * size.height * 4;
  return Math.ceil(base * 4 / 3);
}
function estimateTextureBytes(textures, cap) {
  let total = 0;
  for (const texture of textures) {
    if (texture.width <= 0 || texture.height <= 0) continue;
    total += textureMemoryBytes(texture.width, texture.height, cap);
  }
  return total;
}
function countShrunkTextures(textures, cap) {
  let count = 0;
  for (const texture of textures) {
    if (Math.max(texture.width, texture.height) > cap) count += 1;
  }
  return count;
}
function planTextureQuality(textures, options = {}) {
  const quality = options.quality ?? DEFAULT_TEXTURE_QUALITY;
  const originalEstimatedBytes = estimateTextureBytes(textures);
  let cap;
  let reason;
  if (quality === "auto") {
    const budget = typeof options.budgetBytes === "number" && Number.isFinite(options.budgetBytes) && options.budgetBytes > 0 ? options.budgetBytes : TEXTURE_BUDGET_DEFAULT_BYTES;
    let chosen = null;
    for (const candidate of [
      TEXTURE_QUALITY_CAPS.high,
      TEXTURE_QUALITY_CAPS.medium,
      TEXTURE_QUALITY_CAPS.low
    ]) {
      if (estimateTextureBytes(textures, candidate) <= budget) {
        chosen = candidate;
        break;
      }
    }
    cap = chosen ?? TEXTURE_QUALITY_CAPS.low;
    reason = "auto";
  } else {
    cap = TEXTURE_QUALITY_CAPS[quality];
    reason = "level";
  }
  return {
    quality,
    cap,
    shrunk: countShrunkTextures(textures, cap),
    estimatedBytes: estimateTextureBytes(textures, cap),
    originalEstimatedBytes,
    reason
  };
}
function nextTextureCap(cap) {
  for (const candidate of TEXTURE_QUALITY_CAP_STEPS) {
    if (candidate < cap) return candidate;
  }
  return null;
}
function buildTextureQualityNotice(textures, quality, cap, reason) {
  return {
    quality,
    cap,
    shrunk: countShrunkTextures(textures, cap),
    estimated_bytes: estimateTextureBytes(textures, cap),
    reason
  };
}
var MEMORY_ERROR_PATTERNS = [
  /out[\s_-]*of[\s_-]*memory/i,
  /memory[\s_-]*exhaust/i,
  /\boom\b/i,
  /insufficient\s+(?:graphics|gpu|video|texture|device|system)\s+memory/i,
  /(?:graphics|gpu|video|texture|device)\s+memory\s+(?:is\s+)?(?:low|full|exhausted|insufficient)/i,
  /allocation\s+failed/i,
  /failed\s+to\s+allocate/i,
  /could\s+not\s+allocate/i,
  /context[\s_-]*lost/i,
  /webglcontextlost/i,
  /CONTEXT_LOST_WEBGL/i,
  /WEBGL_lose_context/i,
  /OutOfMemoryError/i,
  /tex(?:Image)?2D/i
];
function errorTexts(error, depth = 0) {
  if (depth > 6 || error === void 0 || error === null) return [];
  const texts = [];
  if (typeof error === "string") {
    texts.push(error);
    return texts;
  }
  if (typeof error === "object") {
    const record = error;
    if (typeof record.name === "string") texts.push(record.name);
    if (typeof record.message === "string") texts.push(record.message);
    if (typeof record.code === "string") texts.push(record.code);
    if (typeof record.code === "number") {
      if (record.code === 1285 || record.code === 37442) texts.push("OUT_OF_MEMORY");
    }
    if (record.cause !== void 0) texts.push(...errorTexts(record.cause, depth + 1));
    if (record.error !== void 0 && record.error !== error) {
      texts.push(...errorTexts(record.error, depth + 1));
    }
  }
  return texts;
}
function isGraphicsMemoryError(error) {
  const texts = errorTexts(error);
  if (texts.length === 0) return false;
  const name = typeof error === "object" && error !== null ? error.name : "";
  if (name === "OutOfMemoryError") return true;
  for (const text of texts) {
    for (const pattern of MEMORY_ERROR_PATTERNS) {
      if (pattern.test(text)) return true;
    }
  }
  return false;
}
function textureErrorText(error) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  const texts = errorTexts(error);
  return texts.length > 0 ? texts.join(": ") : String(error);
}

export { DEFAULT_TEXTURE_QUALITY, STAGE_HOST_EVENT_TYPE, TEXTURE_BUDGET_BYTES_PER_GIB, TEXTURE_BUDGET_DEFAULT_BYTES, TEXTURE_BUDGET_MAX_BYTES, TEXTURE_BUDGET_MIN_BYTES, TEXTURE_MIB, TEXTURE_QUALITY_CAPS, TEXTURE_QUALITY_CAP_STEPS, TEXTURE_QUALITY_FLOOR_CAP, TEXTURE_QUALITY_VALUES, buildTextureQualityNotice, cappedTextureSize, countShrunkTextures, deviceTextureBudgetBytes, estimateTextureBytes, imageDimensions, isGraphicsMemoryError, isTextureQuality, nextTextureCap, parseGlbTextureImages, parseTextureBudgetBytes, parseTextureQuality, planTextureQuality, pngDimensions, resolveTextureBudgetBytes, textureErrorText, textureMemoryBytes };
//# sourceMappingURL=chunk-P2LAYIJD.js.map
//# sourceMappingURL=chunk-P2LAYIJD.js.map