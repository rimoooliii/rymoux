//! What only Windows has. The same functions exist for other systems (other.rs), so that the shell can be tried there.
#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use self::windows::*;
#[cfg(not(windows))]
mod other;
#[cfg(not(windows))]
pub use self::other::*;
