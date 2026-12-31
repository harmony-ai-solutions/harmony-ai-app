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

export interface AutoPlayMessage {
  id: string;
  sender_entity_id: string;
  audio_data?: string | null;
  audio_mime_type?: string | null;
  content?: string;
  message_type?: string | null;
  [key: string]: unknown;
}

export interface CallModeAutoPlayerDeps {
  fetchAudio: (message: AutoPlayMessage) => Promise<string | null>;
  isMessageLoaded: (messageId: string) => boolean;
  loadAudio: (message: AutoPlayMessage, base64Audio: string) => Promise<void>;
  resume: () => Promise<void>;
  stop: () => Promise<void>;
  subscribePlayback: (listener: (event: AudioPlaybackEvent) => void) => () => void;
  onActiveMessageChange: (messageId: string | null) => void;
  onPlaybackStart?: (message: AutoPlayMessage) => void;
  onPlaybackEnd?: (message: AutoPlayMessage, reason: string) => void;
  onError?: (error: unknown, message?: AutoPlayMessage) => void;
}

export class CallModeAutoPlayer {
  private queue: AutoPlayMessage[] = [];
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

  /** Toggle call mode. Disabling drops the queue and stops an auto-play track. */
  setEnabled(enabled: boolean): void {
    if (this.disposed || this.enabled === enabled) return;
    this.enabled = enabled;
    this.epoch += 1;

    if (!enabled) {
      this.queue = [];
      const current = this.active;
      const started = this.activeStarted;
      this.active = null;
      this.activeStarted = false;
      this.deps.onActiveMessageChange(null);
      if (current) {
        // Only stop when auto-play owns the loaded track; a manual tap that
        // began while disabled is left alone.
        void Promise.resolve()
          .then(() => this.deps.stop())
          .catch(error => this.deps.onError?.(error, current));
        if (started) this.deps.onPlaybackEnd?.(current, 'stopped');
      }
      return;
    }

    void this.drain();
  }

  /** Queue one new partner utterance; duplicates of the active/queued item are ignored. */
  enqueue(message: AutoPlayMessage): void {
    if (this.disposed || !this.enabled || !message || !message.id) return;
    if (this.active?.id === message.id) return;
    if (this.queue.some(item => item.id === message.id)) return;
    this.queue.push(message);
    void this.drain();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.enabled = false;
    this.epoch += 1;
    this.queue = [];
    this.active = null;
    this.activeStarted = false;
    this.deps.onActiveMessageChange(null);
    this.unsubscribe();
  }

  private async drain(): Promise<void> {
    if (this.disposed || !this.enabled || this.draining || this.active) return;
    this.draining = true;
    try {
      while (!this.disposed && this.enabled && !this.active && this.queue.length > 0) {
        const message = this.queue.shift()!;
        const epoch = this.epoch;
        this.active = message;
        this.activeStarted = false;

        try {
          let bytes = message.audio_data || null;
          if (!bytes) bytes = await this.deps.fetchAudio(message);
          if (epoch !== this.epoch || !this.enabled || this.disposed) return;
          if (!bytes) {
            this.releaseActive();
            continue;
          }

          if (!this.deps.isMessageLoaded(message.id)) {
            await this.deps.loadAudio(message, bytes);
            if (epoch !== this.epoch || !this.enabled || this.disposed) return;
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
      if (!this.disposed && this.enabled && !this.active && this.queue.length > 0) {
        void this.drain();
      }
    }
  }

  private releaseActive(): void {
    this.active = null;
    this.activeStarted = false;
    this.deps.onActiveMessageChange(null);
  }

  private handlePlaybackEvent(event: AudioPlaybackEvent): void {
    if (this.disposed || !this.enabled || !this.active) return;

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
