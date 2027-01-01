/**
 * AudioPlayer — the ONE choke point for every sound the app plays through
 * react-native-track-player (https://github.com/doublesymmetry/react-native-track-player).
 * Installation: npm install react-native-track-player
 *               npx pod-install (iOS)
 *
 * This module is the only `src/` file that hands track URLs to TrackPlayer
 * (`playbackState.ts` imports `State` only), so it is also the only place the
 * rule below has to hold. Keep it that way.
 *
 * ## Why file-based playback is MANDATORY (never a `data:` URI)
 *
 * TrackPlayer (v5 alpha, media3) serializes the track URL into the MediaSession
 * queue/metadata, so EVERY binder reply to a media controller carries that URL
 * verbatim. With `url: "data:audio/wav;base64,…"` that means carrying the ENTIRE
 * base64 sample — hundreds of KB — in every single reply.
 *
 * Owner-device evidence (Xiaomi garnet / 2312DRA50G, HyperOS 2.0.206.0,
 * Android 15). Activating the session makes SystemUI
 * (`ActiveAudioSessionManager`) and the Bluetooth AVRCP stack poll the session
 * controller in a tight loop. An adb capture on 2026-10-21 16:28:38–16:28:54
 * shows 49+ "Large Bundle" replies of 386–774 KB within ~500 ms. That overflows
 * SystemUI's ~1 MB async binder buffer → `DeadSystemException` → **SystemUI
 * crashes** (FATAL in `ActiveAudioSessionManager_export-api`) → keyguard
 * restarts over the app. The whole app then gets ON_STOP ~1.5 s after play, and
 * keyguard installs a 10 s user-activity timeout → screen sleeps → device
 * re-locks, in a loop. On bad days the crash loop wedged system_server until
 * the phone rebooted.
 *
 * A ~196 KB chat voice message survived (below the kill threshold), so chat
 * playback is NOT exempt from the mechanism — it simply carried fewer bytes.
 *
 * RULE (blunt): audio for TrackPlayer playback is ALWAYS written to filespace
 * and played from `file://…`, NEVER played from memory/base64. This is the same
 * principle as the chat image byte cache (`getCachedImageBytes`,
 * `src/services/engine/repositories/characters.ts`), which exists because
 * Fabric forced files for images; binder size forces files for audio.
 *
 * Consequences that must stay true:
 *  - `materializeTrackFile()` is the ONLY producer of a track URL.
 *  - A cache write FAILURE throws — never fall back to a `data:` URI, or the
 *    phone-crashing payload is silently re-armed.
 *  - The cache keeps the 8 newest files (one per message id, plus `preview`),
 *    so a long chat cannot grow it without bound.
 */
import { Platform } from 'react-native';
import TrackPlayer, {
  State,
  Capability,
  Track,
  PlaybackState,
} from 'react-native-track-player';
import type {
  IOSCategory,
  IOSCategoryMode,
  IOSCategoryOptions,
} from 'react-native-track-player';

import { parseBuffer } from 'music-metadata';
import { Buffer } from 'buffer';
import RNFS from 'react-native-fs';
import type { PlaybackInterruptionCause } from './playbackSignals';
import {
  beginCallAudioPlayback,
  endCallAudioPlayback,
  isCallAudioSessionActive,
  subscribeCallAudioInterrupted,
  type CallAudioInterruptedEvent,
} from './callAudioSession';
import { createLogger } from '../utils/logger';
import {
  audioExtensionFor,
  audioMimeFor,
  detectAudioFormat,
  getWavDurationSeconds,
} from '../utils/audioFormat';

const log = createLogger('[AudioPlayer]');

/**
 * What the loaded track IS, for the avatar lip-sync path (avatar 5-3).
 *
 * `drivesAvatar` is the app's mirror of desktop's `drivesAvatar` role: only the
 * entity's own TTS may move an avatar's mouth. The user's own voice notes are
 * played by the same single player, so the role must travel with the track —
 * the default is `false`, i.e. "never animate".
 */
export interface AudioPlaybackRole {
  /** The entity whose stage/model may read the mouth. */
  entityId?: string | null;
  /** True only for the entity's TTS (never a user recording / preview). */
  drivesAvatar?: boolean;
}

/** Why a playback event was emitted. */
export type AudioPlaybackReason =
  | 'loaded'
  | 'playing'
  | 'paused'
  | 'ended'
  | 'error'
  | 'stopped';

/**
 * One playback notification. `loaded` carries the bytes (so the lip-sync tap
 * can decode them before playback starts); `state` events drive the speaking
 * window and every stuck-mouth exit.
 */
export interface AudioPlaybackEvent {
  kind: 'loaded' | 'state';
  playing: boolean;
  reason: AudioPlaybackReason;
  messageId: string | null;
  entityId: string | null;
  drivesAvatar: boolean;
  durationSeconds: number;
  /** Host-clock ms. */
  at: number;
  /** Player position (seconds) at a stop, when captured before teardown. */
  positionSeconds?: number;
  /** Why a stopped track was stopped (cut cause); absent when not applicable. */
  cause?: PlaybackInterruptionCause;
  /** Present on `kind: 'loaded'` only. */
  base64?: string | null;
  mimeType?: string;
}

/** What the loaded track currently is (for a late lip-sync binding). */
export interface AudioPlaybackLoaded {
  base64: string;
  mimeType: string;
  entityId: string | null;
  drivesAvatar: boolean;
}

/** The playback source `lipSyncApp` binds to (structurally typed for tests). */
export interface AudioPlaybackSource {
  subscribePlayback(listener: (event: AudioPlaybackEvent) => void): () => void;
  getLoadedAudio?(): AudioPlaybackLoaded | null;
}

/**
 * RNTP's wire event names, pinned as literals so this module never depends on
 * the `Event` enum being present in a partial jest mock. The values are the
 * installed package's `Event.PlaybackState` / `PlaybackError` /
 * `PlaybackQueueEnded` string values.
 */
const PLAYER_EVENT = Object.freeze({
  STATE: 'playback-state',
  ERROR: 'playback-error',
  QUEUE_ENDED: 'playback-queue-ended',
});

/**
 * Cache directory for playable audio files (see the file header). Lives under
 * the OS cache root so the system may also reclaim it under storage pressure;
 * our own prune keeps it small in normal use.
 */
const AUDIO_CACHE_DIR = `${RNFS.CachesDirectoryPath}/soulbits-audio`;

/** Newest files kept after each write: chat history replay + the preview slot. */
const AUDIO_CACHE_MAX_FILES = 8;

export class AudioPlayer {
  private isInitialized: boolean = false;
  private currentMessageId: string | null = null;
  /** Entity + role of the loaded track (avatar 5-3). */
  private entityId: string | null = null;
  private drivesAvatar: boolean = false;
  /** The loaded utterance's bytes, kept for the lip-sync tap (never played from memory). */
  private loadedBase64: string | null = null;
  private loadedMimeType: string = 'audio/wav';
  private durationSeconds: number = 0;
  /** Playback observers (lip sync). Module users subscribe once. */
  private playbackSubscribers = new Set<(event: AudioPlaybackEvent) => void>();
  /** RNTP event listeners are attached once, after `setupPlayer`. */
  private playerEventsAttached = false;
  /** Coalesces overlapping stop() calls into one stopped event. */
  private stopInFlight: Promise<void> | null = null;
  /**
   * Cause and position of a stop() in progress. A native RNTP Stopped/None
   * state can arrive while `TrackPlayer.stop()`/`reset()` await, before the
   * explicit stopped emit; it then carries this cause/position instead of
   * winning as a causeless stop. Only one stopped event is emitted per stop.
   */
  private pendingStop: {
    cause: PlaybackInterruptionCause;
    positionSeconds: number;
    emitted: boolean;
  } | null = null;
  /** Native focus-interruption subscription (2-6), attached after setupPlayer. */
  private focusSubscription: (() => void) | null = null;
  /** True while the native CallAudio module holds focus for our playback. */
  private playbackFocusHeld = false;
  /** True while a transient external focus loss has paused this playback. */
  private focusInterrupted = false;

  /**
   * Subscribe to playback notifications (avatar lip sync binds here, once).
   * Returns the unsubscribe function; never throws.
   */
  subscribePlayback(listener: (event: AudioPlaybackEvent) => void): () => void {
    if (typeof listener !== 'function') return () => {};
    this.playbackSubscribers.add(listener);
    return () => {
      this.playbackSubscribers.delete(listener);
    };
  }

  /**
   * The bytes + role of the loaded track, or `null`. Lets a stage that mounts
   * mid-utterance prime the lip-sync tap without re-reading the file.
   */
  getLoadedAudio(): AudioPlaybackLoaded | null {
    if (!this.loadedBase64) return null;
    return {
      base64: this.loadedBase64,
      mimeType: this.loadedMimeType,
      entityId: this.entityId,
      drivesAvatar: this.drivesAvatar,
    };
  }

  /** True while an external transient focus loss has this player parked. */
  isFocusInterrupted(): boolean {
    return this.focusInterrupted;
  }

  /** Test/teardown seam: release the native focus listener and subscriptions. */
  dispose(): void {
    try {
      this.focusSubscription?.();
    } catch {
      // ignore
    }
    this.focusSubscription = null;
    this.playbackFocusHeld = false;
    this.focusInterrupted = false;
    this.playbackSubscribers.clear();
  }

  /**
   * Attach the RNTP transport events once, after the player exists.
   *
   * These are the ONLY reliable stuck-mouth guards when no screen is polling:
   * a FlatList unmount, a backgrounded bubble, an audio-focus interruption
   * (`paused` — see `playbackState.ts`), a decoder error, and the queue ending
   * all arrive here. `loading` / `ready` / `buffering` are transients and
   * deliberately DO NOT close the window.
   *
   * Guarded for partial jest mocks: the bridge is optional.
   */
  private attachPlayerEvents(): void {
    if (this.playerEventsAttached) return;
    const player = TrackPlayer as unknown as {
      addEventListener?: (event: string, listener: (payload: any) => void) => unknown;
    };
    if (typeof player.addEventListener !== 'function') return;
    this.playerEventsAttached = true;
    const safeAttach = (event: string, listener: (payload: any) => void): void => {
      try {
        player.addEventListener?.(event, listener);
      } catch (error) {
        log.debug(`could not subscribe to ${event}:`, error);
      }
    };
    safeAttach(PLAYER_EVENT.STATE, payload => this.handlePlayerState(payload?.state));
    safeAttach(PLAYER_EVENT.ERROR, () => {
      this.focusInterrupted = false;
      void this.releasePlaybackFocus();
      this.emitState(false, 'error');
    });
    safeAttach(PLAYER_EVENT.QUEUE_ENDED, () => {
      this.focusInterrupted = false;
      void this.releasePlaybackFocus();
      this.emitState(false, 'ended');
    });
  }

  /** Subscribe once to the native focus-owner notices (realtime-stage 2-6). */
  private attachFocusInterruptionListener(): void {
    if (this.focusSubscription) return;
    this.focusSubscription = subscribeCallAudioInterrupted(event => {
      this.handleFocusInterruption(event);
    });
  }

  /**
   * Native CallAudio focus-owner notice (2-6). Call mode is handled by the
   * call UI (cut + hold + CALL_INTERRUPTED); outside call mode this player
   * maps a transient loss to pause/gain-resume and a permanent loss to stop.
   */
  private handleFocusInterruption(event: CallAudioInterruptedEvent): void {
    if (isCallAudioSessionActive()) return;
    if (event.phase === 'began') {
      if (!this.playbackFocusHeld) return;
      if (event.willResume) {
        this.focusInterrupted = true;
        void this.pauseForFocusInterruption();
      } else {
        this.focusInterrupted = false;
        void this.stop('interruption');
      }
      return;
    }
    if (!this.playbackFocusHeld) {
      this.focusInterrupted = false;
      return;
    }
    const shouldResume = this.focusInterrupted && event.willResume;
    this.focusInterrupted = false;
    if (shouldResume) {
      void this.resumeForFocusGain();
    } else if (!event.willResume) {
      void this.stop('interruption');
    }
  }

  private async pauseForFocusInterruption(): Promise<void> {
    try {
      await TrackPlayer.pause();
      this.emitState(false, 'paused');
    } catch (error) {
      log.warn('Focus-loss pause failed:', error);
    }
  }

  private async resumeForFocusGain(): Promise<void> {
    if (!this.playbackFocusHeld) return;
    try {
      await TrackPlayer.play();
      this.emitState(true, 'playing');
    } catch (error) {
      log.warn('Focus-gain resume failed:', error);
    }
  }

  private async acquirePlaybackFocus(): Promise<void> {
    if (this.playbackFocusHeld) return;
    this.playbackFocusHeld = true;
    this.focusInterrupted = false;
    await beginCallAudioPlayback();
  }

  private async releasePlaybackFocus(): Promise<void> {
    if (!this.playbackFocusHeld) {
      this.focusInterrupted = false;
      return;
    }
    this.playbackFocusHeld = false;
    this.focusInterrupted = false;
    await endCallAudioPlayback();
  }

  /** Translate one RNTP playback state into the lip-sync window vocabulary. */
  private handlePlayerState(state: unknown): void {
    switch (state) {
      case State.Playing:
        this.emitState(true, 'playing');
        break;
      case State.Paused:
        // External audio-focus loss / iOS interruption. A user tap-pause also
        // lands here; either way the mouth closes (and a later `playing`
        // event re-opens it after any auto-resume).
        this.emitState(false, 'paused');
        break;
      case State.Ended:
        this.focusInterrupted = false;
        void this.releasePlaybackFocus();
        this.emitState(false, 'ended');
        break;
      case State.Stopped:
      case State.None:
        this.focusInterrupted = false;
        void this.releasePlaybackFocus();
        this.emitState(false, 'stopped');
        break;
      case State.Error:
        this.focusInterrupted = false;
        void this.releasePlaybackFocus();
        this.emitState(false, 'error');
        break;
      default:
        // loading / ready / buffering / connecting: still working on the
        // utterance; never treat them as an end (playbackState.ts explains why).
        break;
    }
  }

  /** Emit one notification to every subscriber; a bad listener cannot break playback. */
  private emitPlayback(event: AudioPlaybackEvent): void {
    for (const listener of [...this.playbackSubscribers]) {
      try {
        listener(event);
      } catch (error) {
        log.debug('playback listener failed:', error);
      }
    }
  }

  private captureTrackSnapshot(): {
    messageId: string | null;
    entityId: string | null;
    drivesAvatar: boolean;
    durationSeconds: number;
  } {
    return {
      messageId: this.currentMessageId,
      entityId: this.entityId,
      drivesAvatar: this.drivesAvatar,
      durationSeconds: this.durationSeconds,
    };
  }

  private emitStateFor(
    track: {
      messageId: string | null;
      entityId: string | null;
      drivesAvatar: boolean;
      durationSeconds: number;
    },
    playing: boolean,
    reason: AudioPlaybackReason,
    positionSeconds?: number,
    cause?: PlaybackInterruptionCause,
  ): void {
    this.emitPlayback({
      kind: 'state',
      playing,
      reason,
      messageId: track.messageId,
      entityId: track.entityId,
      drivesAvatar: track.drivesAvatar,
      durationSeconds: track.durationSeconds,
      at: Date.now(),
      ...(typeof positionSeconds === 'number' && Number.isFinite(positionSeconds)
        ? { positionSeconds }
        : {}),
      ...(cause ? { cause } : {}),
    });
  }

  /** Emit a transport state event for the currently loaded track. */
  private emitState(
    playing: boolean,
    reason: AudioPlaybackReason,
    positionSeconds?: number,
    cause?: PlaybackInterruptionCause,
  ): void {
    if (!playing && reason === 'stopped' && this.pendingStop) {
      if (this.pendingStop.emitted) return;
      this.pendingStop.emitted = true;
      const position =
        typeof positionSeconds === 'number' && Number.isFinite(positionSeconds)
          ? positionSeconds
          : this.pendingStop.positionSeconds;
      const effectiveCause = cause ?? this.pendingStop.cause;
      this.emitStateFor(
        this.captureTrackSnapshot(),
        playing,
        reason,
        position,
        effectiveCause,
      );
      return;
    }
    this.emitStateFor(this.captureTrackSnapshot(), playing, reason, positionSeconds, cause);
  }

  /** Player position (seconds), or 0 when unavailable. */
  private async readPositionSecondsSafe(): Promise<number> {
    const player = TrackPlayer as unknown as {
      getProgress?: () => Promise<{ position?: number }>;
    };
    if (typeof player.getProgress !== 'function') return 0;
    try {
      const progress = await player.getProgress();
      const position = progress?.position;
      return typeof position === 'number' && Number.isFinite(position)
        ? Math.max(0, position)
        : 0;
    } catch {
      return 0;
    }
  }

  /**
   * Announce the previous track as stopped before a new track takes the
   * player. The event carries the previous track's identity and its position
   * so the cut signal (2-5) reports the right message.
   */
  private async emitReplacedTrackStopped(
    previous: {
      messageId: string | null;
      entityId: string | null;
      drivesAvatar: boolean;
      durationSeconds: number;
    } | null,
    nextMessageId: string | null,
  ): Promise<void> {
    if (!previous || !previous.messageId) return;
    if (previous.messageId === nextMessageId) return;
    const positionSeconds = await this.readPositionSecondsSafe();
    this.emitStateFor(previous, false, 'stopped', positionSeconds, 'replaced');
  }

  /** Emit the `loaded` notification (bytes + role) after a track is queued. */
  private emitLoaded(): void {
    this.emitPlayback({
      kind: 'loaded',
      playing: false,
      reason: 'loaded',
      messageId: this.currentMessageId,
      entityId: this.entityId,
      drivesAvatar: this.drivesAvatar,
      durationSeconds: this.durationSeconds,
      at: Date.now(),
      base64: this.loadedBase64,
      mimeType: this.loadedMimeType,
    });
  }

  /**
   * Refresh the cached duration best-effort. The player resolves the container
   * asynchronously, so this runs after `add()` and never blocks playback.
   */
  private refreshDuration(): void {
    const player = TrackPlayer as unknown as {
      getProgress?: () => Promise<{ duration?: number }>;
    };
    if (typeof player.getProgress !== 'function') return;
    let pending: Promise<{ duration?: number }>;
    try {
      pending = player.getProgress();
    } catch {
      return;
    }
    pending
      .then(progress => {
        const duration = progress?.duration;
        if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
          this.durationSeconds = duration;
        }
      })
      .catch(() => {});
  }

  /**
   * Initialize the audio player
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) {
      return;
    }

    try {
      await TrackPlayer.setupPlayer({
        // 2-6: on Android CallAudioModule owns audio focus for every playback
        // (call mode AND chat/preview); the patched player never requests or
        // handles focus itself. iOS keeps RNTP's existing interruption path
        // (the iOS CallAudio observer is call-mode only).
        autoHandleInterruptions: Platform.OS !== 'android',
        // Shared iOS session shape for call mode (realtime-stage 2-1b, D330):
        // playAndRecord + speaker default + Bluetooth HFP (no A2DP, no
        // voiceChat). Set once here because TrackPlayer has no runtime
        // category setter and re-asserts this shape on every play/pause.
        // Type-only enum casts keep partial jest mocks (which do not export
        // the RNTP enums) working at runtime; the values are RNTP's exact
        // IOSCategory/IOSCategoryMode/IOSCategoryOptions string values.
        iosCategory: 'playAndRecord' as unknown as IOSCategory,
        iosCategoryMode: 'default' as unknown as IOSCategoryMode,
        iosCategoryOptions: [
          'defaultToSpeaker',
          'allowBluetooth',
        ] as unknown as IOSCategoryOptions[],
      });

      await TrackPlayer.updateOptions({
        capabilities: [
          Capability.Play,
          Capability.Pause,
          Capability.Stop,
        ],
        notificationCapabilities: [Capability.Play, Capability.Pause],
      });

      this.isInitialized = true;
      this.attachPlayerEvents();
      this.attachFocusInterruptionListener();
      log.info('Audio player initialized successfully');
    } catch (error) {
      log.error('Failed to initialize audio player:', error);
      throw error;
    }
  }

  /**
   * Play audio from base64 string.
   *
   * The bytes are written to the cache and played from `file://…` — see the
   * "Why file-based playback is MANDATORY" section in the file header. Never
   * build a `data:` URI here.
   */
  async playAudio(
    base64Audio: string,
    mimeType: string = 'audio/wav',
    messageId?: string,
    role?: AudioPlaybackRole,
  ): Promise<void> {
    const previous = this.captureTrackSnapshot();
    // Ownership follows the LAST requested track. Assigned BEFORE any await:
    // a session teardown landing between `initialize()`/the file write and the
    // old post-await assignment could otherwise observe the PREVIOUS owner and
    // stop a preview that had just started (owner device, 2026-10-21).
    this.currentMessageId = messageId ?? null;
    // Previews are never the entity's TTS: keep the mouth shut unless a caller
    // explicitly says otherwise (the chat path uses `loadAudioForMessage`).
    this.entityId = role?.entityId ?? null;
    this.drivesAvatar = role?.drivesAvatar === true;
    this.loadedBase64 = null;
    this.loadedMimeType = mimeType || 'audio/wav';
    this.durationSeconds = 0;

    try {
      if (!this.isInitialized) {
        await this.initialize();
      }

      // Filespace first: the TTS API may declare mp3 while returning WAV, so
      // the materializer sniffs the actual container and names the file after
      // it (the extension is what ExoPlayer's extractor picks up).
      const path = await this.materializeTrackFile(
        base64Audio,
        mimeType,
        messageId ?? 'preview',
      );

      await this.emitReplacedTrackStopped(previous, messageId ?? null);

      const track: Track = {
        id: `audio_${Date.now()}`,
        // NEVER use a data: URI here — see file header. A data: URL rides
        // inside every MediaSession binder reply and crashes SystemUI.
        url: `file://${path}`,
        title: 'Voice Message',
        artist: 'Soulbits',
      };

      await TrackPlayer.reset();
      await TrackPlayer.add(track);
      await this.acquirePlaybackFocus();
      try {
        await TrackPlayer.play();
      } catch (playError) {
        await this.releasePlaybackFocus();
        throw playError;
      }
      this.emitLoaded();
      this.emitState(true, 'playing');

      log.info(`Playing audio${messageId ? ` for message ${messageId}` : ''}`);
    } catch (error) {
      log.error('Failed to play audio:', error);
      throw error;
    }
  }

  /**
   * Load audio for a specific message (without playing).
   *
   * Same file-based rule as {@link playAudio}: the payload is materialized to
   * the cache under the message id (a stable name, so replay reuses the file)
   * and the track points at `file://…`. Never a `data:` URI.
   */
  async loadAudioForMessage(
    messageId: string,
    base64Audio: string,
    mimeType: string = 'audio/wav',
    role?: AudioPlaybackRole,
  ): Promise<void> {
    const previous = this.captureTrackSnapshot();
    // Ownership FIRST, before any await — see {@link playAudio}.
    this.currentMessageId = messageId;
    // The chat path is the only one that can drive an avatar: `drivesAvatar`
    // is true only when ChatBubble says this note is the entity's own TTS.
    this.entityId = role?.entityId ?? null;
    this.drivesAvatar = role?.drivesAvatar === true;
    this.loadedBase64 = base64Audio || null;
    this.loadedMimeType = mimeType || 'audio/wav';
    this.durationSeconds = 0;

    if (!this.isInitialized) {
      await this.initialize();
    }

    const path = await this.materializeTrackFile(base64Audio, mimeType, messageId);

    await this.emitReplacedTrackStopped(previous, messageId);

    const track: Track = {
      id: `audio_${Date.now()}`,
      // NEVER use a data: URI here — see file header.
      url: `file://${path}`,
      title: 'Voice Message',
      artist: 'Soulbits',
    };

    await TrackPlayer.reset();
    await TrackPlayer.add(track);

    // `loaded` precedes every `playing` event, so the lip-sync tap can decode
    // this utterance's bytes before the mouth has to move.
    this.emitLoaded();
    this.refreshDuration();

    log.info(`Loaded audio for message ${messageId}`);
  }

  /**
   * Write a base64 payload to the audio cache and return the absolute file
   * path handed to TrackPlayer.
   *
   * The bytes (not the declared mime) decide the extension: the TTS API says
   * mp3 but returns WAV, and a `.mp3` name over WAV bytes made ExoPlayer's
   * extractor guess wrong. `detectAudioFormat` is the same sniffer the duration
   * parser uses, so file naming and parsing can never disagree.
   *
   * `key` is the message id (or `'preview'` for config-screen samples),
   * sanitized to `[A-Za-z0-9_-]` so the file name is stable across a
   * load-then-play flow and cannot escape the cache directory. A deterministic
   * name means a rewrite of identical bytes is cheap and harmless.
   *
   * Throws when the write fails: the caller surfaces a playback error. There is
   * deliberately NO `data:` fallback (see the file header).
   */
  private async materializeTrackFile(
    base64Audio: string,
    mimeType: string,
    key: string,
  ): Promise<string> {
    const sniffedFormat = detectAudioFormat(base64Audio);
    const extension = AudioPlayer.extensionFor(sniffedFormat, mimeType);
    const safeKey = AudioPlayer.sanitizeFileKey(key);
    const path = `${AUDIO_CACHE_DIR}/${safeKey}.${extension}`;

    try {
      if (!(await RNFS.exists(AUDIO_CACHE_DIR))) {
        await RNFS.mkdir(AUDIO_CACHE_DIR);
      }
      await RNFS.writeFile(path, base64Audio, 'base64');
    } catch (error) {
      // No data: URI fallback on purpose — that would re-arm the SystemUI
      // binder overflow this whole module exists to avoid.
      log.error(
        `Failed to write audio for ${safeKey} to the cache — refusing to fall back to a data: URI:`,
        error,
      );
      throw error;
    }

    // Best effort: pruning must never break playback, so it is fire-and-forget
    // and every failure (including a missing native readDir) is swallowed.
    void AudioPlayer.pruneAudioCache().catch(() => {});

    return path;
  }

  /** Extension for a sniffed format, else the declared mime, else `wav`. */
  private static extensionFor(
    sniffedFormat: ReturnType<typeof detectAudioFormat>,
    mimeType: string,
  ): string {
    if (sniffedFormat !== 'unknown') {
      return audioExtensionFor(sniffedFormat);
    }
    const declared = (mimeType || '').toLowerCase();
    if (declared.includes('mpeg') || declared.includes('mp3')) return 'mp3';
    if (declared.includes('ogg') || declared.includes('opus')) return 'ogg';
    if (declared.includes('flac')) return 'flac';
    // `audio/wav`, `audio/x-wav`, empty or anything else: WAV is the TTS
    // service's de-facto default, and a wrong-but-known extension is still
    // sniffed correctly by ExoPlayer from the bytes.
    return 'wav';
  }

  /** Collapse anything outside `[A-Za-z0-9_-]` so a message id is a safe name. */
  private static sanitizeFileKey(key: string): string {
    const sanitized = (key || '').replace(/[^A-Za-z0-9_-]/g, '_');
    return sanitized.length > 0 ? sanitized : 'preview';
  }

  /**
   * Keep only the {@link AUDIO_CACHE_MAX_FILES} newest cache files.
   *
   * Called fire-and-forget after every successful write; the caller wraps the
   * promise in `.catch(() => {})`. Entries without a usable `mtime` sort last
   * (i.e. are pruned first) and a mock/partial FS that omits `isFile` is
   * treated as a file list rather than crashing playback.
   */
  private static async pruneAudioCache(): Promise<void> {
    const entries = await RNFS.readDir(AUDIO_CACHE_DIR);
    const files = (entries || []).filter(entry =>
      typeof entry.isFile === 'function' ? entry.isFile() : true,
    );
    if (files.length <= AUDIO_CACHE_MAX_FILES) return;

    const mtimeMs = (entry: { mtime?: Date | string | number }): number => {
      if (entry.mtime == null) return 0;
      const value =
        entry.mtime instanceof Date
          ? entry.mtime.getTime()
          : new Date(entry.mtime).getTime();
      return Number.isFinite(value) ? value : 0;
    };

    const stale = [...files]
      .sort((a, b) => mtimeMs(b) - mtimeMs(a))
      .slice(AUDIO_CACHE_MAX_FILES);

    await Promise.all(stale.map(entry => RNFS.unlink(entry.path).catch(() => {})));
  }

  /**
   * Check if a specific message's audio is currently loaded
   */
  isMessageLoaded(messageId: string): boolean {
    return this.currentMessageId === messageId;
  }

  /**
   * Get the currently loaded message ID
   */
  getCurrentMessageId(): string | null {
    return this.currentMessageId;
  }

  /**
   * Pause playback
   */
  async pause(): Promise<void> {
    await TrackPlayer.pause();
    this.emitState(false, 'paused');
    await this.releasePlaybackFocus();
  }

  /**
   * Resume playback. While a transient external focus loss holds the module's
   * focus the native gain notice resumes the track; a tap-resume during that
   * window is ignored instead of playing over the interruption.
   */
  async resume(): Promise<void> {
    if (this.focusInterrupted) return;
    await this.acquirePlaybackFocus();
    try {
      await TrackPlayer.play();
    } catch (error) {
      await this.releasePlaybackFocus();
      throw error;
    }
    this.emitState(true, 'playing');
  }

  /**
   * Full stop: halt playback AND empty the queue. Panels call this when they
   * own the player; session teardown must use {@link stopSessionAudio} so a
   * config-screen preview is never killed by a chat teardown.
   */
  async stop(cause: PlaybackInterruptionCause = 'other'): Promise<void> {
    if (this.stopInFlight) return this.stopInFlight;
    const run = (async () => {
      // Capture the player's position BEFORE stopping/resetting the queue:
      // RNTP reports zero once the queue is cleared, while the cut signal
      // needs how far the reply got (2-5; zero is a valid position).
      const positionSeconds = await this.readPositionSecondsSafe();
      const pending = { cause, positionSeconds, emitted: false };
      this.pendingStop = pending;
      try {
        await TrackPlayer.stop();
        await TrackPlayer.reset();
        this.focusInterrupted = false;
        await this.releasePlaybackFocus();
        this.emitState(false, 'stopped', positionSeconds, cause);
        // Clear the current message ID when stopping
        this.currentMessageId = null;
        this.entityId = null;
        this.drivesAvatar = false;
        this.loadedBase64 = null;
        this.durationSeconds = 0;
      } finally {
        if (this.pendingStop === pending) this.pendingStop = null;
      }
    })();
    this.stopInFlight = run;
    try {
      await run;
    } finally {
      if (this.stopInFlight === run) this.stopInFlight = null;
    }
  }

  /**
   * Stop playback ONLY when the loaded track belongs to a chat message (a voice
   * message). Config-screen previews (TTS test panel, voice clone/design) share
   * this singleton but load their track WITHOUT a message id.
   *
   * Why: androidx ProcessLifecycleOwner ON_STOP tears every entity session down
   * (deliberate — battery), and that teardown used to call `stop()`
   * unconditionally. On the owner device (2026-10-21) it fired ~2.3 s into a
   * TTS preview, resetting the queue under a panel that still thought a sample
   * was loaded, so the player looked dead until a full remount.
   *
   * Silent no-op when TrackPlayer was never set up (the chat never played
   * audio): this removes the recurring 'player_not_initialized' WARN the old
   * unconditional call produced on every chat exit.
   */
  async stopSessionAudio(
    cause: PlaybackInterruptionCause = 'other',
  ): Promise<void> {
    if (!this.isInitialized) return;
    if (this.currentMessageId === null) return;
    await this.stop(cause);
  }

  /**
   * Get current playback state
   * In v5, this returns PlaybackState which contains the State as a string
   */
  async getPlaybackState(): Promise<PlaybackState> {
    return await TrackPlayer.getPlaybackState();
  }

  /**
   * Get current playback state enum value
   * Helper method to get just the State (e.g., State.Playing, State.Paused)
   */
  async getState(): Promise<State> {
    const playbackState = await TrackPlayer.getPlaybackState();
    return playbackState.state;
  }

  /**
   * Check if currently playing
   */
  async isPlaying(): Promise<boolean> {
    const state = await this.getState();
    return state === State.Playing;
  }

  /**
   * Seek to position (in seconds)
   */
  async seekTo(position: number): Promise<void> {
    await TrackPlayer.seekTo(position);
  }

  /**
   * Get progress information including position, duration, and buffered
   */
  async getProgress(): Promise<{ position: number; duration: number; buffered: number }> {
    return await TrackPlayer.getProgress();
  }

  /**
   * Get current position (in seconds)
   */
  async getPosition(): Promise<number> {
    const progress = await TrackPlayer.getProgress();
    return progress.position;
  }

  /**
   * Get duration (in seconds)
   */
  async getDuration(): Promise<number> {
    const progress = await TrackPlayer.getProgress();
    return progress.duration;
  }

  /**
   * True when a DECLARED mime type already names the sniffed format. Used only
   * to decide whether a declared-vs-actual mismatch is worth logging.
   */
  private static declaredMimeMatchesFormat(mimeType: string, format: string): boolean {
    const value = (mimeType || '').toLowerCase();
    switch (format) {
      case 'wav':
        return value.includes('wav') || value.includes('x-wave');
      case 'mp3':
        return value.includes('mpeg') || value.includes('mp3');
      case 'ogg':
        return value.includes('ogg') || value.includes('opus');
      case 'flac':
        return value.includes('flac');
      default:
        return true;
    }
  }

  /**
   * Parse audio duration from a base64-encoded audio string.
   *
   * The bytes are sniffed FIRST and the sniffed format wins: the TTS API
   * declares mp3 but returns WAV bytes, which made music-metadata throw
   * (`Guessed MIME-type not supported: audio/wav`) and left the player without
   * a duration. WAV is therefore parsed from its RIFF header directly; every
   * other sniffed format goes to music-metadata with the CORRECTED mime. Only
   * a truly unrecognizable payload falls back to the declared `mimeType`.
   *
   * This is a static, side-effect-free helper that never touches TrackPlayer.
   *
   * @param base64Audio - Base64-encoded audio data
   * @param mimeType    - DECLARED MIME type (e.g. 'audio/wav', 'audio/mpeg')
   * @returns Duration in seconds, or null if it could not be determined
   */
  static async getDurationFromBase64(
    base64Audio: string,
    mimeType: string = 'audio/wav'
  ): Promise<number | null> {
    const declaredMime = mimeType || 'audio/wav';
    const format = detectAudioFormat(base64Audio);
    const effectiveMime =
      format === 'unknown' ? declaredMime : audioMimeFor(format);

    if (format !== 'unknown' && !AudioPlayer.declaredMimeMatchesFormat(declaredMime, format)) {
      log.info(
        `Declared ${declaredMime} but bytes are ${format.toUpperCase()} — using the actual format`
      );
    }

    // WAV: parse the RIFF header ourselves (music-metadata rejects audio/wav in
    // this bundle). A malformed header means we cannot know the duration.
    if (format === 'wav') {
      const wavDuration = getWavDurationSeconds(base64Audio);
      if (wavDuration == null) {
        log.warn('Could not parse WAV duration from the RIFF header');
        return null;
      }
      return wavDuration;
    }

    try {
      const buffer = Buffer.from(base64Audio, 'base64');
      const metadata = await parseBuffer(buffer, { mimeType: effectiveMime });
      const duration = metadata.format.duration;
      return duration != null && duration > 0 ? duration : null;
    } catch (error) {
      log.warn('Could not parse audio duration from buffer:', error);
      return null;
    }
  }
}

export default new AudioPlayer();
