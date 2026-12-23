//! Mya: a transparent window of her own, in front of the others, that never takes the keyboard. What
//! desktop/macos/Companion.swift does on the Mac; her drawing is the shared companion/ folder.
use crate::{words::say, State};
use std::{sync::Mutex, time::Instant};
use tauri::{
    menu::{CheckMenuItem, ContextMenu, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    webview::PageLoadEvent,
    AppHandle, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
};

pub const LABEL: &str = "mya";
const SIZES: [(&str, f64); 3] = [("mya-286", 286.0), ("mya-396", 396.0), ("mya-528", 528.0)];

#[derive(Default)]
pub struct Activity {
    now: Mutex<(String, Option<Instant>)>,
    /// Where she was when a drag began.
    from: Mutex<Option<PhysicalPosition<i32>>>,
    // Unrounded height and original anchor (twice the horizontal centre, bottom).
    zoom: Mutex<Option<(f64, i32, i32)>>,
}

fn window(app: &AppHandle) -> Option<WebviewWindow> { app.get_webview_window(LABEL) }
fn size(height: f64) -> LogicalSize<f64> { LogicalSize::new((height * 1040.0 / 1760.0).round(), height) }

/// Shows or hides her as the settings say.
pub fn apply(app: &AppHandle) {
    let state = app.state::<State>();
    let settings = state.settings.get();
    if !settings.mya_visible { if let Some(window) = window(app) { let _ = window.destroy(); } return; }
    let mya = match window(app) { Some(window) => window, None => match create(app) { Ok(window) => window, Err(error) => return eprintln!("Mya: {error}") } };
    let _ = mya.set_always_on_top(settings.mya_floating);
    let _ = mya.set_ignore_cursor_events(settings.mya_pass_through);
}

fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let state = app.state::<State>();
    let settings = state.settings.get();
    let mya = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("companion/desktop.html".into()))
        .title("Mya").initialization_script(include_str!("../shell/mya.js")).data_directory(state.variant.data.join("webview"))
        .inner_size(size(settings.mya_height).width, settings.mya_height)
        .transparent(true).decorations(false).shadow(false).resizable(false).skip_taskbar(true).focused(false).focusable(false).visible(false)
        .on_page_load(|window, payload| if payload.event() == PageLoadEvent::Finished { show_activity(window.app_handle()) })
        .build()?;
    // Where she was, if that is still on a screen.
    let place = settings.mya_place.map(|(x, y)| PhysicalPosition::new(x, y)).filter(|at| {
        mya.available_monitors().unwrap_or_default().iter().any(|monitor| {
            let (from, extent) = (monitor.position(), monitor.size());
            at.x >= from.x - 40 && at.y >= from.y - 40 && at.x < from.x + extent.width as i32 - 40 && at.y < from.y + extent.height as i32 - 40
        })
    });
    match place { Some(at) => mya.set_position(at)?, None => to_corner(&mya)? }
    mya.show()?;
    Ok(mya)
}

fn to_corner(mya: &WebviewWindow) -> tauri::Result<()> {
    let Some(monitor) = mya.primary_monitor()? else { return Ok(()) };
    let (area, scale, own) = (monitor.work_area(), monitor.scale_factor(), mya.outer_size()?);
    mya.set_position(PhysicalPosition::new(area.position.x + area.size.width as i32 - own.width as i32 - (18.0 * scale) as i32,
        area.position.y + area.size.height as i32 - own.height as i32 - (12.0 * scale) as i32))
}
fn remember(app: &AppHandle) {
    let Some(at) = window(app).and_then(|mya| mya.outer_position().ok()) else { return };
    app.state::<State>().settings.change(|values| values.mya_place = Some((at.x, at.y)));
}

/// To a height, her feet staying where they are.
fn scale_to(app: &AppHandle, height: f64) -> tauri::Result<()> {
    resize(app, Some(height), 1.0, true)
}
fn resize(app: &AppHandle, height: Option<f64>, step: f64, finish: bool) -> tauri::Result<()> {
    let Some(mya) = window(app) else { return Ok(()) };
    let factor = mya.scale_factor()?;
    let limit = mya.current_monitor()?.map_or(900.0, |monitor| (monitor.work_area().size.height as f64 / factor).min(900.0));
    let (at, before) = (mya.outer_position()?, mya.outer_size()?);
    let state = app.state::<State>();
    let mut zoom = state.activity.zoom.lock().unwrap();
    let (previous, centre, bottom) = zoom.unwrap_or((state.settings.get().mya_height, at.x * 2 + before.width as i32, at.y + before.height as i32));
    let target = height.unwrap_or(previous * step).clamp(220.0, limit);
    let next = size(target.round());
    let after = next.to_physical::<u32>(factor);
    let place = PhysicalPosition::new((centre - after.width as i32) / 2, bottom - after.height as i32);
    if after != before || at != place {
        crate::platform::resize_mya(&mya, place, after)?;
    }
    *zoom = (!finish).then_some((target, centre, bottom));
    if finish {
        state.settings.change(|values| {
            values.mya_height = next.height;
            values.mya_place = Some((place.x, place.y));
        });
    }
    Ok(())
}

pub fn receive(app: &AppHandle, value: &str) {
    let result = matches!(value, "done" | "failed").then(Instant::now);
    *app.state::<State>().activity.now.lock().unwrap() = (value.to_string(), result);
    show_activity(app);
}
fn show_activity(app: &AppHandle) {
    let state = app.state::<State>();
    let (value, since) = state.activity.now.lock().unwrap().clone();
    // A result is shown for as long as her page shows it, not again when she reappears.
    let value = if value.is_empty() || since.is_some_and(|since| since.elapsed().as_secs_f32() > 4.4) { "idle".to_string() } else { value };
    if let Some(mya) = window(app) { let _ = mya.eval(format!("window.dispatchEvent(new CustomEvent('mage-status', {{detail: {}}}))", serde_json::to_string(&value).unwrap())); }
}

pub fn set_visible(app: &AppHandle, visible: bool) {
    app.state::<State>().settings.change(|values| values.mya_visible = visible);
    apply(app);
    crate::changed(app);
    if let Some(main) = app.get_webview_window("main") { let _ = main.eval(format!("window.dispatchEvent(new CustomEvent('rymoux:companion', {{detail: {visible}}}))")); }
}

/// Her options, for the tray. Letting clicks through is only here: once it is on she gets no clicks to turn it off with.
pub fn options(app: &AppHandle) -> tauri::Result<Submenu<Wry>> {
    let values = app.state::<State>().settings.get();
    let menu = Submenu::with_id(app, "mya-options", say("Mya 选项", "Mya options"), true)?;
    menu.append(&CheckMenuItem::with_id(app, "mya-floating", say("窗口置顶", "Keep in front"), true, values.mya_floating, None::<&str>)?)?;
    menu.append(&CheckMenuItem::with_id(app, "mya-pass-through", say("鼠标穿透", "Let clicks through"), true, values.mya_pass_through, None::<&str>)?)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    for item in sizes(app)? { menu.append(item.as_ref())?; }
    Ok(menu)
}
fn sizes(app: &AppHandle) -> tauri::Result<Vec<Box<dyn IsMenuItem<Wry>>>> {
    let values = app.state::<State>().settings.get();
    let mut items: Vec<Box<dyn IsMenuItem<Wry>>> = Vec::new();
    let names = [say("小", "Small"), say("中", "Medium"), say("大", "Large")];
    for ((id, height), name) in SIZES.into_iter().zip(names) { items.push(Box::new(CheckMenuItem::with_id(app, id, name, values.mya_visible, (values.mya_height - height).abs() < 1.0, None::<&str>)?)); }
    for (id, name) in [("mya-larger", say("放大", "Larger")), ("mya-smaller", say("缩小", "Smaller")), ("mya-corner", say("移回右下角", "Back to the lower right"))] {
        items.push(Box::new(MenuItem::with_id(app, id, name, values.mya_visible, None::<&str>)?));
    }
    Ok(items)
}
/// Whether the menu item was one of hers.
pub fn menu_event(app: &AppHandle, id: &str) -> bool {
    let state = app.state::<State>();
    match id {
        "mya-visible" => { let shown = state.settings.get().mya_visible; set_visible(app, !shown); return true }
        "mya-floating" => state.settings.change(|values| values.mya_floating = !values.mya_floating),
        "mya-pass-through" => state.settings.change(|values| values.mya_pass_through = !values.mya_pass_through),
        "mya-larger" => { let _ = scale_to(app, state.settings.get().mya_height * 1.15); }
        "mya-smaller" => { let _ = scale_to(app, state.settings.get().mya_height / 1.15); }
        "mya-corner" => { if let Some(mya) = window(app) { let _ = to_corner(&mya); remember(app); } }
        _ => match SIZES.iter().find(|size| size.0 == id) { Some(size) => { let _ = scale_to(app, size.1); } None => return false },
    }
    apply(app);
    crate::changed(app);
    true
}

#[tauri::command]
pub fn mya_moved(app: AppHandle, state: tauri::State<State>) {
    *state.activity.from.lock().unwrap() = window(&app).and_then(|mya| mya.outer_position().ok());
    remember(&app);
}
/// She follows the pointer: `x` and `y` are how far it went since the drag began.
#[tauri::command]
pub fn mya_move(app: AppHandle, state: tauri::State<State>, x: f64, y: f64) -> tauri::Result<()> {
    let (Some(mya), Some(from)) = (window(&app), *state.activity.from.lock().unwrap()) else { return Ok(()) };
    let scale = mya.scale_factor()?;
    mya.set_position(PhysicalPosition::new(from.x + (x * scale) as i32, from.y + (y * scale) as i32))
}
#[tauri::command]
pub fn mya_scale(app: AppHandle, factor: f64, finish: bool) -> tauri::Result<()> { resize(&app, None, factor, finish) }
#[tauri::command]
pub fn mya_menu(app: AppHandle) -> tauri::Result<()> {
    let Some(mya) = window(&app) else { return Ok(()) };
    let menu = Menu::new(&app)?;
    menu.append(&MenuItem::with_id(&app, "open", say("打开 Rymoux", "Open Rymoux"), true, None::<&str>)?)?;
    menu.append(&PredefinedMenuItem::separator(&app)?)?;
    let size = Submenu::new(&app, say("大小", "Size"), true)?;
    for item in sizes(&app)? { size.append(item.as_ref())?; }
    menu.append(&size)?;
    menu.append(&CheckMenuItem::with_id(&app, "mya-floating", say("窗口置顶", "Keep in front"), true, app.state::<State>().settings.get().mya_floating, None::<&str>)?)?;
    menu.append(&PredefinedMenuItem::separator(&app)?)?;
    menu.append(&MenuItem::with_id(&app, "mya-visible", say("隐藏 Mya", "Hide Mya"), true, None::<&str>)?)?;
    menu.popup(mya.as_ref().window())
}
