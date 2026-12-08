use serde::{Deserialize, Serialize};

use crate::clone::Phase;

#[derive(Serialize, Deserialize, Clone, specta::Type, tauri_specta::Event)]
pub struct CloneProgress {
    pub job: String,
    pub phase: Phase,
    pub percent: u8,
}

#[derive(Serialize, Deserialize, Clone, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    #[specta(type = specta_typescript::Number)]
    pub done: u64,
    #[specta(type = Option<specta_typescript::Number>)]
    pub total: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, specta::Type, tauri_specta::Event)]
pub struct ShowAbout;

macro_rules! app_events {
    ($($event:ident),* $(,)?) => {
        pub const ALL: &[&str] = &[$(<$event as tauri_specta::Event>::NAME),*];

        pub fn collect() -> tauri_specta::Events {
            tauri_specta::collect_events![$($event),*]
        }
    };
}

app_events![CloneProgress, UpdateProgress, ShowAbout];
