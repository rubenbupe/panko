# Full flavor only (see build.gradle.kts productFlavors).

# MediaPipe Tasks (camera hands-free, src/full/…/MediaPipeHandsFree.kt): the native graph calls back into Java through JNI
# and reads its options as protobuf messages by reflection, and the AARs ship no consumer rules.
-keep class com.google.mediapipe.** { *; }
-keep class com.google.protobuf.** { *; }
-dontwarn com.google.mediapipe.**
-dontwarn com.google.protobuf.**
