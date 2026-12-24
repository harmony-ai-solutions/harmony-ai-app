package ai.soulbits.chat.network

import android.util.Log
import java.lang.reflect.Method
import java.util.concurrent.atomic.AtomicBoolean
import okhttp3.Interceptor
import okhttp3.RequestBody
import okhttp3.Response

/**
 * Removes React Native's ProgressRequestBody wrapper from large uploads.
 *
 * ProgressRequestBody writes through a FilterOutputStream whose bulk write path updates progress
 * per byte, which caps large multipart uploads at roughly 100 KB/s on the emulator. Its class is
 * internal, so unwrap it via the public `innerBody()` accessor by reflection. Requests below the
 * threshold and every other body stay untouched so RN upload progress still works for small files.
 */
class UploadBodyInterceptor : Interceptor {
  private val failureLogged = AtomicBoolean(false)

  override fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    val body = request.body
    if (body == null) {
      return chain.proceed(request)
    }

    val unwrappedRequest = try {
      val length = body.contentLength()
      if (length < MIN_PROGRESS_BODY_BYTES) {
        null
      } else {
        val innerBody = unwrap(body)
        if (innerBody == null) null else request.newBuilder().method(request.method, innerBody).build()
      }
    } catch (t: Throwable) {
      logFailureOnce("Failed to unwrap large upload body; sending original request", t)
      null
    }
    return chain.proceed(unwrappedRequest ?: request)
  }

  private fun unwrap(body: RequestBody): RequestBody? {
    val method = findInnerBodyMethod(body.javaClass)
    if (method == null) {
      logFailureOnce("Large request body is not a React Native ProgressRequestBody wrapper; sending original request", null)
      return null
    }
    val result = method.invoke(body)
    return result as? RequestBody ?: run {
      logFailureOnce("ProgressRequestBody innerBody returned ${result?.javaClass?.name}; sending original request", null)
      null
    }
  }

  private fun findInnerBodyMethod(bodyClass: Class<*>): Method? =
    bodyClass.methods.firstOrNull { method ->
      method.name.startsWith(INNER_BODY_PREFIX) &&
        method.returnType == RequestBody::class.java &&
        method.parameterTypes.isEmpty()
    }

  private fun logFailureOnce(message: String, error: Throwable?) {
    if (failureLogged.compareAndSet(false, true)) {
      if (error != null) {
        Log.w(TAG, message, error)
      } else {
        Log.w(TAG, message)
      }
    }
  }

  private companion object {
    const val TAG = "AvatarUpload"
    const val INNER_BODY_PREFIX = "innerBody"
    const val MIN_PROGRESS_BODY_BYTES = 1024L * 1024L
  }
}
