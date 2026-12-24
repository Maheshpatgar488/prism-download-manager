-keep class dev.prism.manager.** { *; }
-keepclassmembers class dev.prism.manager.** {
    native <methods>;
    @app.tauri.annotation.Command <methods>;
    @app.tauri.annotation.ActivityCallback <methods>;
    @app.tauri.annotation.PermissionCallback <methods>;
}
-keep class app.tauri.** { *; }
-keep class org.rustls.** { *; }
