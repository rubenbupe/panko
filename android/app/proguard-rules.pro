# kotlinx.serialization
-keepattributes *Annotation*, InnerClasses
-keepclassmembers class com.panko.** { *** Companion; }
-keepclasseswithmembers class com.panko.** { kotlinx.serialization.KSerializer serializer(...); }
