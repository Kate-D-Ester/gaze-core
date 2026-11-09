# MediaPipe's native code and Protobuf Lite access Java members by name.
-keep class com.google.mediapipe.** { *; }
-keep class * extends com.google.protobuf.GeneratedMessageLite { *; }
# Flogger determines its caller from class names on the stack.
-keep class com.google.common.flogger.** { *; }
# These types are referenced only by optional MediaPipe APIs absent from tasks-vision.
-dontwarn com.google.auto.value.extension.memoized.Memoized
-dontwarn com.google.mediapipe.proto.CalculatorProfileProto$CalculatorProfile
-dontwarn com.google.mediapipe.proto.GraphTemplateProto$CalculatorGraphTemplate
