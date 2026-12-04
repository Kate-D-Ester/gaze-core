#ifndef GAZECORE_UVC_FRAME_INTERVALS_H
#define GAZECORE_UVC_FRAME_INTERVALS_H

#include <stdint.h>

/* UVC intervals are in 100 ns units. The UI uses rounded whole FPS values. */
static inline uint32_t uvc_frame_interval_fps(uint32_t interval) {
  return interval ? (uint32_t)((10000000ULL + interval / 2U) / interval) : 0;
}

static inline int uvc_frame_interval_matches(uint32_t advertised, uint32_t requested, uint32_t fps) {
  return requested ? advertised == requested : (fps == 0 || uvc_frame_interval_fps(advertised) == fps);
}

static inline int uvc_frame_interval_valid(uint32_t value, uint32_t min, uint32_t max, uint32_t step) {
  return min != 0 && min <= max && value >= min && value <= max &&
      (step == 0 || (value - min) % step == 0);
}

/* Select an advertised continuous-range interval whose rounded FPS matches the requested value. */
static inline uint32_t uvc_frame_interval_for_fps(uint32_t min, uint32_t max, uint32_t step, uint32_t fps) {
  if (!fps || !min || min > max) return 0;
  uint64_t ideal = 10000000ULL / fps;
  if (ideal < min) ideal = min;
  if (ideal > max) ideal = max;
  uint64_t interval = ideal;
  if (step) {
    uint64_t index = (ideal - min + step / 2U) / step;
    const uint64_t max_index = ((uint64_t)max - min) / step;
    if (index > max_index) index = max_index;
    interval = min + index * step;
    if (uvc_frame_interval_fps((uint32_t)interval) == fps) return (uint32_t)interval;
    /* Rounded-FPS intervals are not symmetric around the ideal interval. */
    if (index > 0 && uvc_frame_interval_fps((uint32_t)(min + (index - 1) * step)) == fps)
      return (uint32_t)(min + (index - 1) * step);
    if (index < max_index && uvc_frame_interval_fps((uint32_t)(min + (index + 1) * step)) == fps)
      return (uint32_t)(min + (index + 1) * step);
    return 0;
  }
  return uvc_frame_interval_fps((uint32_t)interval) == fps ? (uint32_t)interval : 0;
}

#endif
