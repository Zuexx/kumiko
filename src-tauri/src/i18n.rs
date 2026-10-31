// 後端訊息的語言：前端開啟時呼叫 set_locale；預設中文。
// tr!("中文", "English") 回 &'static str；trf! 兩邊各自 format!（可以直接寫 {變數}），回 String。

use std::sync::atomic::{AtomicBool, Ordering};

static EN: AtomicBool = AtomicBool::new(false);

pub fn is_en() -> bool {
    EN.load(Ordering::Relaxed)
}

/// 前端的語言代碼；只有 "en" 是英文，其他一律中文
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
macro_rules! trf {
    ($zh:literal, $en:literal $(, $arg:expr)* $(,)?) => {
        if $crate::i18n::is_en() { format!($en $(, $arg)*) } else { format!($zh $(, $arg)*) }
    };
}

#[cfg(test)]
mod tests {
    // 不切換全域語言：測試平行執行，切了會影響別的測試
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
