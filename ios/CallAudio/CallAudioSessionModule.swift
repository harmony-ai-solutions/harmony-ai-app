//
//  CallAudioSessionModule.swift
//  HarmonyAIChat
//
//  Call-mode AVAudioSession owner (realtime-stage 2-1b, D330).
//
//  The shared session shape is playAndRecord + defaultToSpeaker +
//  allowBluetooth (no A2DP, no voiceChat). It is configured once at the
//  TrackPlayer setup (src/services/AudioPlayer.ts) because the player has no
//  runtime category setter and re-asserts its setup shape on every play/pause.
//  This module re-asserts the same shape and activates the session on entering
//  call mode, and resets the mode to .default on leaving. A route-change
//  observer re-asserts the session while call mode is open (headset connect /
//  disconnect); the route is never switched per reply.
//
//  The recorder's hard AVAudioSessionCategoryRecord line is removed by the
//  install-time patch (scripts/patch-native-audio.cjs), leaving its AudioQueue
//  capture path untouched.
//
//  JS wrapper: src/services/callAudioSession.ts. Android twin:
//  android/.../audio/CallAudioModule.kt (same `CallAudio` bridge name).
//

import AVFoundation
import Foundation
import React

@objc(CallAudio)
final class CallAudioModule: NSObject {

  private var callModeActive = false
  private var routeObserver: NSObjectProtocol?

  @objc static func requiresMainQueueSetup() -> Bool {
    return false
  }

  deinit {
    removeRouteObserver()
  }

  /// Enter call mode: assert the shared playAndRecord session shape + activate.
  @objc func enterCallMode(_ resolve: @escaping RCTPromiseResolveBlock,
                           reject rejecter: @escaping RCTPromiseRejectBlock) {
    let session = AVAudioSession.sharedInstance()
    do {
      try configureCallSession(session)
      callModeActive = true
      addRouteObserverIfNeeded()
      resolve([
        "platform": "ios",
        "route": describeRoute(session),
        "category": "playAndRecord",
        "mode": "default",
        "options": ["defaultToSpeaker", "allowBluetooth"],
      ])
    } catch {
      callModeActive = false
      removeRouteObserver()
      rejecter("call_audio_enter_failed", error.localizedDescription, error)
    }
  }

  /// Leave call mode: reset the session mode to .default. The shared
  /// playAndRecord category shape stays app-wide for recording + playback.
  @objc func leaveCallMode(_ resolve: @escaping RCTPromiseResolveBlock,
                           reject rejecter: @escaping RCTPromiseRejectBlock) {
    let session = AVAudioSession.sharedInstance()
    callModeActive = false
    removeRouteObserver()
    do {
      try session.setMode(.default)
      resolve([
        "platform": "ios",
        "left": true,
        "mode": "default",
      ])
    } catch {
      rejecter("call_audio_leave_failed", error.localizedDescription, error)
    }
  }

  // MARK: - Session + route

  private func configureCallSession(_ session: AVAudioSession) throws {
    try session.setCategory(
      .playAndRecord,
      mode: .default,
      options: [.defaultToSpeaker, .allowBluetooth]
    )
    try session.setActive(true)
  }

  private func addRouteObserverIfNeeded() {
    guard routeObserver == nil else { return }
    routeObserver = NotificationCenter.default.addObserver(
      forName: AVAudioSession.routeChangeNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.reassertCallSessionIfActive()
    }
  }

  private func removeRouteObserver() {
    if let observer = routeObserver {
      NotificationCenter.default.removeObserver(observer)
      routeObserver = nil
    }
  }

  private func reassertCallSessionIfActive() {
    guard callModeActive else { return }
    do {
      try configureCallSession(AVAudioSession.sharedInstance())
    } catch {
      // Best-effort on a route change; the next enter/route change retries.
    }
  }

  private func describeRoute(_ session: AVAudioSession) -> String {
    let outputs = session.currentRoute.outputs
    if outputs.contains(where: {
      $0.portType == .bluetoothHFP ||
        $0.portType == .bluetoothLE ||
        $0.portType == .bluetoothA2DP
    }) {
      return "bluetooth_headset"
    }
    if outputs.contains(where: {
      $0.portType == .headphones ||
        $0.portType == .usbAudio ||
        $0.portType == .lineOut
    }) {
      return "wired_headset"
    }
    if outputs.contains(where: { $0.portType == .builtInSpeaker }) {
      return "speaker"
    }
    if outputs.contains(where: { $0.portType == .builtInReceiver }) {
      return "receiver"
    }
    return "other"
  }
}
