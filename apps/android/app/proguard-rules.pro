# JNA and UniFFI bindings rely on reflection for native library loading,
# struct field layout, and Rust-to-Kotlin callback interfaces.
-dontwarn java.awt.*
-keep class com.sun.jna.** { *; }
-keep class * implements com.sun.jna.** { *; }
-keep class * extends com.sun.jna.Structure { *; }
-keep class uniffi.** { *; }
