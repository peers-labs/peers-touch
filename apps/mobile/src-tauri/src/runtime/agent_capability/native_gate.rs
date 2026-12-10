//! C/JNI entry points reside in the application library so both mobile linkers
//! retain them. The plugin owns the process-local cancellation observation.

#[cfg(target_os = "ios")]
#[no_mangle]
pub extern "C" fn peers_mobile_capability_permitted(token: u64) -> u8 {
    u8::from(tauri_plugin_peers_platform_permissions::native_action_control::native_action_permitted(token))
}

#[cfg(target_os = "ios")]
#[no_mangle]
pub extern "C" fn peers_mobile_capability_live(token: u64) -> u8 {
    u8::from(tauri_plugin_peers_platform_permissions::native_action_control::native_action_live(token))
}

#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_com_peers_touch_mobile_platformpermissions_PlatformPermissionsPlugin_capabilityPermitted(
    _environment: *mut std::ffi::c_void, _object: *mut std::ffi::c_void, token: i64,
) -> u8 {
    u8::from(token > 0 && tauri_plugin_peers_platform_permissions::native_action_control::native_action_permitted(token as u64))
}

#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_com_peers_touch_mobile_platformpermissions_PlatformPermissionsPlugin_capabilityLive(
    _environment: *mut std::ffi::c_void, _object: *mut std::ffi::c_void, token: i64,
) -> u8 {
    u8::from(token > 0 && tauri_plugin_peers_platform_permissions::native_action_control::native_action_live(token as u64))
}
