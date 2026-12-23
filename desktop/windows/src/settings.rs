//! What the app itself remembers (not Rymoux's data): in shell.json beside the data, written as a whole.
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Values {
    pub language: String,
    pub zoom: f64,
    pub mya_visible: bool,
    pub mya_floating: bool,
    pub mya_pass_through: bool,
    pub mya_height: f64,
    pub mya_place: Option<(i32, i32)>,
}
impl Default for Values {
    fn default() -> Self {
        Values { language: "zh".into(), zoom: 1.0, mya_visible: true, mya_floating: true, mya_pass_through: false, mya_height: 396.0, mya_place: None }
    }
}

pub struct Settings { file: PathBuf, values: Mutex<Values> }
impl Settings {
    pub fn read(file: PathBuf) -> Self {
        let values = fs::read(&file).ok().and_then(|text| serde_json::from_slice(&text).ok()).unwrap_or_default();
        Settings { file, values: Mutex::new(values) }
    }
    pub fn get(&self) -> Values { self.values.lock().unwrap().clone() }
    pub fn change(&self, action: impl FnOnce(&mut Values)) {
        let mut values = self.values.lock().unwrap();
        action(&mut values);
        // The folder appears with Rymoux's data; until then there is nothing worth remembering.
        if self.file.parent().is_some_and(|folder| folder.exists()) {
            let _ = fs::write(&self.file, serde_json::to_vec_pretty(&*values).unwrap());
        }
    }
}
