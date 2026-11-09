package expo.modules.cameraruntime

import com.mikimn.droiduvc.StreamFormat
import com.mikimn.droiduvc.StreamMode
import com.mikimn.droiduvc.UvcIntervalRange
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UvcIntervalRangeTest {
  @Test fun steppedRangeOnlyAcceptsAdvertisedIntervals() {
    val range = UvcIntervalRange(333_667, 1_001_001, 333_667, 333_667)
    val mode = StreamMode(StreamFormat.MJPEG, 1280, 720, 30, 333_667, range)
    assertEquals(667_334L, mode.forInterval(667_334)?.interval100ns)
    assertEquals(10_000_000.0 / 667_334, mode.forInterval(667_334)!!.exactFps, 0.0)
    assertNull(mode.forInterval(667_335))
    assertNull(mode.forInterval(1_001_002))
  }

  @Test fun zeroStepAllowsAnyIntegralIntervalInsideRange() {
    val range = UvcIntervalRange(333_333, 1_000_000, 0, 333_333)
    assertTrue(range.contains(400_001))
    assertFalse(range.contains(1_000_001))
    assertFalse(range.contains(333_332))
  }

  @Test fun discreteModeRejectsDifferentIntervalAndEqualityIgnoresRangeMetadata() {
    val mode = StreamMode(StreamFormat.MJPEG, 640, 480, 30, 333_667)
    assertNull(mode.forInterval(333_333))
    assertTrue(mode.matchesCapture(mode.copy(intervalRange100ns = UvcIntervalRange(333_667, 1_000_000, 0, 333_667))))
    assertFalse(mode.matchesCapture(mode.copy(interval100ns = 333_333)))
  }
}
