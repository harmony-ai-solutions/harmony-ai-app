package ai.soulbits.chat.audio

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule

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
 * On leaving call mode: clears the communication device, stops legacy SCO and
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
  private var savedMode: Int? = null
  private var savedSpeakerphoneOn: Boolean? = null
  private var bluetoothScoStarted = false
  private var selectedRoute: String = "speaker"
  private val mainHandler = Handler(Looper.getMainLooper())

  private val deviceCallback = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
      if (active) applyRoute("devices_added")
    }

    override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
      if (active) applyRoute("devices_removed")
    }
  }

  override fun getName(): String = NAME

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
