package ai.soulbits.chat.stageconsole

import android.util.Log
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule

/**
 * StageConsoleModule — native logcat sink for the avatar stage WebView console
 * seam (dev builds only; the JS wrapper `src/services/avatar/stageConsole.ts`
 * owns the gating and does not call this module in release builds).
 *
 * Every line is written with the fixed tag `StageConsole`, so device evidence
 * is a single `adb logcat -d -s StageConsole` away.
 */
@ReactModule(name = StageConsoleModule.NAME)
class StageConsoleModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = NAME

  @ReactMethod
  fun log(level: String?, message: String?) {
    val text = message ?: ""
    when (level) {
      "error" -> Log.e(TAG, text)
      "warn" -> Log.w(TAG, text)
      "debug" -> Log.d(TAG, text)
      else -> Log.i(TAG, text)
    }
  }

  companion object {
    const val NAME = "StageConsole"
    const val TAG = "StageConsole"
  }
}
