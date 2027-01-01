package ai.soulbits.chat.audio

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.telephony.PhoneStateListener
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager
import android.util.Log
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.DeviceEventManagerModule

/**
 * CallAudioModule — Android call-mode audio session (realtime-stage 2-1b, D330).
 *
 * On entering call mode:
 *  - saves the current AudioManager mode (and speakerphone flag on API < 31);
 *  - sets MODE_IN_COMMUNICATION;
 *  - pins the communication device in priority order: Bluetooth SCO (when
 *    BLUETOOTH_CONNECT is granted and a SCO device is available), a wired
 *    headset, then the built-in speaker. On API < 31 the same intent is applied
 *    with setSpeakerphoneOn/startBluetoothSco;
 *  - reports whether AcousticEchoCanceler (and NS/AGC) is available; the
 *    recorder itself follows call mode with VOICE_COMMUNICATION so the
 *    platform can apply echo cancellation / gain when offered.
 *
 * While active, AudioDeviceCallback re-pins the route on device add/remove
 * (headset connect/disconnect). The route is never switched per reply.
 *
 * External interruptions (realtime-stage 2-6): the module is the ONE owner of
 * Android audio focus for the app. Call mode requests the long-term exclusive
 * call focus (USAGE_VOICE_COMMUNICATION/CONTENT_SPEECH) for the call's
 * duration; chat/config playback requests it with USAGE_MEDIA/CONTENT_MUSIC via
 * beginPlayback() and releases it via endPlayback(). Playback started in call
 * mode never requests focus again (the call focus is already held), so the
 * app can never take focus from itself. The player (react-native-track-player,
 * patched at install) never requests or handles focus.
 *
 * The module listens for focus loss/gain, monitors the communication device
 * and ACTION_AUDIO_BECOMING_NOISY, and checks the telephony call state (when
 * READ_PHONE_STATE is granted) to distinguish a phone call from another app.
 * Loss/gain is emitted to JS as one `callAudioInterrupted {phase, cause,
 * willResume}` event. A plain route switch that still has an output keeps the
 * call going silently; only a route change that leaves no output reports
 * `route_change`.
 *
 * On leaving call mode: clears the communication device, stops legacy SCO,
 * abandons audio focus, removes the telephony/noisy/device observers and
 * restores the saved speakerphone/mode. The JS wrapper
 * (`src/services/callAudioSession.ts`) restores the recorder source to
 * VOICE_RECOGNITION.
 */
@ReactModule(name = CallAudioModule.NAME)
class CallAudioModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val audioManager: AudioManager
    get() = reactContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager

  private var active = false
  /** A chat/config playback is active; the module owns media focus for it. */
  private var playbackActive = false
  private var savedMode: Int? = null
  private var savedSpeakerphoneOn: Boolean? = null
  private var bluetoothScoStarted = false
  private var selectedRoute: String = "speaker"
  private val mainHandler = Handler(Looper.getMainLooper())

  private var audioFocusRequest: AudioFocusRequest? = null
  private var activeFocusListener: AudioManager.OnAudioFocusChangeListener? = null
  private var focusGeneration = 0
  /** Which usage currently owns our single focus request: "call" | "media" | null. */
  private var focusUsage: String? = null
  private var hasAudioFocus = false
  private var phoneCallActive = false
  private var telephonyCallback: Any? = null
  private var phoneStateListener: Any? = null
  private var noisyReceiverRegistered = false
  private var interruptionActive = false
  private var interruptionCause: String = "other"

  private val noisyReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (!active) return
      if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
        applyRoute("becoming_noisy")
        if (!hasAudioOutput(audioManager)) {
          beginInterruption("route_change", willResume = true)
        }
      }
    }
  }

  private val deviceCallback = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
      if (!active) return
      applyRoute("devices_added")
      if (
        interruptionActive &&
        interruptionCause == "route_change" &&
        hasAudioOutput(audioManager)
      ) {
        endInterruption("route_change", willResume = true)
      }
    }

    override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
      if (!active) return
      applyRoute("devices_removed")
      if (!hasAudioOutput(audioManager)) {
        beginInterruption("route_change", willResume = true)
      }
    }
  }

  override fun getName(): String = NAME

  /** NativeEventEmitter compatibility (events are emitted via RCTDeviceEventEmitter). */
  @ReactMethod
  fun addListener(eventName: String?) {}

  @ReactMethod
  fun removeListeners(count: Int) {}

  /**
   * The app started a playback track (chat tap, preview, or call-mode reply).
   * Outside call mode this requests the media focus; inside call mode the call
   * focus is already held, so this is a no-op request-wise and never causes a
   * self-inflicted focus loss or `callAudioInterrupted`.
   */
  @ReactMethod
  fun beginPlayback(promise: Promise) {
    try {
      playbackActive = true
      if (!active) startTelephonyMonitoring()
      syncAudioFocus(audioManager, "begin_playback")
      promise.resolve(null)
    } catch (t: Throwable) {
      Log.e(TAG, "beginPlayback failed", t)
      promise.reject("call_audio_playback_failed", t.message, t)
    }
  }

  /** The playback ended/stopped; release the media focus unless call mode still owns it. */
  @ReactMethod
  fun endPlayback(promise: Promise) {
    try {
      playbackActive = false
      syncAudioFocus(audioManager, "end_playback")
      if (!active) stopTelephonyMonitoring()
      promise.resolve(null)
    } catch (t: Throwable) {
      Log.e(TAG, "endPlayback failed", t)
      promise.reject("call_audio_playback_release_failed", t.message, t)
    }
  }

  @ReactMethod
  fun enterCallMode(promise: Promise) {
    try {
      val manager = audioManager
      if (!active) {
        savedMode = manager.mode
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
          @Suppress("DEPRECATION")
          savedSpeakerphoneOn = manager.isSpeakerphoneOn
        }
        interruptionActive = false
        interruptionCause = "other"
        active = true
        try {
          manager.registerAudioDeviceCallback(deviceCallback, mainHandler)
        } catch (t: Throwable) {
          Log.w(TAG, "registerAudioDeviceCallback failed: ${t.message}")
        }
      }

      try {
        manager.mode = AudioManager.MODE_IN_COMMUNICATION
      } catch (t: Throwable) {
        Log.w(TAG, "setMode(MODE_IN_COMMUNICATION) failed: ${t.message}")
      }

      val route = applyRoute("enter")
      registerNoisyReceiver()
      startTelephonyMonitoring()
      syncAudioFocus(manager, "enter_call")
      val bluetoothPermissionRequired = bluetoothPermissionRequired(manager)
      val aecAvailable = AcousticEchoCanceler.isAvailable()
      val nsAvailable = NoiseSuppressor.isAvailable()
      val agcAvailable = AutomaticGainControl.isAvailable()

      val result = Arguments.createMap().apply {
        putString("platform", "android")
        putString("route", route)
        putString("mode", "in_communication")
        putBoolean("bluetoothPermissionRequired", bluetoothPermissionRequired)
        putBoolean("aecAvailable", aecAvailable)
        putBoolean("noiseSuppressorAvailable", nsAvailable)
        putBoolean("agcAvailable", agcAvailable)
        putInt("savedMode", savedMode ?: AudioManager.MODE_NORMAL)
        putString("savedSource", "voice_recognition")
      }
      Log.i(
        TAG,
        "enterCallMode route=$route mode=${manager.mode} " +
          "aecAvailable=$aecAvailable nsAvailable=$nsAvailable agcAvailable=$agcAvailable " +
          "bluetoothPermissionRequired=$bluetoothPermissionRequired",
      )
      promise.resolve(result)
    } catch (t: Throwable) {
      Log.e(TAG, "enterCallMode failed", t)
      promise.reject("call_audio_enter_failed", t.message, t)
    }
  }

  @ReactMethod
  fun leaveCallMode(promise: Promise) {
    try {
      val manager = audioManager
      val wasActive = active
      active = false
      interruptionActive = false
      interruptionCause = "other"
      unregisterNoisyReceiver()
      if (!playbackActive) stopTelephonyMonitoring()
      try {
        manager.unregisterAudioDeviceCallback(deviceCallback)
      } catch (t: Throwable) {
        Log.w(TAG, "unregisterAudioDeviceCallback failed: ${t.message}")
      }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        try {
          manager.clearCommunicationDevice()
        } catch (t: Throwable) {
          Log.w(TAG, "clearCommunicationDevice failed: ${t.message}")
        }
      } else {
        if (bluetoothScoStarted) {
          @Suppress("DEPRECATION")
          try {
            manager.stopBluetoothSco()
          } catch (t: Throwable) {
            Log.w(TAG, "stopBluetoothSco failed: ${t.message}")
          }
          bluetoothScoStarted = false
        }
        savedSpeakerphoneOn?.let { previous ->
          @Suppress("DEPRECATION")
          try {
            manager.setSpeakerphoneOn(previous)
          } catch (t: Throwable) {
            Log.w(TAG, "restore speakerphone failed: ${t.message}")
          }
        }
      }

      savedMode?.let { previous ->
        try {
          manager.mode = previous
        } catch (t: Throwable) {
          Log.w(TAG, "restore audio mode failed: ${t.message}")
        }
      }

      syncAudioFocus(manager, "leave_call")
      val restoredMode = manager.mode
      val result = Arguments.createMap().apply {
        putString("platform", "android")
        putBoolean("left", wasActive)
        putInt("restoredMode", restoredMode)
        putString("route", "none")
      }
      Log.i(
        TAG,
        "leaveCallMode restoredMode=$restoredMode wasActive=$wasActive",
      )
      savedMode = null
      savedSpeakerphoneOn = null
      selectedRoute = "speaker"
      promise.resolve(result)
    } catch (t: Throwable) {
      Log.e(TAG, "leaveCallMode failed", t)
      promise.reject("call_audio_leave_failed", t.message, t)
    }
  }

  // ---------------------------------------------------------------------------
  // External interruptions (realtime-stage 2-6)
  // ---------------------------------------------------------------------------

  private fun desiredFocusUsage(): String? = when {
    active -> "call"
    playbackActive -> "media"
    else -> null
  }

  /**
   * Reconcile the module's ONE focus request with call mode / playback state.
   * A playback starting during call mode leaves the call focus in place (no
   * second request, no self-loss). Switching usages abandons the old request
   * and ignores stale callbacks through the per-request generation.
   */
  private fun syncAudioFocus(manager: AudioManager, reason: String) {
    val desired = desiredFocusUsage()
    if (desired == focusUsage) {
      if (desired == null || hasAudioFocus) return
      // Previous request failed; retry below.
    }
    if (focusUsage != null || audioFocusRequest != null || activeFocusListener != null) {
      abandonFocusRequest(manager)
    }
    if (desired == null) {
      interruptionActive = false
      interruptionCause = "other"
      Log.i(TAG, "audio focus released reason=$reason")
      return
    }
    val granted = requestFocus(manager, desired)
    if (granted) {
      focusUsage = desired
      hasAudioFocus = true
      Log.i(TAG, "audio focus acquired usage=$desired reason=$reason")
    } else {
      focusUsage = null
      hasAudioFocus = false
      Log.w(TAG, "audio focus request not granted usage=$desired reason=$reason")
    }
  }

  private fun requestFocus(manager: AudioManager, usage: String): Boolean {
    val isCall = usage == "call"
    val generation = ++focusGeneration
    val listener = AudioManager.OnAudioFocusChangeListener { focusChange ->
      if (generation == focusGeneration) handleAudioFocusChange(focusChange)
    }
    activeFocusListener = listener
    return try {
      val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val attributes = AudioAttributes.Builder()
          .setUsage(
            if (isCall) AudioAttributes.USAGE_VOICE_COMMUNICATION
            else AudioAttributes.USAGE_MEDIA,
          )
          .setContentType(
            if (isCall) AudioAttributes.CONTENT_TYPE_SPEECH
            else AudioAttributes.CONTENT_TYPE_MUSIC,
          )
          .build()
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
          .setAudioAttributes(attributes)
          .setAcceptsDelayedFocusGain(false)
          .setWillPauseWhenDucked(true)
          .setOnAudioFocusChangeListener(listener, mainHandler)
          .build()
        audioFocusRequest = request
        manager.requestAudioFocus(request)
      } else {
        @Suppress("DEPRECATION")
        manager.requestAudioFocus(
          listener,
          if (isCall) AudioManager.STREAM_VOICE_CALL else AudioManager.STREAM_MUSIC,
          AudioManager.AUDIOFOCUS_GAIN,
        )
      }
      result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    } catch (t: Throwable) {
      Log.w(TAG, "requestAudioFocus failed usage=$usage: ${t.message}")
      false
    }
  }

  private fun abandonFocusRequest(manager: AudioManager) {
    focusGeneration += 1
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        audioFocusRequest?.let { manager.abandonAudioFocusRequest(it) }
      } else {
        @Suppress("DEPRECATION")
        activeFocusListener?.let { manager.abandonAudioFocus(it) }
      }
    } catch (t: Throwable) {
      Log.w(TAG, "abandonAudioFocus failed: ${t.message}")
    } finally {
      audioFocusRequest = null
      activeFocusListener = null
      focusUsage = null
      hasAudioFocus = false
    }
  }

  private fun handleAudioFocusChange(focusChange: Int) {
    if (!active && !playbackActive) return
    when (focusChange) {
      AudioManager.AUDIOFOCUS_GAIN -> {
        if (interruptionActive && interruptionCause != "route_change") {
          endInterruption(interruptionCause, willResume = true)
        }
      }
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
      AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
        val cause = if (phoneCallActive) "phone_call" else "another_app"
        beginInterruption(cause, willResume = true)
      }
      AudioManager.AUDIOFOCUS_LOSS -> {
        val cause = if (phoneCallActive) "phone_call" else "another_app"
        beginInterruption(cause, willResume = false)
      }
    }
  }

  private fun startTelephonyMonitoring() {
    if (telephonyCallback != null || phoneStateListener != null) return
    if (
      ContextCompat.checkSelfPermission(
        reactContext,
        Manifest.permission.READ_PHONE_STATE,
      ) != PackageManager.PERMISSION_GRANTED
    ) {
      Log.i(TAG, "READ_PHONE_STATE not granted; phone-call cause detection unavailable")
      return
    }
    val telephony =
      reactContext.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager ?: return
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val callback = object : TelephonyCallback(), TelephonyCallback.CallStateListener {
          override fun onCallStateChanged(state: Int) {
            updatePhoneCallState(state)
          }
        }
        telephony.registerTelephonyCallback(reactContext.mainExecutor, callback)
        telephonyCallback = callback
      } else {
        @Suppress("DEPRECATION")
        val listener = object : PhoneStateListener() {
          override fun onCallStateChanged(state: Int, phoneNumber: String?) {
            updatePhoneCallState(state)
          }
        }
        @Suppress("DEPRECATION")
        telephony.listen(listener, PhoneStateListener.LISTEN_CALL_STATE)
        phoneStateListener = listener
      }
    } catch (t: Throwable) {
      telephonyCallback = null
      phoneStateListener = null
      Log.w(TAG, "telephony monitoring unavailable: ${t.message}")
    }
  }

  private fun stopTelephonyMonitoring() {
    phoneCallActive = false
    val telephony =
      reactContext.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val callback = telephonyCallback as? TelephonyCallback
        if (callback != null && telephony != null) {
          telephony.unregisterTelephonyCallback(callback)
        }
      } else {
        val listener = phoneStateListener as? PhoneStateListener
        if (listener != null && telephony != null) {
          @Suppress("DEPRECATION")
          telephony.listen(listener, PhoneStateListener.LISTEN_NONE)
        }
      }
    } catch (t: Throwable) {
      Log.w(TAG, "telephony unsubscribe failed: ${t.message}")
    } finally {
      telephonyCallback = null
      phoneStateListener = null
    }
  }

  private fun updatePhoneCallState(state: Int) {
    phoneCallActive =
      state == TelephonyManager.CALL_STATE_RINGING ||
      state == TelephonyManager.CALL_STATE_OFFHOOK
  }

  private fun registerNoisyReceiver() {
    if (noisyReceiverRegistered) return
    try {
      val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        reactContext.registerReceiver(noisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        reactContext.registerReceiver(noisyReceiver, filter)
      }
      noisyReceiverRegistered = true
    } catch (t: Throwable) {
      Log.w(TAG, "registerReceiver(becoming noisy) failed: ${t.message}")
    }
  }

  private fun unregisterNoisyReceiver() {
    if (!noisyReceiverRegistered) return
    noisyReceiverRegistered = false
    try {
      reactContext.unregisterReceiver(noisyReceiver)
    } catch (t: Throwable) {
      Log.w(TAG, "unregisterReceiver(becoming noisy) failed: ${t.message}")
    }
  }

  /**
   * A route change only interrupts when it leaves no output. A plain switch
   * (headset plugged/unplugged, Bluetooth off) keeps a speaker/wired output
   * and lets the call continue silently.
   */
  private fun hasAudioOutput(manager: AudioManager): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        manager.availableCommunicationDevices.isNotEmpty()
      } else {
        manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).isNotEmpty()
      }
    } catch (t: Throwable) {
      Log.w(TAG, "audio output probe failed: ${t.message}")
      true
    }
  }

  private fun beginInterruption(cause: String, willResume: Boolean) {
    if ((!active && !playbackActive) || interruptionActive) return
    interruptionActive = true
    interruptionCause = cause
    Log.i(TAG, "audio interruption began cause=$cause willResume=$willResume")
    emitInterrupted("began", cause, willResume)
  }

  private fun endInterruption(cause: String = interruptionCause, willResume: Boolean = true) {
    if ((!active && !playbackActive) || !interruptionActive) return
    interruptionActive = false
    val effectiveCause = if (cause.isNotEmpty()) cause else interruptionCause
    interruptionCause = "other"
    Log.i(TAG, "audio interruption ended cause=$effectiveCause willResume=$willResume")
    emitInterrupted("ended", effectiveCause, willResume)
  }

  private fun emitInterrupted(phase: String, cause: String, willResume: Boolean) {
    onMain {
      val payload = Arguments.createMap().apply {
        putString("phase", phase)
        putString("cause", cause)
        putBoolean("willResume", willResume)
      }
      try {
        reactContext
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit("callAudioInterrupted", payload)
      } catch (_: Exception) {
        // No JS listener / context torn down — events are best-effort.
      }
    }
  }

  private inline fun onMain(crossinline block: () -> Unit) {
    if (Looper.myLooper() == Looper.getMainLooper()) {
      block()
    } else {
      mainHandler.post { block() }
    }
  }

  private fun applyRoute(reason: String): String {
    val manager = audioManager
    val route =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        applyModernRoute(manager)
      } else {
        applyLegacyRoute(manager)
      }
    selectedRoute = route
    Log.i(TAG, "audio route ($reason) -> $route")
    return route
  }

  private fun applyModernRoute(manager: AudioManager): String {
    val devices = try {
      manager.availableCommunicationDevices.toList()
    } catch (t: Throwable) {
      Log.w(TAG, "availableCommunicationDevices failed: ${t.message}")
      emptyList()
    }
    val bluetooth = devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }
    val wired = devices.firstOrNull {
      it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
        it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
    }
    val speaker = devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }

    val candidates = buildList {
      if (bluetooth != null && hasBluetoothConnectPermission()) add(bluetooth)
      if (wired != null) add(wired)
      if (speaker != null) add(speaker)
    }
    for (device in candidates) {
      val selected = try {
        manager.setCommunicationDevice(device)
      } catch (t: Throwable) {
        Log.w(TAG, "setCommunicationDevice(type=${device.type}) failed: ${t.message}")
        false
      }
      if (selected) {
        return when (device.type) {
          AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "bluetooth_sco"
          AudioDeviceInfo.TYPE_WIRED_HEADSET,
          AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "wired_headset"
          AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
          else -> "other"
        }
      }
    }
    Log.w(TAG, "no available communication device could be pinned; using system default")
    return "speaker"
  }

  @Suppress("DEPRECATION")
  private fun applyLegacyRoute(manager: AudioManager): String {
    val outputs = try {
      manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).toList()
    } catch (t: Throwable) {
      Log.w(TAG, "getDevices failed: ${t.message}")
      emptyList()
    }
    val hasBluetooth = outputs.any { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }
    val hasWired = outputs.any {
      it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
        it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
    }
    if (hasBluetooth) {
      try {
        manager.startBluetoothSco()
        bluetoothScoStarted = true
        manager.setSpeakerphoneOn(false)
        return "bluetooth_sco"
      } catch (t: Throwable) {
        Log.w(TAG, "startBluetoothSco failed: ${t.message}")
      }
    }
    if (hasWired) {
      manager.setSpeakerphoneOn(false)
      return "wired_headset"
    }
    manager.setSpeakerphoneOn(true)
    return "speaker"
  }

  private fun bluetoothPermissionRequired(manager: AudioManager): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
    if (hasBluetoothConnectPermission()) return false
    return hasBluetoothScoDevice(manager)
  }

  private fun hasBluetoothScoDevice(manager: AudioManager): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      try {
        if (manager.availableCommunicationDevices.any {
            it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
          }
        ) {
          return true
        }
      } catch (_: Throwable) {
        // fall through to getDevices
      }
    }
    return try {
      manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any {
        it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
      }
    } catch (_: Throwable) {
      false
    }
  }

  private fun hasBluetoothConnectPermission(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
    return ContextCompat.checkSelfPermission(
      reactContext,
      Manifest.permission.BLUETOOTH_CONNECT,
    ) == PackageManager.PERMISSION_GRANTED
  }

  companion object {
    const val NAME = "CallAudio"
    private const val TAG = "CallAudio"
  }
}
