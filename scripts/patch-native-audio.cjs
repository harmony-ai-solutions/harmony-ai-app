#!/usr/bin/env node
/**
 * patch-native-audio — install-time patches for the two native audio packages.
 *
 * 1. react-native-audio-record: the recorder the voice notes depend on is NOT
 *    replaced. Two small, exact patches keep its capture path untouched while
 *    letting call mode own the audio session (realtime-stage 2-1b):
 *
 *    - iOS: `RNAudioRecord.m` hard-set AVAudioSessionCategoryRecord on every
 *      start and never restored it. That line is removed; the app's shared
 *      `playAndRecord` session (TrackPlayer setup + CallAudio module) owns the
 *      category now.
 *    - Android: `RNAudioRecordModule.init` re-creates the native AudioRecord when
 *      call mode changes the audio source (VOICE_RECOGNITION <-> VOICE_COMMUNICATION).
 *      Release the previous recorder before constructing the new one so the
 *      re-init does not leak a native AudioRecord.
 *
 * 2. react-native-track-player (Android, realtime-stage 2-6): the app's
 *    CallAudioModule is the ONE owner of Android audio focus for every app
 *    playback. The installed player otherwise requests/handles focus in BOTH
 *    `handleAudioFocus` modes (ExoPlayer when true, its own FocusManager when
 *    false), taking focus away from the call module. The `BaseAudioPlayer.kt`
 *    patch below stops both paths: audio attributes stay set, focus never
 *    requested/handled by the player. (Setting autoHandleInterruptions false
 *    alone is NOT enough — it moves the request to BaseAudioPlayer.FocusManager.)
 *
 * Idempotent; throws on an unexpected upstream shape so a dependency bump is
 * loud instead of silently dropping the fix.
 */

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const packageDir = path.join(root, 'node_modules', 'react-native-audio-record');
const iosFile = path.join(
  root,
  'node_modules',
  'react-native-audio-record',
  'ios',
  'RNAudioRecord.m',
);
const androidFile = path.join(
  root,
  'node_modules',
  'react-native-audio-record',
  'android',
  'src',
  'main',
  'java',
  'com',
  'goodatlas',
  'audiorecord',
  'RNAudioRecordModule.java',
);

const IOS_MARKER = 'Soulbits call mode (2-1b)';
const ANDROID_MARKER = 'Soulbits call mode (2-1b)';

const trackPlayerPackageDir = path.join(root, 'node_modules', 'react-native-track-player');
const trackPlayerBasePlayer = path.join(
  root,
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
const TRACK_PLAYER_FOCUS_MARKER = 'Soulbits audio focus owner (2-6)';

function patchIos() {
  if (!fs.existsSync(packageDir)) return 'skipped (not installed)';
  if (!fs.existsSync(iosFile)) {
    throw new Error(
      `react-native-audio-record is installed but its iOS target file is missing: ${iosFile}`,
    );
  }
  let source = fs.readFileSync(iosFile, 'utf8');
  if (source.includes(IOS_MARKER)) return 'already patched';

  const block = [
    '    // most audio players set session category to "Playback", record won\'t work in this mode',
    '    // therefore set session category to "Record" before recording',
    '    [[AVAudioSession sharedInstance] setCategory:AVAudioSessionCategoryRecord error:nil];',
  ].join('\n');

  if (!source.includes(block)) {
    throw new Error(
      `react-native-audio-record iOS source changed; expected the AVAudioSessionCategoryRecord block in ${iosFile}`,
    );
  }
  source = source.replace(
    block,
    `    // ${IOS_MARKER}: the app owns the shared playAndRecord session; do not force Record.`,
  );
  fs.writeFileSync(iosFile, source, 'utf8');
  return 'patched';
}

function patchAndroid() {
  if (!fs.existsSync(packageDir)) return 'skipped (not installed)';
  if (!fs.existsSync(androidFile)) {
    throw new Error(
      `react-native-audio-record is installed but its Android target file is missing: ${androidFile}`,
    );
  }
  let source = fs.readFileSync(androidFile, 'utf8');
  if (source.includes(ANDROID_MARKER)) return 'already patched';

  const block = [
    '        bufferSize = AudioRecord.getMinBufferSize(sampleRateInHz, channelConfig, audioFormat);',
    '        int recordingBufferSize = bufferSize * 3;',
    '        recorder = new AudioRecord(audioSource, sampleRateInHz, channelConfig, audioFormat, recordingBufferSize);',
  ].join('\n');

  const replacement = [
    '        bufferSize = AudioRecord.getMinBufferSize(sampleRateInHz, channelConfig, audioFormat);',
    '        int recordingBufferSize = bufferSize * 3;',
    `        // ${ANDROID_MARKER}: init() may be called again when call mode switches the`,
    '        // audio source; release the previous native recorder before replacing it.',
    '        if (recorder != null) {',
    '            try {',
    '                recorder.release();',
    '            } catch (Exception ignored) {',
    '            }',
    '            recorder = null;',
    '        }',
    '        recorder = new AudioRecord(audioSource, sampleRateInHz, channelConfig, audioFormat, recordingBufferSize);',
  ].join('\n');

  if (!source.includes(block)) {
    throw new Error(
      `react-native-audio-record Android source changed; expected AudioRecord construction in ${androidFile}`,
    );
  }
  source = source.replace(block, replacement);
  fs.writeFileSync(androidFile, source, 'utf8');
  return 'patched';
}

function patchTrackPlayerAndroid() {
  if (!fs.existsSync(trackPlayerPackageDir)) return 'skipped (not installed)';
  if (!fs.existsSync(trackPlayerBasePlayer)) {
    throw new Error(
      `react-native-track-player is installed but BaseAudioPlayer.kt is missing: ${trackPlayerBasePlayer}`,
    );
  }
  let source = fs.readFileSync(trackPlayerBasePlayer, 'utf8');
  if (source.includes(TRACK_PLAYER_FOCUS_MARKER)) return 'already patched';

  const stateBlock = [
    '                if (!options.handleAudioFocus) {',
    '                    when (value) {',
    '                        AudioPlayerState.IDLE,',
    '                        AudioPlayerState.ERROR -> focusManager.abandonAudioFocusIfHeld()',
    '                        AudioPlayerState.READY -> focusManager.requestAudioFocus()',
    '                        else -> {}',
    '                    }',
    '                }',
  ].join('\n');
  const stateReplacement = [
    `                // ${TRACK_PLAYER_FOCUS_MARKER}: CallAudioModule owns audio focus`,
    '                // for every app playback; the player never requests or abandons',
    '                // focus (the old !handleAudioFocus branch used FocusManager).',
  ].join('\n');

  const attributesLine =
    '        exoPlayer.setAudioAttributes(audioAttributes, options.handleAudioFocus)';
  const attributesReplacement = [
    `        // ${TRACK_PLAYER_FOCUS_MARKER}: set attributes only; no ExoPlayer focus handling.`,
    '        exoPlayer.setAudioAttributes(audioAttributes, false)',
  ].join('\n');

  if (!source.includes(stateBlock) || !source.includes(attributesLine)) {
    throw new Error(
      `react-native-track-player Android source changed; expected handleAudioFocus state block and setAudioAttributes in ${trackPlayerBasePlayer}`,
    );
  }
  source = source
    .replace(stateBlock, stateReplacement)
    .replace(attributesLine, attributesReplacement);
  fs.writeFileSync(trackPlayerBasePlayer, source, 'utf8');
  return 'patched';
}

try {
  const ios = patchIos();
  const android = patchAndroid();
  const trackPlayer = patchTrackPlayerAndroid();
  console.log(
    `[patch-native-audio] audio-record iOS: ${ios}; audio-record Android: ${android}; track-player Android focus: ${trackPlayer}`,
  );
} catch (error) {
  console.error(`[patch-native-audio] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
