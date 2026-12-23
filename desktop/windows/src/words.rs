//! The language of the menus, dialogs and notifications. The page says which (src/web/language.tsx); it is remembered for
//! the next launch.
use std::sync::atomic::{AtomicBool, Ordering};

static ENGLISH: AtomicBool = AtomicBool::new(false);
/// Whether it changed.
pub fn set(language: &str) -> bool { let now = language == "en"; ENGLISH.swap(now, Ordering::Relaxed) != now }
pub fn english() -> bool { ENGLISH.load(Ordering::Relaxed) }
/// Both languages side by side; scripts/check-text.ts finds Chinese without its English.
pub fn say(chinese: &str, english_text: &str) -> String { if english() { english_text } else { chinese }.to_string() }
