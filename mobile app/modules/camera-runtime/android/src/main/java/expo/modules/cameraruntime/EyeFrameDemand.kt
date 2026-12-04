package expo.modules.cameraruntime

/** Bounds expensive frame preparation while a tracker is processing an eye frame. */
internal class EyeFrameDemand {
  private var frameId: Long? = null
  private var startedAtNs = 0L

  @Synchronized fun isReady(nowNs: Long): Boolean =
    frameId == null || nowNs - startedAtNs >= 1_000_000_000L

  @Synchronized fun begin(id: Long, nowNs: Long): Boolean {
    if (!isReady(nowNs)) return false
    frameId = id
    startedAtNs = nowNs
    return true
  }

  @Synchronized fun complete(id: Long) {
    if (frameId == id) frameId = null
  }
}
