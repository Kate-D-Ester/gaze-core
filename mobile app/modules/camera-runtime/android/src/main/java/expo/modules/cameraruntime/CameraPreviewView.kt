package expo.modules.cameraruntime

import android.content.Context
import android.graphics.SurfaceTexture
import android.graphics.Bitmap
import android.view.TextureView
import android.view.ViewGroup
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

class CameraPreviewView(context: Context, appContext: AppContext) : ExpoView(context, appContext),
  TextureView.SurfaceTextureListener {

  private val textureView = TextureView(context)
  private var role: String? = null
  private var mirrored = false

  init {
    addView(
      textureView,
      ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT,
      ),
    )
    textureView.surfaceTextureListener = this
  }

  fun setRole(value: String?) {
    if (value == role) return
    role?.let { CameraRuntimeRegistry.current?.detachPreview(it, this) }
    role = value
    if (isAttachedToWindow) value?.let { CameraRuntimeRegistry.current?.attachPreview(it, this) }
  }

  fun setMirror(value: Boolean) {
    mirrored = value
    textureView.scaleX = if (mirrored) -1f else 1f
  }

  fun surfaceTexture(): SurfaceTexture? = textureView.surfaceTexture

  fun setBufferSize(width: Int, height: Int) {
    if (width > 0 && height > 0) textureView.surfaceTexture?.setDefaultBufferSize(width, height)
  }

  fun snapshot(width: Int, height: Int): Bitmap? =
    if (textureView.isAvailable) textureView.getBitmap(width, height) else null

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    role?.let { CameraRuntimeRegistry.current?.attachPreview(it, this) }
  }

  override fun onDetachedFromWindow() {
    role?.let { CameraRuntimeRegistry.current?.detachPreview(it, this) }
    super.onDetachedFromWindow()
  }

  override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
    role?.let { CameraRuntimeRegistry.current?.onPreviewSurfaceAvailable(it, this) }
  }

  override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) = Unit

  override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
    role?.let { CameraRuntimeRegistry.current?.onPreviewSurfaceDestroyed(it, this) }
    return true
  }

  override fun onSurfaceTextureUpdated(surface: SurfaceTexture) {
    role?.let { CameraRuntimeRegistry.current?.onPreviewFrame(it, this) }
  }
}
