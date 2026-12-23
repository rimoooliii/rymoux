//! Windows itself: the Recycle Bin, programs for a file, the Credential Manager, notifications, WebView2's own settings,
//! and the job that keeps everything Rymoux starts from outliving it.
use std::{os::windows::process::CommandExt, path::{Path, PathBuf}, process::Command};
use tauri::{Url, WebviewWindow};
use webview2_com::{
    take_pwstr,
    Microsoft::Web::WebView2::Win32::{ICoreWebView2File, ICoreWebView2Settings3, ICoreWebView2WebMessageReceivedEventArgs2},
    WebMessageReceivedEventHandler,
};
use windows::{
    core::{Interface, HSTRING, PCWSTR, PWSTR},
    Data::Xml::Dom::XmlDocument,
    Foundation::TypedEventHandler,
    Win32::{
        Foundation::{CloseHandle, ERROR_NOT_FOUND},
        Security::Credentials::{CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC},
        Storage::FileSystem::GetDriveTypeW,
        System::{
            Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, IDataObject, CLSCTX_ALL, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE},
            JobObjects::{AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_BREAKAWAY_OK, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE},
            Threading::{GetCurrentProcess, CREATE_BREAKAWAY_FROM_JOB, CREATE_NO_WINDOW},
        },
        UI::Shell::{
            FileOperation, IAssocHandler, IFileOperation, IShellItem, SHAssocEnumHandlers, SHCreateItemFromParsingName, SetCurrentProcessExplicitAppUserModelID,
            ASSOC_FILTER_RECOMMENDED, BHID_DataObject, FOFX_EARLYFAILURE, FOFX_RECYCLEONDELETE, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT,
        },
    },
    UI::Notifications::{ToastNotification, ToastNotificationManager},
};

type Outcome<T> = Result<T, Box<dyn std::error::Error>>;

// ---------- this program as a command of the service, as the Mac app is
pub fn command(arguments: &[String]) -> Option<i32> {
    let (name, rest) = arguments.split_first()?;
    let done = match (name.as_str(), rest) {
        ("--trash-files", files) => files.iter().try_for_each(|file| recyclable(file, false)).and_then(|()| recycle(files)),
        ("--trash-project-folder", [folder]) => recyclable(folder, true).and_then(|()| recycle(rest)),
        ("--apps-for", [file]) => apps_for(file).map(|list| print!("{list}")),
        ("--open-with", [program, file]) => open_with_apart(program, file),
        ("--open-with-now", [program, file]) => open_with(program, file),
        ("--trash-project-folder" | "--apps-for" | "--open-with" | "--open-with-now", _) => return Some(64),
        _ => return None,
    };
    Some(match done { Ok(()) => 0, Err(error) => { eprintln!("{error}"); 1 } })
}
fn com() { unsafe { let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE); } }
fn item(path: &str) -> Outcome<IShellItem> { Ok(unsafe { SHCreateItemFromParsingName(&HSTRING::from(path), None)? }) }

/// Only what the Recycle Bin can take back: on a disk of this computer, and no link to somewhere else.
fn recyclable(path: &str, folder: bool) -> Outcome<()> {
    const FIXED: u32 = 3;
    let info = std::fs::symlink_metadata(path)?;
    if info.file_type().is_symlink() || info.is_dir() != folder { return Err("not a plain file or folder".into()); }
    let root = Path::new(path).components().next().map(|part| format!("{}\\", part.as_os_str().to_string_lossy())).unwrap_or_default();
    if unsafe { GetDriveTypeW(&HSTRING::from(root)) } != FIXED { return Err("no Recycle Bin on this drive".into()); }
    Ok(())
}
/// To the Recycle Bin or not at all: never a permanent removal.
fn recycle(paths: &[String]) -> Outcome<()> {
    com();
    unsafe {
        let operation: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)?;
        operation.SetOperationFlags(FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT | FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE)?;
        for path in paths { operation.DeleteItem(&item(path)?, None)?; }
        operation.PerformOperations()?;
        if operation.GetAnyOperationsAborted()?.as_bool() { return Err("Windows did not move everything to the Recycle Bin".into()); }
    }
    Ok(())
}

fn taken(text: windows::core::Result<PWSTR>) -> Option<String> {
    let text = text.ok()?;
    unsafe { let own = text.to_string().ok(); CoTaskMemFree(Some(text.0 as _)); own }
}
/// The programs Windows recommends for a kind of file: name, path and the handler that starts it.
fn handlers(file: &str) -> Outcome<Vec<(String, String, IAssocHandler)>> {
    com();
    let Some(extension) = Path::new(file).extension() else { return Ok(Vec::new()) };
    let mut found = Vec::new();
    unsafe {
        let list = SHAssocEnumHandlers(&HSTRING::from(format!(".{}", extension.to_string_lossy())), ASSOC_FILTER_RECOMMENDED)?;
        loop {
            let mut next = [None];
            let mut count = 0;
            if list.Next(&mut next, Some(&mut count)).is_err() || count == 0 { break; }
            if let Some(handler) = next[0].take() { if let (Some(name), Some(path)) = (taken(handler.GetUIName()), taken(handler.GetName())) { found.push((name, path, handler)); } }
        }
    }
    found.truncate(8);
    Ok(found)
}
fn apps_for(file: &str) -> Outcome<String> {
    Ok(serde_json::to_string(&handlers(file)?.iter().map(|(name, path, _)| serde_json::json!({ "name": name, "path": path })).collect::<Vec<_>>())?)
}
/// In a process outside Rymoux's job: the program is the user's now and stays when Rymoux closes.
fn open_with_apart(program: &str, file: &str) -> Outcome<()> {
    let status = Command::new(std::env::current_exe()?).args(["--open-with-now", program, file]).creation_flags(CREATE_BREAKAWAY_FROM_JOB.0 | CREATE_NO_WINDOW.0).status()?;
    if status.success() { Ok(()) } else { Err("the program did not open the file".into()) }
}
fn open_with(program: &str, file: &str) -> Outcome<()> {
    let (_, _, handler) = handlers(file)?.into_iter().find(|(_, path, _)| path == program).ok_or("this program is not offered for the file")?;
    unsafe { let data: IDataObject = item(file)?.BindToHandler(None, &BHID_DataObject)?; handler.Invoke(&data)?; }
    // The program is started on the way out of this call; let it take the file over.
    std::thread::sleep(std::time::Duration::from_millis(1500));
    Ok(())
}

// ---------- processes
/// Everything this app starts, and what that starts, belongs to one job; Windows ends the job when the app is gone, even
/// if it crashed. Programs opened for the user leave it (see open_with_apart and open_outside).
pub fn own_children() {
    unsafe {
        let Ok(job) = CreateJobObjectW(None, PCWSTR::null()) else { return };
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
        let set = SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits as *const _ as _, size_of_val(&limits) as u32);
        // The handle stays open for as long as this process lives; closing it is what ends the job.
        if set.is_err() || AssignProcessToJobObject(job, GetCurrentProcess()).is_err() { let _ = CloseHandle(job); }
    }
}
pub fn without_window(command: &mut Command) { command.creation_flags(CREATE_NO_WINDOW.0); }
/// The running Explorer opens it, so that a browser it starts is not Rymoux's child.
pub fn open_outside(url: &Url) {
    let explorer = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into())).join("explorer.exe");
    // An address has no quotes of its own: they are written as %22.
    let _ = Command::new(explorer).raw_arg(format!("\"{}\"", url.as_str().replace('"', "%22"))).spawn();
}

pub fn data_folder() -> PathBuf { PathBuf::from(std::env::var_os("LOCALAPPDATA").expect("LOCALAPPDATA")).join("Rymoux") }
/// Under this name Windows groups the windows in the taskbar and files the notifications; the installer's shortcut has it too.
pub fn identify(identifier: &str) { unsafe { let _ = SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(identifier)); } }

// ---------- the web view
/// Without the browser's own keys (print, reload, find) and its status line; and with the paths of dropped files.
pub fn prepare_webview(window: &WebviewWindow) {
    let target = window.clone();
    let _ = window.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        if let Ok(settings) = core.Settings() {
            let _ = settings.SetIsStatusBarEnabled(false);
            if let Ok(settings) = settings.cast::<ICoreWebView2Settings3>() { let _ = settings.SetAreBrowserAcceleratorKeysEnabled(false); }
        }
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, arguments| {
            let Some(arguments) = arguments else { return Ok(()) };
            let mut text = PWSTR::null();
            if arguments.TryGetWebMessageAsString(&mut text).is_err() || take_pwstr(text) != "rymoux:dropped" { return Ok(()); }
            let mut paths = Vec::new();
            if let Ok(objects) = arguments.cast::<ICoreWebView2WebMessageReceivedEventArgs2>().and_then(|arguments| arguments.AdditionalObjects()) {
                let mut count = 0;
                objects.Count(&mut count)?;
                for index in 0..count {
                    if let Ok(file) = objects.GetValueAtIndex(index).and_then(|object| object.cast::<ICoreWebView2File>()) {
                        let mut path = PWSTR::null();
                        if file.Path(&mut path).is_ok() { paths.push(take_pwstr(path)); }
                    }
                }
            }
            let _ = target.eval(format!("window.__rymouxDropped({})", serde_json::to_string(&paths).unwrap()));
            Ok(())
        }));
        let mut token = Default::default();
        let _ = core.add_WebMessageReceived(&handler, &mut token);
    });
}

// ---------- the DeepSeek key, in the Credential Manager
fn failure(error: windows::core::Error) -> String { format!("无法访问 Windows 凭据管理器（{}）。", error.code().0) }
pub fn load_key(service: &str) -> Result<Option<String>, String> {
    unsafe {
        let mut found: *mut CREDENTIALW = std::ptr::null_mut();
        match CredReadW(&HSTRING::from(service), CRED_TYPE_GENERIC, None, &mut found) {
            Err(error) if error.code() == ERROR_NOT_FOUND.to_hresult() => Ok(None),
            Err(error) => Err(failure(error)),
            Ok(()) => {
                let bytes = std::slice::from_raw_parts((*found).CredentialBlob, (*found).CredentialBlobSize as usize).to_vec();
                CredFree(found as _);
                Ok(String::from_utf8(bytes).ok())
            }
        }
    }
}
pub fn has_key(service: &str) -> Result<bool, String> { load_key(service).map(|key| key.is_some()) }
pub fn save_key(service: &str, key: Option<&str>) -> Result<(), String> {
    let name = HSTRING::from(service);
    unsafe {
        let Some(key) = key else {
            return match CredDeleteW(&name, CRED_TYPE_GENERIC, None) { Err(error) if error.code() != ERROR_NOT_FOUND.to_hresult() => Err(failure(error)), _ => Ok(()) };
        };
        let mut bytes = key.as_bytes().to_vec();
        let mut user = HSTRING::from("api-key").to_vec();
        user.push(0);
        let mut target = name.to_vec();
        target.push(0);
        let credential = CREDENTIALW { Type: CRED_TYPE_GENERIC, TargetName: PWSTR(target.as_mut_ptr()), UserName: PWSTR(user.as_mut_ptr()), CredentialBlobSize: bytes.len() as u32, CredentialBlob: bytes.as_mut_ptr(), Persist: CRED_PERSIST_LOCAL_MACHINE, ..Default::default() };
        CredWriteW(&credential, 0).map_err(failure)
    }
}

// ---------- notifications
/// `opened`: the user chose it. One for each conversation; a new one takes the place of the last.
pub fn notice(identifier: &str, id: &str, title: &str, text: &str, opened: impl Fn() + Send + 'static) {
    let show = || -> windows::core::Result<()> {
        let xml = XmlDocument::new()?;
        xml.LoadXml(&HSTRING::from("<toast><visual><binding template=\"ToastGeneric\"><text/><text/></binding></visual></toast>"))?;
        let places = xml.GetElementsByTagName(&HSTRING::from("text"))?;
        for (index, line) in [title, text].iter().enumerate() { places.Item(index as u32)?.AppendChild(&xml.CreateTextNode(&HSTRING::from(*line))?)?; }
        let toast = ToastNotification::CreateToastNotification(&xml)?;
        toast.SetTag(&HSTRING::from(id))?;
        toast.SetGroup(&HSTRING::from("rymoux"))?;
        toast.Activated(&TypedEventHandler::new(move |_, _| { opened(); Ok(()) }))?;
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(identifier))?.Show(&toast)
    };
    if let Err(error) = show() { eprintln!("notification not delivered: {error}"); }
}
pub fn forget_notice(identifier: &str, id: &str) {
    let _ = ToastNotificationManager::History().and_then(|history| history.RemoveGroupedTagWithId(&HSTRING::from(id), &HSTRING::from("rymoux"), &HSTRING::from(identifier)));
}

pub fn resize_mya(window: &WebviewWindow, at: tauri::PhysicalPosition<i32>, size: tauri::PhysicalSize<u32>) -> tauri::Result<()> {
    use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER}};
    let hwnd = HWND(window.hwnd()?.0);
    // One compositor update for both edges. Never activate or change the always-on-top order.
    unsafe { SetWindowPos(hwnd, None, at.x, at.y, size.width as i32, size.height as i32, SWP_NOACTIVATE | SWP_NOZORDER) }
        .map_err(|error| std::io::Error::other(error.to_string()))?;
    Ok(())
}
