//! Enough of the system for trying the shell on a Mac, with nothing of the installed Rymoux touched: data in a folder of
//! its own among the temporary files, notices on the console.
use std::{path::PathBuf, process::Command};
use tauri::{Url, WebviewWindow};


pub fn command(_arguments: &[String]) -> Option<i32> { None }
pub fn own_children() {}
pub fn data_folder() -> PathBuf { std::env::temp_dir().join("rymoux-shell-trial") }
pub fn without_window(_command: &mut Command) {}
pub fn identify(_identifier: &str) {}
pub fn prepare_webview(_window: &WebviewWindow) {}
pub fn open_outside(url: &Url) { println!("open outside: {url}"); }
pub fn notice(_identifier: &str, id: &str, title: &str, text: &str, _opened: impl Fn() + Send + 'static) { println!("notice {id}: {title} / {text}"); }
pub fn forget_notice(_identifier: &str, _id: &str) {}

pub fn resize_mya(window: &WebviewWindow, at: tauri::PhysicalPosition<i32>, size: tauri::PhysicalSize<u32>) -> tauri::Result<()> {
    window.set_size(size)?;
    window.set_position(at)
}
