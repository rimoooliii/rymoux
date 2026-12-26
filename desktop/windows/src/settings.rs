//! What the app itself remembers (not Rymoux's data): in shell.json beside the data, written as a whole.
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Values {
    pub language: String,
    pub zoom: f64,
}
impl Default for Values {
    fn default() -> Self {
        Values { language: "zh".into(), zoom: 1.0 }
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

#[cfg(test)]
mod tests {
    #[test]
    fn obsolete_keys_do_not_reset_language_or_zoom() {
        let values: super::Values = serde_json::from_str(r#"{"language":"en","zoom":1.2,"retired":true}"#).unwrap();
        assert_eq!(serde_json::to_value(values).unwrap(), serde_json::json!({"language": "en", "zoom": 1.2}));
    }
}
