#include "../modules/droiduvc/src/main/cpp/core/uvc_bandwidth.h"
#include <cassert>
int main() {
  using droiduvc::yuyvPayloadSize;
  assert(yuyvPayloadSize(640, 480, 333333, 3072) == 2872);
  assert(yuyvPayloadSize(640, 480, 1000000, 3072) == 1229);
  assert(yuyvPayloadSize(160, 120, 1000000, 3072) == 1229);
  assert(yuyvPayloadSize(1920, 1080, 333333, 3072) == 3072);
  assert(yuyvPayloadSize(640, 480, 0, 3072) == 3072);
  assert(yuyvPayloadSize(0, 480, 333333, 3072) == 3072);
  assert(yuyvPayloadSize(640, 480, 333333, 512) == 512);
}
