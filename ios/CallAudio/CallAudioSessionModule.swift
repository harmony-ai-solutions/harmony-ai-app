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
//  External interruptions (realtime-stage 2-6): no audio focus concept on
//  iOS; observe AVAudioSession.interruptionNotification (began, ended with
//  shouldResume option) and report `callAudioInterrupted {phase, cause,
//  willResume}`. A route change that leaves no output is reported as
//  `route_change`; a plain route switch with an output stays silent.
//
//  JS wrapper: src/services/callAudioSession.ts. Android twin:
//  android/.../audio/CallAudioModule.kt (same `CallAudio` bridge name).
//

import AVFoundation
import Foundation
import React

@objc(CallAudio)
final class CallAudioModule: RCTEventEmitter {

  private var callModeActive = false
  private var routeObserver: NSObjectProtocol?
  private var interruptionObserver: NSObjectProtocol?
  private var lastInterruptionCause = "other"
  private var routeInterrupted = false

  @objc static func requiresMainQueueSetup() -> Bool {
    return false
  }

  override func supportedEvents() -> [String]! {
    return ["callAudioInterrupted"]
  }

  deinit {
    removeRouteObserver()
    removeInterruptionObserver()
  }

  /// Enter call mode: assert the shared playAndRecord session shape + activate.
  @objc func enterCallMode(_ resolve: @escaping RCTPromiseResolveBlock,
                           reject rejecter: @escaping RCTPromiseRejectBlock) {
    let session = AVAudioSession.sharedInstance()
    do {
      try configureCallSession(session)
      callModeActive = true
      lastInterruptionCause = "other"
      routeInterrupted = false
      addRouteObserverIfNeeded()
      addInterruptionObserverIfNeeded()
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
      removeInterruptionObserver()
      rejecter("call_audio_enter_failed", error.localizedDescription, error)
    }
  }

  /// Leave call mode: reset the session mode to .default. The shared
  /// playAndRecord category shape stays app-wide for recording + playback.
  @objc func leaveCallMode(_ resolve: @escaping RCTPromiseResolveBlock,
                           reject rejecter: @escaping RCTPromiseRejectBlock) {
    let session = AVAudioSession.sharedInstance()
    callModeActive = false
    routeInterrupted = false
    lastInterruptionCause = "other"
    removeRouteObserver()
    removeInterruptionObserver()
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
    ) { [weak self] notification in
      self?.handleRouteChange(notification)
    }
  }

  private func removeRouteObserver() {
    if let observer = routeObserver {
      NotificationCenter.default.removeObserver(observer)
      routeObserver = nil
    }
  }

  private func addInterruptionObserverIfNeeded() {
    guard interruptionObserver == nil else { return }
    interruptionObserver = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification,
      object: nil,
      queue: .main
    ) { [weak self] notification in
      self?.handleInterruption(notification)
    }
  }

  private func removeInterruptionObserver() {
    if let observer = interruptionObserver {
      NotificationCenter.default.removeObserver(observer)
      interruptionObserver = nil
    }
  }

  private func handleRouteChange(_ notification: Notification) {
    guard callModeActive else { return }
    let rawReason = (notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? NSNumber)?.uintValue ?? 0
    let reason = AVAudioSession.RouteChangeReason(rawValue: rawReason)
    reassertCallSessionIfActive()
    let session = AVAudioSession.sharedInstance()
    let hasOutput = !session.currentRoute.outputs.isEmpty
    if !hasOutput {
      // A route change that leaves no output is an interruption. This is the
      // oldDeviceUnavailable case (or any reason) where nothing remains to
      // play through; a plain switch with an output stays silent.
      if !routeInterrupted {
        routeInterrupted = true
        lastInterruptionCause = "route_change"
        emitCallAudioInterrupted(phase: "began", cause: "route_change", willResume: true)
      }
    } else if routeInterrupted {
      routeInterrupted = false
      emitCallAudioInterrupted(phase: "ended", cause: "route_change", willResume: true)
      lastInterruptionCause = "other"
      return
    } else if reason == .oldDeviceUnavailable {
      // Plain headset unplug / Bluetooth loss: the system moved the route to
      // another output, so the call continues without an interruption notice.
      return
    }
  }

  private func handleInterruption(_ notification: Notification) {
    guard callModeActive,
          let info = notification.userInfo,
          let rawType = (info[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue,
          let type = AVAudioSession.InterruptionType(rawValue: rawType)
    else { return }
    switch type {
    case .began:
      lastInterruptionCause = "other"
      emitCallAudioInterrupted(phase: "began", cause: "other", willResume: false)
    case .ended:
      let rawOptions = (info[AVAudioSessionInterruptionOptionKey] as? NSNumber)?.uintValue ?? 0
      let options = AVAudioSession.InterruptionOptions(rawValue: rawOptions)
      emitCallAudioInterrupted(
        phase: "ended",
        cause: lastInterruptionCause,
        willResume: options.contains(.shouldResume)
      )
      lastInterruptionCause = "other"
    @unknown default:
      break
    }
  }

  private func emitCallAudioInterrupted(phase: String, cause: String, willResume: Bool) {
    let body: [String: Any] = [
      "phase": phase,
      "cause": cause,
      "willResume": willResume,
    ]
    DispatchQueue.main.async { [weak self] in
      self?.sendEvent(withName: "callAudioInterrupted", body: body)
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
