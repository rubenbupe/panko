# kotlinx.serialization
-keepattributes *Annotation*, InnerClasses
-keepclassmembers class com.panko.** { *** Companion; }
-keepclasseswithmembers class com.panko.** { kotlinx.serialization.KSerializer serializer(...); }

# MediaPipe Tasks (camera hands-free, ui/cook/HandsFreeCamera.kt): the native graph calls back into Java through JNI
# and reads its options as protobuf messages by reflection, and the AARs ship no consumer rules.
-keep class com.google.mediapipe.** { *; }
-keep class com.google.protobuf.** { *; }
-dontwarn com.google.mediapipe.**
-dontwarn com.google.protobuf.**
