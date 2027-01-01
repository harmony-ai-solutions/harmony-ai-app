/**
 * Call-mode auto-play queue.
 *
 * Inside call mode, a new utterance from the partner is fetched and played by
 * itself through the same load path a bubble tap uses (same speaker entity and
 * `drivesAvatar: true`). Playbacks are strictly one at a time, in arrival order.
 * Outside call mode the owner is responsible for never enabling/enqueuing this
 * queue, so a tap remains the only playback path.
 */

import type { AudioPlaybackEvent } from './AudioPlayer';
import type { PlaybackInterruptionCause } from './playbackSignals';

export interface AutoPlayMessage {
  id: string;
  sender_entity_id: string;
  audio_data?: string | null;
  audio_mime_type?: string | null;
  content?: string;
  message_type?: string | null;
  [key: string]: unknown;
}

export interface SpeechSuppressionOptions {
  /**
   * True when the detector's speech interval was shorter than the phrase
   * threshold (a false transition): held replies are released without
   * supersession so the transition holds nothing.
   */
  shortTransition?: boolean;
}

export interface CallModeAutoPlayerDeps {
  fetchAudio: (message: AutoPlayMessage) => Promise<string | null>;
  isMessageLoaded: (messageId: string) => boolean;
  loadAudio: (message: AutoPlayMessage, base64Audio: string) => Promise<void>;
  resume: () => Promise<void>;
  stop: (cause?: PlaybackInterruptionCause) => Promise<void>;
  subscribePlayback: (listener: (event: AudioPlaybackEvent) => void) => () => void;
  onActiveMessageChange: (messageId: string | null) => void;
  onPlaybackStart?: (message: AutoPlayMessage) => void;
  onPlaybackEnd?: (message: AutoPlayMessage, reason: string) => void;
  /**
   * Retained for compatibility; held replies are no longer dismissed with a
   * `done` signal when another reply plays. Their audio stays on the engine
   * until `TTS_PLAY_HELD` plays them (D359: they are hidden from the user).
   */
  onPlaybackSuperseded?: (message: AutoPlayMessage) => void;
  /** Called once per message at the moment it is held (interrupted state held). */
  onMessageHeld?: (message: AutoPlayMessage) => void;
  /**
   * Current held reply ids, in arrival order. Visibility-only (D359): the
   * screen hides these before the held state reaches it through sync; there is
   * no tap path.
   */
  onHeldMessageIdsChange?: (messageIds: string[]) => void;
  onError?: (error: unknown, message?: AutoPlayMessage) => void;
}

export class CallModeAutoPlayer {
  private queue: AutoPlayMessage[] = [];
  /** Replies that arrived while detector speech was suppressing playback. */
  private held: AutoPlayMessage[] = [];
  /** Messages for which the held interruption signal was already emitted. */
  private heldSignalledIds: Set<string> = new Set();
  private suppressed = false;
  private active: AutoPlayMessage | null = null;
  private activeStarted = false;
  private enabled = false;
  private epoch = 0;
  private draining = false;
  private disposed = false;
  private readonly unsubscribe: () => void;

  constructor(private readonly deps: CallModeAutoPlayerDeps) {
    this.unsubscribe = deps.subscribePlayback(event => this.handlePlaybackEvent(event));
  }

  /**
   * Toggle call mode. Disabling drops the queue and stops an auto-play track
   * with `stopCause` as the first stop event (ending call mode is a hang-up).
   */
  setEnabled(
    enabled: boolean,
    stopCause: PlaybackInterruptionCause = 'hangup',
  ): void {
    if (this.disposed || this.enabled === enabled) return;
    this.enabled = enabled;
    this.epoch += 1;

    if (!enabled) {
      this.queue = [];
      this.clearHeld();
      this.heldSignalledIds.clear();
      this.suppressed = false;
      const current = this.active;
      const started = this.activeStarted;
      this.active = null;
      this.activeStarted = false;
      this.deps.onActiveMessageChange(null);
      if (current) {
        // Only stop when auto-play owns the loaded track; a manual tap that
        // began while disabled is left alone. Invoke the stop synchronously so
        // this disabled path owns the first stopped event and its cause.
        try {
          const result = this.deps.stop(stopCause);
          if (result && typeof (result as Promise<void>).catch === 'function') {
            (result as Promise<void>).catch(error =>
              this.deps.onError?.(error, current),
            );
          }
        } catch (error) {
          this.deps.onError?.(error, current);
        }
        if (started) this.deps.onPlaybackEnd?.(current, 'stopped');
      }
      return;
    }

    this.suppressed = false;
    void this.drain();
  }

  /**
   * Suppress partner speech while the detector reports user speech. Replies
   * arriving while suppressed are held (the active playback continues).
   *
   * A phrase's speech-stop only lifts suppression: held replies stay held and
   * nothing plays by itself. A short false transition releases all held replies
   * in arrival order.
   */
  setSpeechSuppressed(
    suppressed: boolean,
    options: SpeechSuppressionOptions = {},
  ): void {
    if (this.disposed || !this.enabled) return;
    if (suppressed) {
      this.suppressed = true;
      return;
    }
    if (!this.suppressed) return;
    this.suppressed = false;
    if (options.shortTransition === true) {
      this.releaseShortTransitionHeld();
    }
    void this.drain();
  }

  isSpeechSuppressed(): boolean {
    return this.suppressed;
  }

  /**
   * External audio interruption began (2-6): stop draining new playback while
   * the interrupted reply is cut. Held replies stay held untouched.
   */
  suspendForInterruption(): void {
    if (this.disposed) return;
    this.suppressed = true;
  }

  /**
   * External audio interruption ended (2-6): lift the interruption suspension
   * without releasing held replies and without starting anything by itself.
   */
  resumeAfterInterruption(): void {
    if (this.disposed) return;
    this.suppressed = false;
  }

  /** Current held reply ids, in arrival order. */
  getHeldMessageIds(): string[] {
    return this.held.map(message => message.id);
  }

  /**
   * Release one named held reply (engine `TTS_PLAY_HELD`): remove it from the
   * hold and put it at the front of the auto-play queue so it plays in full.
   */
  playHeld(messageId: string): boolean {
    if (this.disposed || !this.enabled || !messageId) return false;
    const index = this.held.findIndex(message => message.id === messageId);
    if (index < 0) return false;
    const [message] = this.held.splice(index, 1);
    this.notifyHeldChange();
    this.queue.unshift(message);
    void this.drain();
    return true;
  }

  /** Queue one new partner utterance; duplicates of active/queued/held items are ignored. */
  enqueue(message: AutoPlayMessage): void {
    if (this.disposed || !this.enabled || !message || !message.id) return;
    if (this.active?.id === message.id) return;
    if (this.queue.some(item => item.id === message.id)) return;
    if (this.held.some(item => item.id === message.id)) return;
    if (this.suppressed) {
      this.held.push(message);
      this.notifyHeldChange();
      if (!this.heldSignalledIds.has(message.id)) {
        this.heldSignalledIds.add(message.id);
        this.deps.onMessageHeld?.(message);
      }
      return;
    }
    this.queue.push(message);
    void this.drain();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.enabled = false;
    this.epoch += 1;
    this.queue = [];
    this.clearHeld();
    this.heldSignalledIds.clear();
    this.suppressed = false;
    this.active = null;
    this.activeStarted = false;
    this.deps.onActiveMessageChange(null);
    this.unsubscribe();
  }

  private async drain(): Promise<void> {
    if (this.disposed || !this.enabled || this.draining || this.active || this.suppressed) {
      return;
    }
    this.draining = true;
    try {
      while (
        !this.disposed &&
        this.enabled &&
        !this.suppressed &&
        !this.active &&
        this.queue.length > 0
      ) {
        const message = this.queue.shift()!;
        const epoch = this.epoch;
        this.active = message;
        this.activeStarted = false;

        try {
          let bytes = message.audio_data || null;
          if (!bytes) bytes = await this.deps.fetchAudio(message);
          if (epoch !== this.epoch || !this.enabled || this.disposed) return;
          if (this.suppressed) {
            this.requeueUnstarted(message);
            return;
          }
          if (!bytes) {
            this.releaseActive();
            continue;
          }

          if (!this.deps.isMessageLoaded(message.id)) {
            await this.deps.loadAudio(message, bytes);
            if (epoch !== this.epoch || !this.enabled || this.disposed) return;
            if (this.suppressed) {
              this.requeueUnstarted(message);
              return;
            }
          }

          await this.deps.resume();
          if (epoch !== this.epoch || !this.enabled || this.disposed) return;

          this.activeStarted = true;
          this.deps.onActiveMessageChange(message.id);
          this.deps.onPlaybackStart?.(message);
          // Wait for the player's ended/stopped/error event before the next.
          return;
        } catch (error) {
          this.deps.onError?.(error, message);
          if (epoch === this.epoch) this.releaseActive();
        }
      }
    } finally {
      this.draining = false;
      if (
        !this.disposed &&
        this.enabled &&
        !this.suppressed &&
        !this.active &&
        this.queue.length > 0
      ) {
        void this.drain();
      }
    }
  }

  private requeueUnstarted(message: AutoPlayMessage): void {
    this.queue.unshift(message);
    this.active = null;
    this.activeStarted = false;
  }

  private releaseShortTransitionHeld(): void {
    if (this.held.length === 0) return;
    const held = this.held;
    this.held = [];
    this.notifyHeldChange();
    // A false transition holds nothing back: release everything in arrival
    // order without superseding.
    this.queue.push(...held);
  }

  private clearHeld(): void {
    if (this.held.length === 0) return;
    this.held = [];
    this.notifyHeldChange();
  }

  private notifyHeldChange(): void {
    try {
      this.deps.onHeldMessageIdsChange?.(this.held.map(message => message.id));
    } catch (error) {
      this.deps.onError?.(error);
    }
  }

  private releaseActive(): void {
    this.active = null;
    this.activeStarted = false;
    this.deps.onActiveMessageChange(null);
  }

  private handlePlaybackEvent(event: AudioPlaybackEvent): void {
    if (this.disposed || !this.enabled) return;
    if (!this.active) return;

    if (event.kind === 'loaded') {
      if (event.messageId && event.messageId !== this.active.id) {
        // An external tap/load replaced the track: the tap rules and the
        // remaining auto-play queue is dropped.
        const current = this.active;
        const started = this.activeStarted;
        this.queue = [];
        this.releaseActive();
        if (started) this.deps.onPlaybackEnd?.(current, 'stopped');
      }
      return;
    }

    if (event.kind !== 'state' || event.messageId !== this.active.id) return;
    if (event.playing) return;
    // `AudioPlayer.loadAudioForMessage` runs TrackPlayer.reset() after it has
    // already claimed the message id, which emits a `stopped` state for the
    // loading message before resume. It is not the end of playback: only a
    // started active track can finish.
    if (!this.activeStarted) return;
    if (event.reason !== 'ended' && event.reason !== 'stopped' && event.reason !== 'error') {
      return;
    }

    const finished = this.active;
    const started = this.activeStarted;
    this.releaseActive();
    if (started) this.deps.onPlaybackEnd?.(finished, event.reason);
    void this.drain();
  }
}
