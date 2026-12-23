fn main() {
    // Named here, these commands are refused to every page that capabilities/ does not grant them to.
    const COMMANDS: &[&str] = &["choose_workspace", "deepseek_key", "companion", "language", "window_button", "drag_header", "zoom", "shortcuts", "mya_move", "mya_moved", "mya_scale", "mya_menu"];
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS))).expect("tauri-build");
}
