/* Run: cc -std=c11 -Wall -Wextra -Werror scripts/uvc_frame_intervals_test.c -o /tmp/uvc_frame_intervals_test && /tmp/uvc_frame_intervals_test */
#include <assert.h>
#include <stdint.h>
#include "../modules/droiduvc/src/main/cpp/third_party/libuvc/src/uvc_frame_intervals.h"
int main(void) {
  assert(uvc_frame_interval_fps(333667) == 30);
  assert(uvc_frame_interval_matches(333667, 333667, 30));
  assert(!uvc_frame_interval_matches(333667, 333333, 30));
  assert(uvc_frame_interval_matches(333667, 0, 30));
  assert(uvc_frame_interval_fps(666666) == 15);
  assert(uvc_frame_interval_fps(0) == 0);
  assert(uvc_frame_interval_for_fps(333667, 1001001, 333667, 30) == 333667);
  assert(uvc_frame_interval_for_fps(333667, 1001001, 333667, 15) == 667334);
  assert(uvc_frame_interval_for_fps(333667, 1001001, 333667, 10) == 1001001);
  assert(uvc_frame_interval_for_fps(333667, 1001001, 333667, 24) == 0);
  assert(uvc_frame_interval_for_fps(333333, 1000000, 0, 25) == 400000);
  assert(uvc_frame_interval_for_fps(333333, 1000000, 0, 31) == 0);
  assert(uvc_frame_interval_for_fps(0, 1000000, 0, 25) == 0);
  assert(uvc_frame_interval_for_fps(333333, 1000000, 0, 0) == 0);
  assert(uvc_frame_interval_for_fps(125257, 4741610, 200711, 7) == 1530234);
  return 0;
}
