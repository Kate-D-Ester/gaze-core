package expo.modules.cameraruntime

import org.junit.Assert.*
import org.junit.Test

class EyeFrameDemandTest {
  @Test fun onlyMatchingCompletionReleasesTheNextFrame() {
    val demand = EyeFrameDemand()
    assertTrue(demand.isReady(0))
    assertTrue(demand.begin(10, 0))
    assertFalse(demand.isReady(100))
    demand.complete(9)
    assertFalse(demand.begin(11, 100))
    demand.complete(10)
    assertTrue(demand.begin(11, 100))
  }

  @Test fun stalledWorkerRecoversAndStaleCompletionCannotReleaseNewFrame() {
    val demand = EyeFrameDemand()
    assertTrue(demand.begin(1, 10))
    assertFalse(demand.isReady(999_999_999))
    assertTrue(demand.begin(2, 1_000_000_010))
    demand.complete(1)
    assertFalse(demand.isReady(1_000_000_011))
    demand.complete(2)
    assertTrue(demand.isReady(1_000_000_011))
  }
}
