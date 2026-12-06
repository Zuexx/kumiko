use std::sync::atomic::{AtomicBool, Ordering};

static EN: AtomicBool = AtomicBool::new(false);

pub fn is_en() -> bool {
    EN.load(Ordering::Relaxed)
}

pub fn parse(locale: &str) -> bool {
    locale == "en"
}

#[tauri::command]
pub fn set_locale(locale: String) {
    EN.store(parse(&locale), Ordering::Relaxed);
}

#[macro_export]
macro_rules! tr {
    ($zh:literal, $en:literal $(,)?) => {
        if $crate::i18n::is_en() { $en } else { $zh }
    };
}

#[macro_export]
macro_rules! verbatim {
    ($text:literal) => {
        $text
    };
}

#[macro_export]
macro_rules! trf {
    ($zh:literal, $en:literal $(, $arg:expr)* $(,)?) => {
        if $crate::i18n::is_en() { format!($en $(, $arg)*) } else { format!($zh $(, $arg)*) }
    };
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_en_is_english() {
        assert!(super::parse("en"));
        assert!(!super::parse("zh"));
        assert!(!super::parse(""));
    }

    #[test]
    fn defaults_to_chinese() {
        let sha = "abc";
        assert_eq!(trf!("找不到提交 {sha}", "Commit {sha} not found"), "找不到提交 abc");
        assert_eq!(trf!("{} 個", "{} items", 3), "3 個");
        assert_eq!(tr!("無法復原", "Can't undo"), "無法復原");
    }
}
