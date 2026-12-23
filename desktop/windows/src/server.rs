//! Rymoux's local service: the bundled Node running the shared server, and the lines it writes. The same agreement as with
//! the Mac app: RYMOUX_* in its environment, its address on the first line, then "companion …", "notice …" and
//! "deepseek-key-updated"; a new key as a line of JSON on its input; the end of that input asks it to end.
use crate::Variant;
use std::{
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{ChildStdin, Command, Stdio},
    sync::{mpsc, Mutex},
    time::Duration,
};

pub struct Server {
    input: Mutex<Option<ChildStdin>>,
    /// Set while a key is on its way: the service's answer goes there.
    pub key_taken: Mutex<Option<mpsc::Sender<()>>>,
    ended: Mutex<mpsc::Receiver<()>>,
}

impl Server {
    /// `line`: every line the service writes. `gone`: it ended, with this code.
    pub fn start(variant: &Variant, app: PathBuf, line: impl Fn(String) + Send + 'static, gone: impl Fn(i32) + Send + 'static) -> std::io::Result<Server> {
        let bin = app.join("bin");
        let node = bin.join(if cfg!(windows) { "node.exe" } else { "node" });
        // Node takes C:\… after --import for an address with the scheme "c:".
        let lifetime = tauri::Url::from_file_path(app.join("parent-lifetime.mjs")).map_err(|()| std::io::Error::other("parent-lifetime.mjs"))?;
        let mut path = bin.into_os_string();
        if let Some(rest) = std::env::var_os("PATH") { path.push(if cfg!(windows) { ";" } else { ":" }); path.push(rest); }
        let mut command = Command::new(node);
        command.arg("--import").arg(lifetime.as_str()).arg(app.join("src/server/index.mjs"))
            .current_dir(&app)
            .env("PATH", path)
            .env("RYMOUX_EXECUTABLE", std::env::current_exe()?)
            // Always set, so that a value inherited from another Rymoux never decides where this one keeps its data.
            .env("RYMOUX_DATA_DIR", &variant.data)
            .env("RYMOUX_SERVER_PORT", variant.port.to_string())
            .env("RYMOUX_URL_SCHEME", "rymoux")
            .env("RYMOUX_VERSION", &variant.version)
            .env("RYMOUX_BASE", option_env!("RYMOUX_BASE").unwrap_or(""))
            .env("RYMOUX_CONTACT", "")
            // A folder that is worked in must not lend its files as programs.
            .env("NoDefaultCurrentDirectoryInExePath", "1")
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        crate::platform::without_window(&mut command);
        let mut child = command.spawn()?;
        let input = child.stdin.take();
        let output = BufReader::new(child.stdout.take().unwrap());
        std::thread::spawn(move || for text in output.lines().map_while(Result::ok) { line(text) });
        let (done, ended) = mpsc::channel();
        std::thread::spawn(move || {
            let code = child.wait().ok().and_then(|status| status.code()).unwrap_or(-1);
            let _ = done.send(());
            gone(code);
        });
        Ok(Server { input: Mutex::new(input), key_taken: Mutex::new(None), ended: Mutex::new(ended) })
    }

    /// Hands a DeepSeek key (or none) over and waits until the service has it.
    pub fn send_key(&self, key: Option<&str>) -> bool {
        let (sender, taken) = mpsc::channel();
        {
            let mut waiting = self.key_taken.lock().unwrap();
            if waiting.is_some() { return false; }
            *waiting = Some(sender);
        }
        let text = serde_json::to_string(&key).unwrap() + "\n";
        let sent = self.input.lock().unwrap().as_mut().is_some_and(|input| input.write_all(text.as_bytes()).and_then(|()| input.flush()).is_ok());
        let arrived = sent && taken.recv_timeout(Duration::from_secs(5)).is_ok();
        *self.key_taken.lock().unwrap() = None;
        arrived
    }

    /// Asks the service to end and gives it a moment to stop its agents. What is left then ends with this app
    /// (platform::own_children).
    pub fn stop(&self) {
        if self.input.lock().unwrap().take().is_some() { let _ = self.ended.lock().unwrap().recv_timeout(Duration::from_secs(5)); }
    }
}
