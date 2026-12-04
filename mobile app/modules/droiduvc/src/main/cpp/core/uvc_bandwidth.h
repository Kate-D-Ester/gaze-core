#pragma once

#include <algorithm>
#include <cstdint>

namespace droiduvc {
// Mirrors Linux UVC's conservative estimate for uncompressed video on USB 2/3.
inline uint32_t yuyvPayloadSize(uint32_t width, uint32_t height, uint32_t interval100ns, uint32_t advertised) {
    if (!width || !height || !interval100ns || !advertised) return advertised;
    const uint64_t bytesPerFrame = static_cast<uint64_t>(width) * height * 2;
    const uint64_t framesPerSecond = 10000000ULL / interval100ns + 1;
    const uint64_t estimate = (bytesPerFrame * framesPerSecond + 7999) / 8000 + 12;
    const uint64_t conservative = std::max<uint64_t>(1024, estimate);
    // Cameras can send frames in bursts; leave 20% headroom above the average rate.
    const uint64_t withHeadroom = (conservative * 6 + 4) / 5;
    return static_cast<uint32_t>(std::min<uint64_t>(advertised, withHeadroom));
}
}
