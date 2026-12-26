//! Rymoux for Windows: only the shell around the shared page and service, as desktop/macos is on the Mac. It starts and
//! ends the service, and gives the page its window, notifications, folder choosing, links, tray and keys.
//! It also runs on the Mac, for trying it there: with its own port and a data folder of its own (see docs/windows.md).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod platform;
mod server;
mod settings;
mod words;

use serde::Deserialize;
use server::Server;
use std::{path::PathBuf, sync::{Mutex, OnceLock}};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};
use words::say;

/// What tells this Rymoux from another on the same computer. Set from outside only for tests and for trying the shell.
pub struct Variant { pub port: u16, pub data: PathBuf, pub version: String }
struct State {
    variant: Variant,
    settings: settings::Settings,
    server: OnceLock<Server>,
    /// A rymoux:// link that came before the page.
    pending: Mutex<Option<[String; 2]>>,
    page_ready: Mutex<bool>,
    quit_check: Mutex<QuitCheck>,
    quitting: Mutex<bool>,
}
impl State {
    fn origin(&self) -> String { format!("http://127.0.0.1:{}/", self.variant.port) }
}

fn main() {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    // The service calls this program for what only a desktop program can do.
    if let Some(code) = platform::command(&arguments) { std::process::exit(code) }
    let mut context = tauri::generate_context!();
    let trial = !cfg!(windows);
    // On a Mac the installed Rymoux has this name already.
    if trial { context.config_mut().identifier = "local.rymoux.shell-trial".into(); }
    let custom_data = std::env::var_os("RYMOUX_SHELL_DATA").map(PathBuf::from);
    let mut window_state = tauri_plugin_window_state::Builder::default();
    // A local test with its own data and WebView must not load or save the installed app's layout.
    if cfg!(windows) {
        if let Some(data) = custom_data.as_ref().filter(|path| path.is_absolute()) {
            window_state = window_state.with_filename(data.join(".window-state.json").to_string_lossy().into_owned());
        }
    }
    let variant = Variant {
        port: std::env::var("RYMOUX_SHELL_PORT").ok().and_then(|port| port.parse().ok()).unwrap_or(if trial { 4337 } else { 4317 }),
        data: custom_data.unwrap_or_else(platform::data_folder),
        version: format!("Rymoux {}", context.package_info().version),
    };
    let settings = settings::Settings::read(variant.data.join("shell.json"));
    words::set(&settings.get().language);
    let state = State { variant, settings, server: OnceLock::new(), pending: Mutex::new(None), page_ready: Mutex::new(false), quit_check: Default::default(), quitting: Mutex::new(false) };

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, arguments, _| { show(app); follow(app, &arguments); }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(window_state.build())
        .manage(state)
        .invoke_handler(tauri::generate_handler![choose_workspace, language, window_button, drag_header, zoom, shortcuts])
        .on_menu_event(|app, event| menu_event(app, event.id().as_ref()))
        .setup(move |app| {
            let app = app.handle();
            platform::identify(&app.config().identifier);
            main_window(app)?;
            // Start WebView2 outside the kill-on-close job so it can finish flushing the
            // profile after the last window closes. The service and its agents belong to it.
            platform::own_children();
            tray(app)?;
            start(app);
            follow(app, &arguments);
            Ok(())
        })
        .build(context).expect("Rymoux could not start")
        .run(|app, event| if let RunEvent::Exit = event { if let Some(server) = app.state::<State>().server.get() { server.stop() } });
}

fn main_window(app: &AppHandle) -> tauri::Result<()> {
    let state = app.state::<State>();
    let origin = state.origin();
    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("start.html".into()))
        .title("Rymoux").inner_size(1160.0, 780.0).min_inner_size(600.0, 420.0).center().decorations(false).shadow(true)
        // The page takes dropped files itself, as in a browser.
        .disable_drag_drop_handler()
        .data_directory(state.variant.data.join("webview"))
        .initialization_script(include_str!("../shell/page.js"))
        .on_navigation(move |url| {
            let own = url.as_str().starts_with(&origin) || url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost") || url.as_str() == "about:blank";
            if !own { outside(url) }
            own
        })
        .on_new_window(|url, _| { outside(&url); NewWindowResponse::Deny })
        .on_page_load(|window, payload| if payload.event() == PageLoadEvent::Finished && payload.url().host_str() == Some("127.0.0.1") {
            let app = window.app_handle();
            *app.state::<State>().page_ready.lock().unwrap() = true;
            open_pending(app);
        })
        .build()?;
    let _ = window.set_zoom(state.settings.get().zoom);
    platform::prepare_webview(&window);
    let handle = app.clone();
    window.on_window_event(move |event| match event {
        // Closing the window ends Rymoux, as on the Mac.
        WindowEvent::CloseRequested { api, .. } => { api.prevent_close(); quit(&handle) }
        WindowEvent::Resized(_) => maximized(&handle),
        _ => {}
    });
    Ok(())
}
fn page(app: &AppHandle) -> Option<WebviewWindow> { app.get_webview_window("main") }
fn maximized(app: &AppHandle) {
    if let Some(window) = page(app) { let _ = window.eval(format!("window.__rymouxMaximized?.({})", window.is_maximized().unwrap_or(false))); }
}
/// A web or mail address, opened with the user's own program.
fn outside(url: &Url) { if matches!(url.scheme(), "http" | "https" | "mailto") { platform::open_outside(url) } }
fn show(app: &AppHandle) {
    if let Some(window) = page(app) { let _ = window.unminimize(); let _ = window.show(); let _ = window.set_focus(); }
}
/// In the page: an event the Mac's menus send as well.
fn tell(app: &AppHandle, event: &str) { show(app); if let Some(window) = page(app) { let _ = window.eval(format!("window.dispatchEvent(new Event('rymoux:{event}'))")); } }

// The close button, Alt+F4 and the tray share this check. A second close with no answer
// asks the user. A late reply to the first close must never override that choice.
#[derive(Default)]
struct QuitCheck { id: u32, waiting: bool, asking: bool }
#[derive(Debug, PartialEq)]
enum QuitStep { Check(u32), Ask, Ignore }
impl QuitCheck {
    fn start(&mut self) -> QuitStep {
        if self.asking { return QuitStep::Ignore; }
        if self.waiting {
            self.waiting = false;
            self.asking = true;
            return QuitStep::Ask;
        }
        self.id += 1;
        self.waiting = true;
        QuitStep::Check(self.id)
    }
    fn answered(&mut self, request: Option<u32>) -> bool {
        if !self.waiting || request != Some(self.id) { return false; }
        self.waiting = false;
        true
    }
}
fn quit(app: &AppHandle) {
    let state = app.state::<State>();
    if !cfg!(windows) || !*state.page_ready.lock().unwrap() { return finish_quit(app); }
    let Some(window) = page(app) else { return finish_quit(app); };
    let step = state.quit_check.lock().unwrap().start();
    match step {
        QuitStep::Check(id) => { let _ = window.eval(format!("window.__rymouxQuit({id})")); }
        QuitStep::Ignore => {}
        QuitStep::Ask => {
            let _ = window.eval("window.__rymouxCancelQuit()");
            show(app);
            let again = say("重新检查", "Check again");
            let leave = say("仍然退出", "Quit anyway");
            let handle = app.clone();
            app.dialog().message(say("编辑器还没有确认保存。现在退出可能丢失未保存的改动。", "The editor has not confirmed the save. Quitting now may lose unsaved changes."))
                .parent(&window).kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::YesNoCancelCustom(again.clone(), leave.clone(), say("取消退出", "Cancel")))
                .show_with_result(move |answer| {
                    let app = handle.clone();
                    let _ = handle.run_on_main_thread(move || {
                        app.state::<State>().quit_check.lock().unwrap().asking = false;
                        if answer == MessageDialogResult::Custom(leave) { finish_quit(&app); }
                        else if answer == MessageDialogResult::Custom(again) { quit(&app); }
                    });
                });
        }
    }
}
fn finish_quit(app: &AppHandle) {
    *app.state::<State>().quitting.lock().unwrap() = true;
    if let Some(window) = page(app) { let _ = window.hide(); }
    app.exit(0);
}

// ---------- the service
/// Without the `\\?\` that Windows puts before a resolved path: Node takes that for another file than the one it names.
fn plain(path: PathBuf) -> PathBuf {
    match path.to_str().and_then(|text| text.strip_prefix(r"\\?\")) { Some(rest) if !rest.starts_with("UNC") => PathBuf::from(rest), _ => path }
}
fn start(app: &AppHandle) {
    status(app, &say("正在启动 Rymoux…", "Waking Rymoux…"));
    let state = app.state::<State>();
    let folder = std::env::var_os("RYMOUX_SHELL_APP").filter(|_| cfg!(debug_assertions)).map(PathBuf::from).or_else(|| app.path().resource_dir().ok().map(|folder| plain(folder).join("app")));
    let (lines, ending) = (app.clone(), app.clone());
    let started = folder.ok_or_else(|| std::io::Error::other("resources")).and_then(|folder| Server::start(&state.variant, folder,
        move |line| { let app = lines.clone(); let _ = lines.run_on_main_thread(move || received(&app, &line)); },
        move |code| { let app = ending.clone(); let _ = ending.run_on_main_thread(move || gone(&app, code)); }));
    match started {
        Ok(server) => { let _ = state.server.set(server); }
        Err(error) => status(app, &format!("{}\n{error}", say("无法启动本地服务。", "The local service could not start."))),
    }
}
/// On the screen before the page.
fn status(app: &AppHandle, text: &str) {
    let script = format!("(() => {{ const show = () => {{ const place = document.getElementById('status'); if (place) place.textContent = {}; }}; document.readyState === 'loading' ? addEventListener('DOMContentLoaded', show) : show(); }})()", serde_json::to_string(text).unwrap());
    if let Some(window) = page(app) { let _ = window.eval(script); }
}
fn gone(app: &AppHandle, code: i32) {
    let state = app.state::<State>();
    if *state.quitting.lock().unwrap() { return; }
    *state.page_ready.lock().unwrap() = false;
    if let Some(window) = page(app) { let _ = window.navigate(start_page(&window)); }
    let text = say("本地服务已退出（{code}）。请退出之前启动的 Rymoux，再重新打开应用。", "The local service has ended ({code}). Quit any Rymoux started earlier, then open the app again.").replace("{code}", &code.to_string());
    let app = app.clone();
    // Once that screen is there.
    std::thread::spawn(move || { std::thread::sleep(std::time::Duration::from_millis(600)); let _ = app.clone().run_on_main_thread(move || status(&app, &text)); });
}
fn start_page(window: &WebviewWindow) -> Url {
    let own = if cfg!(windows) { "http://tauri.localhost/start.html" } else { "tauri://localhost/start.html" };
    own.parse().unwrap_or_else(|_| window.url().unwrap())
}

#[derive(Deserialize)]
struct Notice { id: String, state: String, #[serde(default)] title: String }

fn received(app: &AppHandle, line: &str) {
    let state = app.state::<State>();
    if let Some(text) = line.strip_prefix("notice ") { if let Ok(notice) = serde_json::from_str::<Notice>(text) { notify(app, notice) } return; }
    if *state.page_ready.lock().unwrap() { return; }
    let prefix = format!("rymoux {}?token=", state.origin());
    let address = line.strip_prefix(&prefix).filter(|token| token.len() == 64 && token.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .and_then(|_| line.strip_prefix("rymoux ")).and_then(|address| address.parse::<Url>().ok());
    match (address, page(app)) {
        (Some(address), Some(window)) => { let _ = window.navigate(address); }
        _ => status(app, &say("未能验证 Rymoux 本地服务的启动地址。", "The address of Rymoux’s local service could not be verified.")),
    }
}

fn uuid(text: &str) -> bool { text.len() == 36 && text.char_indices().all(|(at, c)| if matches!(at, 8 | 13 | 18 | 23) { c == '-' } else { c.is_ascii_hexdigit() }) }
fn notify(app: &AppHandle, notice: Notice) {
    if !uuid(&notice.id) { return; }
    platform::forget_notice(&app.config().identifier, &notice.id);
    let text = match notice.state.as_str() {
        "permission" => say("正在等待权限确认", "Waiting for your approval"),
        "complete" => say("已完成回复", "The reply is ready"),
        "failed" => say("回复出错", "The reply ran into an error"),
        "delegations" => say("已连续自动续到上限，下派结果在等你处理", "Results are waiting for you; they are no longer passed on automatically"),
        _ => return,
    };
    let attended = page(app).is_some_and(|window| window.is_focused().unwrap_or(false) && !window.is_minimized().unwrap_or(false));
    if attended || *app.state::<State>().quitting.lock().unwrap() { return; }
    let title = match notice.title.as_str() {
        "新会话" => say("新会话", "New conversation"), "会话" => say("会话", "Conversation"), "下派" => say("下派", "Delegate"), title => title.to_string(),
    };
    let (handle, id) = (app.clone(), notice.id.clone());
    platform::notice(&app.config().identifier, &notice.id, &title, &text, move || {
        let (app, id) = (handle.clone(), id.clone());
        let _ = handle.run_on_main_thread(move || { show(&app); if let Some(window) = page(&app) { let _ = window.eval(format!("window.dispatchEvent(new CustomEvent('rymoux:notice', {{detail: '{id}'}}))")); } });
    });
}

// ---------- links
/// rymoux://message/<conversation>/<message>, as another program (or a second start) hands it over.
fn follow(app: &AppHandle, arguments: &[String]) {
    let Some(rest) = arguments.iter().find_map(|one| one.strip_prefix("rymoux://message/")) else { return };
    let ids: Vec<String> = rest.trim_end_matches('/').split('/').map(str::to_lowercase).collect();
    if let [conversation, message] = &ids[..] { if uuid(conversation) && uuid(message) {
        *app.state::<State>().pending.lock().unwrap() = Some([conversation.clone(), message.clone()]);
        show(app);
        open_pending(app);
    } }
}
fn open_pending(app: &AppHandle) {
    let state = app.state::<State>();
    if !*state.page_ready.lock().unwrap() { return; }
    let Some(ids) = state.pending.lock().unwrap().take() else { return };
    if let Some(window) = page(app) { let _ = window.eval(format!("window.rymouxSource = {}; window.dispatchEvent(new Event('rymoux:source'))", serde_json::to_string(&ids).unwrap())); }
}

// ---------- tray
fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::new(app)?;
    let item = |id: &str, text: String| MenuItem::with_id(app, id, text, true, None::<&str>);
    menu.append(&item("open", say("打开 Rymoux", "Open Rymoux"))?)?;
    menu.append(&item("new-conversation", say("新会话", "New conversation"))?)?;
    menu.append(&item("settings", say("设置…", "Settings…"))?)?;
    menu.append(&item("shortcuts", say("快捷键", "Shortcuts"))?)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&item("quit", say("退出 Rymoux", "Quit Rymoux"))?)?;
    Ok(menu)
}
fn tray(app: &AppHandle) -> tauri::Result<()> {
    TrayIconBuilder::with_id("rymoux").icon(tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?).tooltip("Rymoux").menu(&tray_menu(app)?).show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event { show(tray.app_handle()) })
        .build(app)?;
    Ok(())
}
fn menu_event(app: &AppHandle, id: &str) {
    match id {
        "open" => show(app),
        "new-conversation" | "settings" => tell(app, id),
        "shortcuts" => shortcuts(app.clone()),
        "quit" => quit(app),
        _ => {}
    }
}

// ---------- what the page asks for
#[tauri::command]
async fn choose_workspace(app: AppHandle, window: WebviewWindow, current: String) -> Option<String> {
    let mut dialog = app.dialog().file().set_title(say("选择或新建工作文件夹", "Choose or create a working folder")).set_parent(&window);
    if !current.is_empty() { dialog = dialog.set_directory(current); }
    dialog.blocking_pick_folder().and_then(|folder| folder.into_path().ok()).map(|folder| folder.to_string_lossy().into_owned())
}

#[tauri::command]
fn language(app: AppHandle, state: tauri::State<State>, language: String) {
    if words::set(&language) {
        state.settings.change(|values| values.language = language);
        if let (Some(tray), Ok(menu)) = (app.tray_by_id("rymoux"), tray_menu(&app)) { let _ = tray.set_menu(Some(menu)); }
    }
}
#[tauri::command]
fn window_button(app: AppHandle, window: WebviewWindow, button: String, request: Option<u32>) -> tauri::Result<()> {
    match button.as_str() {
        "minimize" => window.minimize()?,
        "maximize" => if window.is_maximized()? { window.unmaximize()? } else { window.maximize()? },
        "fullscreen" => window.set_fullscreen(!window.is_fullscreen()?)?,
        "close" => window.close()?,
        "saved" | "unsaved" => {
            if app.state::<State>().quit_check.lock().unwrap().answered(request) {
                if button == "saved" { finish_quit(&app); } else { show(&app); }
            }
            return Ok(());
        }
        _ => {}
    }
    maximized(&app);
    Ok(())
}
#[tauri::command]
fn drag_header(window: WebviewWindow) -> tauri::Result<()> { window.start_dragging() }
/// One step larger or smaller; 0: the actual size.
#[tauri::command]
fn zoom(window: WebviewWindow, state: tauri::State<State>, step: i32) -> tauri::Result<()> {
    let value = if step == 0 { 1.0 } else { ((state.settings.get().zoom + f64::from(step) * 0.1).clamp(0.7, 1.6) * 10.0).round() / 10.0 };
    state.settings.change(|values| values.zoom = value);
    window.set_zoom(value)
}
#[tauri::command]
fn shortcuts(app: AppHandle) {
    tell(&app, "commands");
}

#[cfg(test)]
mod tests {
    use super::{QuitCheck, QuitStep};
    #[test]
    fn quit_accepts_only_the_current_page_reply() {
        let mut check = QuitCheck::default();
        assert_eq!(check.start(), QuitStep::Check(1));
        assert!(!check.answered(None));
        assert!(check.answered(Some(1))); // The editor refused. A new close checks again.
        assert_eq!(check.start(), QuitStep::Check(2));
        assert_eq!(check.start(), QuitStep::Ask);
        assert_eq!(check.start(), QuitStep::Ignore);
        assert!(!check.answered(Some(2)));
        check.asking = false; // Cancel the native dialog.
        assert_eq!(check.start(), QuitStep::Check(3));
        assert!(!check.answered(Some(2)));
        assert!(check.answered(Some(3)));
        assert!(!check.answered(Some(3)));
    }
}
