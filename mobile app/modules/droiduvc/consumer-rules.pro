# Looked up and called from native code (uvc_camera.cpp); renaming them would break JNI.
-keep class com.mikimn.droiduvc.NativeUvc { native <methods>; }
-keep class com.mikimn.droiduvc.ControlException { <init>(java.lang.String, int); }

# The native frame callback is found by name on its runtime implementation.
-keep interface com.mikimn.droiduvc.UvcFrameCallback { void onFrame(byte[], int, int, int); }
