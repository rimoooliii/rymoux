//! `rx` on Windows: a program of its own, so that every shell finds it and none of them reads its arguments a second time
//! (as cmd would for a .cmd). It starts Rymoux's node with rx.mjs beside it and passes everything on.
use std::process::{exit, Command};

fn main() {
    let here = std::env::current_exe().expect("where rx is");
    let bin = here.parent().expect("rx's folder");
    let node = bin.join(if cfg!(windows) { "node.exe" } else { "node" });
    match Command::new(&node).arg(bin.join("../src/server/rx.mjs")).args(std::env::args_os().skip(1)).status() {
        Ok(status) => exit(status.code().unwrap_or(1)),
        Err(error) => { eprintln!("rx: cannot start {}: {error}", node.display()); exit(126) }
    }
}
