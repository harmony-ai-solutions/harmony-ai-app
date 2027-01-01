/**
 * Native call-audio interruption notices (realtime-stage 2-6).
 *
 * The JS suite cannot execute Kotlin or Swift on this host; these source
 * contract checks pin the native-side rules the JS handling relies on:
 *  - Android requests audio focus on entering call mode and abandons it on
 *    leaving, maps focus loss to phone_call/another_app, and uses the
 *    telephony callback only when READ_PHONE_STATE is granted;
 *  - both modules emit the one `callAudioInterrupted` event with the three
 *    fields and `route_change` only when a route change leaves no output;
 *  - iOS observes the AVAudioSession interruption notification (shouldResume)
 *    and the route-change reason oldDeviceUnavailable.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..');
const androidSource = readFileSync(
  join(
    ROOT,
    'android',
    'app',
    'src',
    'main',
    'java',
    'ai',
    'soulbits',
    'chat',
    'audio',
    'CallAudioModule.kt',
  ),
  'utf8',
);
const manifestSource = readFileSync(
  join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
  'utf8',
);
const swiftSource = readFileSync(
  join(ROOT, 'ios', 'CallAudio', 'CallAudioSessionModule.swift'),
  'utf8',
);
const objcBridge = readFileSync(
  join(ROOT, 'ios', 'CallAudio', 'CallAudioModule.m'),
  'utf8',
);
const patchScript = readFileSync(
  join(ROOT, 'scripts', 'patch-native-audio.cjs'),
  'utf8',
);
const trackPlayerBasePath = join(
  ROOT,
  'node_modules',
  'react-native-track-player',
  'android',
  'src',
  'main',
  'java',
  'com',
  'doublesymmetry',
  'kotlinaudio',
  'players',
  'BaseAudioPlayer.kt',
);
const trackPlayerBase = readFileSync(trackPlayerBasePath, 'utf8');

function sliceBetween(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) return '';
  return source.slice(from, to);
}

describe('call-audio interruption native notices', () => {
  it('Android owns one focus request for call mode and playback (no second request in call mode)', () => {
    const enter = sliceBetween(androidSource, 'fun enterCallMode', 'fun leaveCallMode');
    const leave = sliceBetween(androidSource, 'fun leaveCallMode', '// External interruptions');
    const begin = sliceBetween(androidSource, 'fun beginPlayback', 'fun endPlayback');
    const end = sliceBetween(androidSource, 'fun endPlayback', 'fun enterCallMode');
    expect(enter).toContain('syncAudioFocus(manager, "enter_call")');
    expect(leave).toContain('syncAudioFocus(manager, "leave_call")');
    expect(begin).toContain('syncAudioFocus(audioManager, "begin_playback")');
    expect(end).toContain('syncAudioFocus(audioManager, "end_playback")');
    expect(androidSource).toContain('private fun desiredFocusUsage()');
    expect(androidSource).toContain('active -> "call"');
    expect(androidSource).toContain('playbackActive -> "media"');
    expect(androidSource).toContain('if (desired == focusUsage)');
    expect(androidSource).toContain('AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)');
    expect(androidSource).toContain('AudioAttributes.USAGE_VOICE_COMMUNICATION');
    expect(androidSource).toContain('AudioAttributes.USAGE_MEDIA');
    expect(androidSource).toContain('AudioAttributes.CONTENT_TYPE_SPEECH');
    expect(androidSource).toContain('AudioAttributes.CONTENT_TYPE_MUSIC');
    expect(androidSource).toContain('manager.abandonAudioFocusRequest(it)');
    expect(androidSource).toContain('AUDIOFOCUS_LOSS_TRANSIENT');
    expect(androidSource).toMatch(/phoneCallActive\) "phone_call" else "another_app"/);
    expect(androidSource).toContain('TelephonyCallback.CallStateListener');
    expect(androidSource).toContain('Manifest.permission.READ_PHONE_STATE');
  });

  it('patches react-native-track-player so it never requests or handles audio focus', () => {
    expect(patchScript).toContain('Soulbits audio focus owner (2-6)');
    expect(patchScript).toContain('setAudioAttributes(audioAttributes, false)');
    expect(patchScript).toContain('focusManager.requestAudioFocus()');
    expect(trackPlayerBase).toContain('Soulbits audio focus owner (2-6)');
    expect(trackPlayerBase).toContain('exoPlayer.setAudioAttributes(audioAttributes, false)');
    expect(trackPlayerBase).not.toContain(
      'exoPlayer.setAudioAttributes(audioAttributes, options.handleAudioFocus)',
    );
    expect(trackPlayerBase).not.toContain(
      'AudioPlayerState.READY -> focusManager.requestAudioFocus()',
    );
  });

  it('Android reports route_change only when a route change leaves no output', () => {
    expect(androidSource).toContain('ACTION_AUDIO_BECOMING_NOISY');
    const removed = sliceBetween(
      androidSource,
      'override fun onAudioDevicesRemoved',
      'override fun getName',
    );
    expect(removed).toContain('applyRoute("devices_removed")');
    expect(removed).toContain('if (!hasAudioOutput(audioManager))');
    expect(removed).toContain('beginInterruption("route_change", willResume = true)');
    const noisy = sliceBetween(
      androidSource,
      'override fun onReceive',
      'private val deviceCallback',
    );
    expect(noisy).toContain('if (!hasAudioOutput(audioManager))');
    expect(noisy).toContain('beginInterruption("route_change", willResume = true)');
    expect(androidSource).toContain('"callAudioInterrupted"');
    expect(androidSource).toContain('putString("phase", phase)');
    expect(androidSource).toContain('putString("cause", cause)');
    expect(androidSource).toContain('putBoolean("willResume", willResume)');
    expect(manifestSource).toContain('android.permission.READ_PHONE_STATE');
  });

  it('iOS observes AVAudioSession interruptions and routes through RCTEventEmitter', () => {
    expect(swiftSource).toContain('AVAudioSession.interruptionNotification');
    expect(swiftSource).toContain('AVAudioSessionInterruptionTypeKey');
    expect(swiftSource).toContain('AVAudioSessionInterruptionOptionKey');
    expect(swiftSource).toContain('.shouldResume');
    expect(swiftSource).toContain('AVAudioSession.routeChangeNotification');
    expect(swiftSource).toContain('AVAudioSession.RouteChangeReason');
    expect(swiftSource).toContain('.oldDeviceUnavailable');
    expect(swiftSource).toContain('session.currentRoute.outputs.isEmpty');
    expect(swiftSource).toContain('route_change');
    expect(swiftSource).toContain('callAudioInterrupted');
    expect(swiftSource).toMatch(/class CallAudioModule: RCTEventEmitter/);
    expect(swiftSource).toContain('override func supportedEvents()');
    expect(objcBridge).toContain('RCT_EXTERN_MODULE(CallAudio, RCTEventEmitter)');
  });
});
