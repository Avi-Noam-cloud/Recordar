# Keep Kotlinx Serialization and Firebase Firestore models intact
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class com.recordar.android.model.** { *; }
