use crate::github::Person;
use serde::Serialize;

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ThreadStatus {
    Active,
    Resolved,
}

str_enum!(LineSide { New = "new", Old = "old" });

#[derive(Serialize, Debug, Clone, PartialEq, specta::Type)]
pub struct ThreadComment {
    #[specta(type = specta_typescript::Number)]
    pub id: u64,
    pub author: Person,
    pub body: String,
    pub at: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, specta::Type)]
pub struct PrThread {
    pub id: String,
    pub status: ThreadStatus,
    pub resolvable: bool,
    pub system: bool,
    pub path: Option<String>,
    pub side: Option<LineSide>,
    pub start: Option<u32>,
    pub end: Option<u32>,
    pub comments: Vec<ThreadComment>,
}
