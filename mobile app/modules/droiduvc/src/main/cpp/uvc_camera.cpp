#include <android/log.h>
#include <android/native_window.h>
#include <android/native_window_jni.h>
#include <jni.h>
#include <libusb.h>
#include <libuvc/libuvc.h>
#include <libuvc/libuvc_internal.h>

#include "blit.h"
#include "uvc_bandwidth.h"
#include "stream_mode.h"
#include "third_party/libuvc/src/uvc_frame_intervals.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <limits>
#include <vector>

#define TAG "UvcCamera"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)

extern "C" uvc_frame_desc_t *uvc_find_frame_desc(uvc_device_handle_t *devh, uint16_t format_id, uint16_t frame_id);
extern "C" uvc_error_t uvc_get_stream_ctrl_format_size_interval(uvc_device_handle_t *, uvc_stream_ctrl_t *, enum uvc_frame_format, int, int, uint32_t);

namespace {

// Native state behind the Kotlin `UvcCamera`. The libuvc frame callback runs on a
// libuvc thread, so `mutex` guards `window` and `rgb` against start/stop/close.
struct Camera {
    uvc_context_t *ctx = nullptr;
    uvc_device_handle_t *devh = nullptr;
    ANativeWindow *window = nullptr;
    uvc_frame_t *rgb = nullptr;
    JavaVM *jvm = nullptr;
    jobject frameCallback = nullptr;
    jmethodID frameCallbackMethod = nullptr;
    int failedFrames = 0;
    long frames = 0;
    std::mutex mutex;
};

void sendFrameToJava(Camera *cam, uvc_frame_t *frame) {
    if (!cam->jvm || !cam->frameCallback || !cam->frameCallbackMethod || !frame->data || frame->data_bytes == 0 ||
        frame->data_bytes > static_cast<size_t>(std::numeric_limits<jsize>::max())) {
        return;
    }
    JNIEnv *env = nullptr;
    bool attached = false;
    const jint status = cam->jvm->GetEnv(reinterpret_cast<void **>(&env), JNI_VERSION_1_6);
    if (status == JNI_EDETACHED) {
        if (cam->jvm->AttachCurrentThread(&env, nullptr) != JNI_OK) return;
        attached = true;
    } else if (status != JNI_OK) {
        return;
    }

    jbyteArray bytes = env->NewByteArray(static_cast<jsize>(frame->data_bytes));
    if (bytes) {
        env->SetByteArrayRegion(bytes, 0, static_cast<jsize>(frame->data_bytes), static_cast<const jbyte *>(frame->data));
        const jint format = frame->frame_format == UVC_FRAME_FORMAT_MJPEG ? droiduvc::kMjpeg
            : frame->frame_format == UVC_FRAME_FORMAT_YUYV ? droiduvc::kYuyv
            : droiduvc::kOtherFormat;
        env->CallVoidMethod(cam->frameCallback, cam->frameCallbackMethod, bytes,
                            static_cast<jint>(frame->width), static_cast<jint>(frame->height), format);
        env->DeleteLocalRef(bytes);
        if (env->ExceptionCheck()) {
            env->ExceptionClear();
            LOGE("Frame callback failed");
        }
    }
    if (attached) cam->jvm->DetachCurrentThread();
}

void throwIOException(JNIEnv *env, const char *what, uvc_error_t err) {
    char msg[160];
    snprintf(msg, sizeof(msg), "%s: %s (%d)", what, uvc_strerror(err), err);
    env->ThrowNew(env->FindClass("java/io/IOException"), msg);
}

uvc_error_t getStreamCtrl(uvc_device_handle_t *devh, uvc_stream_ctrl_t *ctrl,
                          int width, int height, int fps, int preferredFormat, uint32_t interval) {
    if (interval) {
        const auto format = preferredFormat == droiduvc::kMjpeg ? UVC_FRAME_FORMAT_MJPEG
            : preferredFormat == droiduvc::kYuyv ? UVC_FRAME_FORMAT_YUYV : UVC_FRAME_FORMAT_ANY;
        return uvc_get_stream_ctrl_format_size_interval(devh, ctrl, format, width, height, interval);
    }
    // The preferred format (if any) is tried first, then the default order MJPEG, YUYV, any.
    std::vector<enum uvc_frame_format> formats;
    if (preferredFormat == droiduvc::kMjpeg) formats.push_back(UVC_FRAME_FORMAT_MJPEG);
    if (preferredFormat == droiduvc::kYuyv) formats.push_back(UVC_FRAME_FORMAT_YUYV);
    for (auto fmt : {UVC_FRAME_FORMAT_MJPEG, UVC_FRAME_FORMAT_YUYV, UVC_FRAME_FORMAT_ANY}) {
        if (std::find(formats.begin(), formats.end(), fmt) == formats.end()) formats.push_back(fmt);
    }

    // 1. Try exact format/size/fps
    for (auto fmt : formats) {
        if (uvc_get_stream_ctrl_format_size(devh, ctrl, fmt, width, height, fps) == UVC_SUCCESS) {
            return UVC_SUCCESS;
        }
    }

    // 2. Try exact format/size with fps = 0 (accept first available rate)
    for (auto fmt : formats) {
        if (uvc_get_stream_ctrl_format_size(devh, ctrl, fmt, width, height, 0) == UVC_SUCCESS) {
            return UVC_SUCCESS;
        }
    }

    // 3. Try the sizes the camera supports, closest to the request first
    uvc_streaming_interface_t *stream_if = nullptr;
    uvc_format_desc_t *format = nullptr;
    uvc_frame_desc_t *frame = nullptr;
    std::vector<droiduvc::FrameSize> supported;
    DL_FOREACH(devh->info->stream_ifs, stream_if) {
        DL_FOREACH(stream_if->format_descs, format) {
            DL_FOREACH(format->frame_descs, frame) {
                supported.push_back({frame->wWidth, frame->wHeight});
            }
        }
    }

    for (const auto &size : droiduvc::orderBySimilarity(supported, width, height)) {
        for (auto fmt : formats) {
            if (uvc_get_stream_ctrl_format_size(devh, ctrl, fmt, size.width, size.height, 0) == UVC_SUCCESS) {
                return UVC_SUCCESS;
            }
        }
    }

    return UVC_ERROR_INVALID_MODE;
}

// libuvc's uvc_get_ctrl/uvc_set_ctrl use an infinite timeout, which would let a camera that never answers block
// stop()/close() (they share the Kotlin lock) forever. Do the same class/interface control transfer with a bound;
// a timeout surfaces as ControlException.Reason.TIMEOUT.
constexpr unsigned int kControlTimeoutMs = 1000;
constexpr uint8_t kGetClassInterface = LIBUSB_ENDPOINT_IN | LIBUSB_REQUEST_TYPE_CLASS | LIBUSB_RECIPIENT_INTERFACE;
constexpr uint8_t kSetClassInterface = LIBUSB_ENDPOINT_OUT | LIBUSB_REQUEST_TYPE_CLASS | LIBUSB_RECIPIENT_INTERFACE;

int controlTransfer(uvc_device_handle_t *devh, uint8_t requestType, uint8_t request, int unit, int selector,
                    uint8_t *data, int length) {
    return libusb_control_transfer(devh->usb_devh, requestType, request,
                                   static_cast<uint16_t>(selector << 8),
                                   static_cast<uint16_t>(unit << 8 | devh->info->ctrl_if.bInterfaceNumber),
                                   data, static_cast<uint16_t>(length), kControlTimeoutMs);
}

// Throws com.mikimn.droiduvc.ControlException(message, libusb error code) for a failed control transfer.
void throwControlException(JNIEnv *env, int libusbError) {
    jclass cls = env->FindClass("com/mikimn/droiduvc/ControlException");
    if (cls == nullptr) return;  // NoClassDefFoundError is already pending
    jmethodID ctor = env->GetMethodID(cls, "<init>", "(Ljava/lang/String;I)V");
    if (ctor == nullptr) return;
    char msg[96];
    snprintf(msg, sizeof(msg), "UVC control transfer failed: %s (%d)", libusb_error_name(libusbError), libusbError);
    jstring text = env->NewStringUTF(msg);
    jobject exception = env->NewObject(cls, ctor, text, static_cast<jint>(libusbError));
    if (exception != nullptr) env->Throw(static_cast<jthrowable>(exception));
}

int classifyFormat(const uvc_format_desc_t *format) {
    if (format->bDescriptorSubtype == UVC_VS_FORMAT_MJPEG) return droiduvc::kMjpeg;
    if (format->bDescriptorSubtype == UVC_VS_FORMAT_UNCOMPRESSED &&
        memcmp(format->guidFormat, "YUY2", 4) == 0) {
        return droiduvc::kYuyv;
    }
    return droiduvc::kOtherFormat;
}

const uvc_format_desc_t *findFormat(uvc_device_handle_t *devh, uint8_t formatIndex) {
    uvc_streaming_interface_t *stream_if = nullptr;
    uvc_format_desc_t *format = nullptr;
    DL_FOREACH(devh->info->stream_ifs, stream_if) {
        DL_FOREACH(stream_if->format_descs, format) {
            if (format->bFormatIndex == formatIndex) return format;
        }
    }
    return nullptr;
}

// Displays the incoming frame only when a preview surface exists. Headless stream mode forwards
// the original MJPEG/YUYV bytes without converting every frame through RGB.
void onFrame(uvc_frame_t *frame, void *user) {
    auto *cam = static_cast<Camera *>(user);
    std::lock_guard<std::mutex> lock(cam->mutex);
    if (cam->window) {
        if (!cam->rgb || cam->rgb->width != frame->width || cam->rgb->height != frame->height) {
            if (cam->rgb) uvc_free_frame(cam->rgb);
            cam->rgb = uvc_allocate_frame(frame->width * frame->height * 3);
        }

        if (cam->rgb) {
            uvc_error_t err = uvc_any2rgb(frame, cam->rgb);
            if (err != UVC_SUCCESS) {
                if (cam->failedFrames++ < 5) LOGE("Dropping preview frame: %s", uvc_strerror(err));
            } else {
                ANativeWindow_Buffer buf;
                if (ANativeWindow_lock(cam->window, &buf, nullptr) == 0) {
                    droiduvc::blitRgbToRgbx(static_cast<const uint8_t *>(cam->rgb->data), cam->rgb->step,
                                            cam->rgb->width, cam->rgb->height, static_cast<uint8_t *>(buf.bits),
                                            static_cast<size_t>(buf.stride) * 4, buf.width, buf.height);
                    ANativeWindow_unlockAndPost(cam->window);
                } else if (cam->failedFrames++ < 5) {
                    LOGE("ANativeWindow_lock failed");
                }
            }
        }
    }
    sendFrameToJava(cam, frame);
}

void clearFrameCallback(JNIEnv *env, Camera *cam) {
    if (cam->frameCallback) env->DeleteGlobalRef(cam->frameCallback);
    cam->frameCallback = nullptr;
    cam->frameCallbackMethod = nullptr;
}

void releaseWindow(Camera *cam) {
    std::lock_guard<std::mutex> lock(cam->mutex);
    if (cam->window) ANativeWindow_release(cam->window);
    cam->window = nullptr;
    if (cam->rgb) uvc_free_frame(cam->rgb);
    cam->rgb = nullptr;
}

}  // namespace

extern "C" {

JNIEXPORT jlong JNICALL
Java_com_mikimn_droiduvc_NativeUvc_open(JNIEnv *env, jobject, jint fd) {
    // Android forbids enumerating /dev/bus/usb; we only wrap the fd from UsbManager.
    libusb_set_option(nullptr, LIBUSB_OPTION_NO_DEVICE_DISCOVERY);
    libusb_set_option(nullptr, LIBUSB_OPTION_LOG_LEVEL, LIBUSB_LOG_LEVEL_ERROR);

    auto *cam = new Camera();
    env->GetJavaVM(&cam->jvm);
    uvc_error_t err = uvc_init(&cam->ctx, nullptr);
    if (err == UVC_SUCCESS) err = uvc_wrap(fd, cam->ctx, &cam->devh);
    if (err != UVC_SUCCESS) {
        if (cam->ctx) uvc_exit(cam->ctx);
        delete cam;
        throwIOException(env, "Failed to open UVC device", err);
        return 0;
    }
    return reinterpret_cast<jlong>(cam);
}

// Returns {format, width, height, rounded fps, exact interval, range min, max, step, default}.
JNIEXPORT jintArray JNICALL
Java_com_mikimn_droiduvc_NativeUvc_listModes(JNIEnv *env, jobject, jlong handle) {
    auto *cam = reinterpret_cast<Camera *>(handle);
    std::vector<jint> modes;
    auto add = [&](int format, const uvc_frame_desc_t *frame, uint32_t interval) {
        if (!interval) return;
        const int fps = droiduvc::intervalToFps(interval);
        const bool ranged = frame->intervals == nullptr && frame->dwMinFrameInterval &&
            frame->dwMinFrameInterval <= frame->dwMaxFrameInterval;
        modes.insert(modes.end(), {format, frame->wWidth, frame->wHeight, fps, static_cast<jint>(interval),
            static_cast<jint>(ranged ? frame->dwMinFrameInterval : 0),
            static_cast<jint>(ranged ? frame->dwMaxFrameInterval : 0),
            static_cast<jint>(ranged ? frame->dwFrameIntervalStep : 0),
            static_cast<jint>(ranged ? frame->dwDefaultFrameInterval : 0)});
    };
    uvc_streaming_interface_t *stream_if = nullptr;
    uvc_format_desc_t *format = nullptr;
    uvc_frame_desc_t *frame = nullptr;
    DL_FOREACH(cam->devh->info->stream_ifs, stream_if) {
        DL_FOREACH(stream_if->format_descs, format) {
            const int code = classifyFormat(format);
            DL_FOREACH(format->frame_descs, frame) {
                if (frame->intervals != nullptr) {
                    for (const uint32_t *i = frame->intervals; *i != 0; i++) add(code, frame, *i);
                } else if (frame->dwMinFrameInterval && frame->dwMinFrameInterval <= frame->dwMaxFrameInterval) {
                    const uint32_t minInterval = frame->dwMinFrameInterval;
                    const uint32_t maxInterval = frame->dwMaxFrameInterval;
                    const uint32_t step = frame->dwFrameIntervalStep;
                    const uint64_t count = step ? ((uint64_t)maxInterval - minInterval) / step + 1 : UINT64_MAX;
                    if (step && count <= 10000U) {
                        for (uint64_t i = 0; i < count; ++i) add(code, frame, (uint32_t)(minInterval + i * step));
                    } else {
                        // A continuous range may contain millions of intervals: retain the exact
                        // endpoints/default and representative supported whole-FPS values.
                        add(code, frame, minInterval);
                        if (uvc_frame_interval_valid(frame->dwDefaultFrameInterval, minInterval, maxInterval, step))
                            add(code, frame, frame->dwDefaultFrameInterval);
                        add(code, frame, step ? minInterval + ((maxInterval - minInterval) / step) * step : maxInterval);
                        const uint32_t minFps = std::max(1U, uvc_frame_interval_fps(maxInterval));
                        const uint32_t maxFps = uvc_frame_interval_fps(minInterval);
                        if (maxFps >= minFps && maxFps - minFps <= 10000U) {
                            for (uint32_t fps = minFps; fps <= maxFps; ++fps) {
                                const uint32_t interval = uvc_frame_interval_for_fps(minInterval, maxInterval, step, fps);
                                if (interval) add(code, frame, interval);
                            }
                        }
                    }
                }
            }
        }
    }
    jintArray result = env->NewIntArray(static_cast<jsize>(modes.size()));
    if (result == nullptr) return nullptr;  // OutOfMemoryError is already pending
    env->SetIntArrayRegion(result, 0, static_cast<jsize>(modes.size()), modes.data());
    return result;
}

// Returns the negotiated mode as {format, width, height, fps}.
JNIEXPORT jintArray JNICALL
Java_com_mikimn_droiduvc_NativeUvc_start(JNIEnv *env, jobject, jlong handle,
                                                  jobject surface, jint width, jint height,
                                                  jint fps, jlong interval100ns, jint preferredFormat, jobject frameCallback, jboolean optimizeBandwidth) {
    auto *cam = reinterpret_cast<Camera *>(handle);
    uvc_stop_streaming(cam->devh);
    releaseWindow(cam);
    clearFrameCallback(env, cam);
    if (frameCallback) {
        jclass callbackClass = env->GetObjectClass(frameCallback);
        cam->frameCallbackMethod = env->GetMethodID(callbackClass, "onFrame", "([BIII)V");
        if (!cam->frameCallbackMethod) return nullptr;
        cam->frameCallback = env->NewGlobalRef(frameCallback);
        if (!cam->frameCallback) return nullptr;
    }

    if (interval100ns < 0 || static_cast<uint64_t>(interval100ns) > UINT32_MAX) {
        env->ThrowNew(env->FindClass("java/lang/IllegalArgumentException"), "Invalid UVC frame interval");
        return nullptr;
    }
    uvc_stream_ctrl_t ctrl;
    uvc_error_t err = getStreamCtrl(cam->devh, &ctrl, width, height, fps, preferredFormat, static_cast<uint32_t>(interval100ns));
    if (err != UVC_SUCCESS) {
        LOGE("No usable stream mode for %dx%d@%d", width, height, fps);
        throwIOException(env, "Unsupported stream mode", err);
        return nullptr;
    }

    if (optimizeBandwidth && preferredFormat == droiduvc::kYuyv && cam->devh->info->config &&
        ctrl.bInterfaceNumber < cam->devh->info->config->bNumInterfaces &&
        cam->devh->info->config->interface[ctrl.bInterfaceNumber].num_altsetting > 1) {
        auto *usbHandle = uvc_get_libusb_handle(cam->devh);
        const int speed = usbHandle ? libusb_get_device_speed(libusb_get_device(usbHandle)) : LIBUSB_SPEED_UNKNOWN;
        if (speed >= LIBUSB_SPEED_HIGH) {
            const uint32_t requested = ctrl.dwMaxPayloadTransferSize;
            ctrl.dwMaxPayloadTransferSize = droiduvc::yuyvPayloadSize(width, height, ctrl.dwFrameInterval, requested);
            LOGI("USB YUYV payload: reported=%u estimated=%u", requested, ctrl.dwMaxPayloadTransferSize);
        }
    }

    uvc_frame_desc_t *frame_desc = uvc_find_frame_desc(cam->devh, ctrl.bFormatIndex, ctrl.bFrameIndex);
    if (frame_desc) {
        width = frame_desc->wWidth;
        height = frame_desc->wHeight;
    }

    ANativeWindow *window = surface ? ANativeWindow_fromSurface(env, surface) : nullptr;
    if (surface && !window) {
        env->ThrowNew(env->FindClass("java/io/IOException"), "Surface is not valid");
        return nullptr;
    }
    cam->failedFrames = 0;
    if (window) {
      ANativeWindow_setBuffersGeometry(window, width, height, WINDOW_FORMAT_RGBX_8888);
      {
        std::lock_guard<std::mutex> lock(cam->mutex);
        cam->window = window;
      }
    }

    err = uvc_start_streaming(cam->devh, &ctrl, onFrame, cam, 0);
    if (err != UVC_SUCCESS) {
        releaseWindow(cam);
        LOGE("uvc_start_streaming failed: %s", uvc_strerror(err));
        if (err == UVC_ERROR_OTHER) {
            env->ThrowNew(env->FindClass("java/io/IOException"),
                "USB camera could not start (error -99). USB bandwidth may be exhausted; try a lower resolution or frame rate, or fewer cameras.");
        } else {
            throwIOException(env, "Failed to start streaming", err);
        }
        return nullptr;
    }
    const uvc_format_desc_t *negotiated = findFormat(cam->devh, ctrl.bFormatIndex);
    const bool ranged = frame_desc && frame_desc->intervals == nullptr && frame_desc->dwMinFrameInterval &&
        frame_desc->dwMinFrameInterval <= frame_desc->dwMaxFrameInterval;
    const jint mode[9] = {negotiated ? classifyFormat(negotiated) : droiduvc::kOtherFormat, width, height,
        droiduvc::intervalToFps(ctrl.dwFrameInterval), static_cast<jint>(ctrl.dwFrameInterval),
        static_cast<jint>(ranged ? frame_desc->dwMinFrameInterval : 0),
        static_cast<jint>(ranged ? frame_desc->dwMaxFrameInterval : 0),
        static_cast<jint>(ranged ? frame_desc->dwFrameIntervalStep : 0),
        static_cast<jint>(ranged ? frame_desc->dwDefaultFrameInterval : 0)};
    jintArray result = env->NewIntArray(9);
    if (result == nullptr) return nullptr;  // OutOfMemoryError is already pending
    env->SetIntArrayRegion(result, 0, 9, mode);
    return result;
}

// Returns {cameraTerminalId, cameraControlsBitmap, processingUnitId, processingControlsBitmap}; a missing
// terminal/unit is reported as id 0 and an empty bitmap.
JNIEXPORT jintArray JNICALL
Java_com_mikimn_droiduvc_NativeUvc_controlInfo(JNIEnv *env, jobject, jlong handle) {
    auto *cam = reinterpret_cast<Camera *>(handle);
    const uvc_input_terminal_t *terminal = uvc_get_camera_terminal(cam->devh);
    const uvc_processing_unit_t *unit = uvc_get_processing_units(cam->devh);
    const jint info[4] = {
        terminal ? terminal->bTerminalID : 0,
        terminal ? static_cast<jint>(terminal->bmControls & 0xFFFFFFFFu) : 0,
        unit ? unit->bUnitID : 0,
        unit ? static_cast<jint>(unit->bmControls & 0xFFFFFFFFu) : 0,
    };
    jintArray result = env->NewIntArray(4);
    if (result == nullptr) return nullptr;  // OutOfMemoryError is already pending
    env->SetIntArrayRegion(result, 0, 4, info);
    return result;
}

// GET_* request (`request` is the UVC request code, e.g. 0x81 = GET_CUR) of a control; returns the bytes read.
JNIEXPORT jbyteArray JNICALL
Java_com_mikimn_droiduvc_NativeUvc_getControl(JNIEnv *env, jobject, jlong handle, jint unit,
                                                 jint selector, jint request, jint length) {
    auto *cam = reinterpret_cast<Camera *>(handle);
    std::vector<uint8_t> buf(static_cast<size_t>(length));
    const int ret = controlTransfer(cam->devh, kGetClassInterface, static_cast<uint8_t>(request), unit, selector,
                                    buf.data(), length);
    if (ret < 0) {
        throwControlException(env, ret);
        return nullptr;
    }
    jbyteArray result = env->NewByteArray(ret);
    if (result == nullptr) return nullptr;  // OutOfMemoryError is already pending
    env->SetByteArrayRegion(result, 0, ret, reinterpret_cast<const jbyte *>(buf.data()));
    return result;
}

JNIEXPORT void JNICALL
Java_com_mikimn_droiduvc_NativeUvc_setControl(JNIEnv *env, jobject, jlong handle, jint unit,
                                                 jint selector, jbyteArray data) {
    auto *cam = reinterpret_cast<Camera *>(handle);
    const jsize length = env->GetArrayLength(data);
    std::vector<uint8_t> buf(static_cast<size_t>(length));
    env->GetByteArrayRegion(data, 0, length, reinterpret_cast<jbyte *>(buf.data()));
    const int ret = controlTransfer(cam->devh, kSetClassInterface, UVC_SET_CUR, unit, selector, buf.data(), length);
    if (ret < 0) throwControlException(env, ret);
}

// Reads the device descriptor of the open device without reopening it; false if it cannot be read.
bool readDeviceDescriptor(Camera *cam, libusb_device_handle **usb, libusb_device_descriptor *desc) {
    *usb = uvc_get_libusb_handle(cam->devh);
    libusb_device *device = *usb ? libusb_get_device(*usb) : nullptr;
    return device != nullptr && libusb_get_device_descriptor(device, desc) == 0;
}

// Returns {vendorId, productId, bcdUVC}; the ids are -1 when the device descriptor cannot be read.
JNIEXPORT jintArray JNICALL
Java_com_mikimn_droiduvc_NativeUvc_deviceInfo(JNIEnv *env, jobject, jlong handle) {
    auto *cam = reinterpret_cast<Camera *>(handle);
    libusb_device_handle *usb = nullptr;
    libusb_device_descriptor desc{};
    const bool ok = readDeviceDescriptor(cam, &usb, &desc);
    const jint info[3] = {ok ? desc.idVendor : -1, ok ? desc.idProduct : -1, cam->devh->info->ctrl_if.bcdUVC};
    jintArray result = env->NewIntArray(3);
    if (result == nullptr) return nullptr;  // OutOfMemoryError is already pending
    env->SetIntArrayRegion(result, 0, 3, info);
    return result;
}

// Returns {manufacturer, product, serialNumber}; a string the device does not provide (or that cannot be read
// over the already-open handle) is null.
JNIEXPORT jobjectArray JNICALL
Java_com_mikimn_droiduvc_NativeUvc_deviceStrings(JNIEnv *env, jobject, jlong handle) {
    auto *cam = reinterpret_cast<Camera *>(handle);
    libusb_device_handle *usb = nullptr;
    libusb_device_descriptor desc{};
    const bool ok = readDeviceDescriptor(cam, &usb, &desc);
    const uint8_t indexes[3] = {desc.iManufacturer, desc.iProduct, desc.iSerialNumber};
    jclass stringClass = env->FindClass("java/lang/String");
    if (stringClass == nullptr) return nullptr;
    jobjectArray result = env->NewObjectArray(3, stringClass, nullptr);
    if (result == nullptr) return nullptr;
    for (int i = 0; ok && i < 3; i++) {
        unsigned char buf[256];
        if (indexes[i] != 0 && libusb_get_string_descriptor_ascii(usb, indexes[i], buf, sizeof(buf)) > 0) {
            jstring text = env->NewStringUTF(reinterpret_cast<const char *>(buf));
            env->SetObjectArrayElement(result, i, text);
            env->DeleteLocalRef(text);
        }
    }
    return result;
}

JNIEXPORT void JNICALL
Java_com_mikimn_droiduvc_NativeUvc_stop(JNIEnv *, jobject, jlong handle) {
    auto *cam = reinterpret_cast<Camera *>(handle);
    uvc_stop_streaming(cam->devh);  // joins the callback thread; must not hold the mutex
    releaseWindow(cam);
    if (cam->jvm && cam->frameCallback) {
        JNIEnv *env = nullptr;
        if (cam->jvm->GetEnv(reinterpret_cast<void **>(&env), JNI_VERSION_1_6) == JNI_OK) clearFrameCallback(env, cam);
    }
}

JNIEXPORT void JNICALL
Java_com_mikimn_droiduvc_NativeUvc_close(JNIEnv *, jobject, jlong handle) {
    auto *cam = reinterpret_cast<Camera *>(handle);
    uvc_stop_streaming(cam->devh);
    releaseWindow(cam);
    if (cam->jvm && cam->frameCallback) {
        JNIEnv *env = nullptr;
        if (cam->jvm->GetEnv(reinterpret_cast<void **>(&env), JNI_VERSION_1_6) == JNI_OK) clearFrameCallback(env, cam);
    }
    uvc_close(cam->devh);
    uvc_exit(cam->ctx);
    delete cam;
}

}  // extern "C"
