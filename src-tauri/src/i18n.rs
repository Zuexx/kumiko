use std::sync::atomic::{AtomicBool, Ordering};

static EN: AtomicBool = AtomicBool::new(false);

#[cfg(test)]
thread_local! {
    static EN_ON_THIS_TEST_THREAD: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

pub fn is_en() -> bool {
    #[cfg(test)]
    if EN_ON_THIS_TEST_THREAD.with(|en| en.get()) {
        return true;
    }
    EN.load(Ordering::Relaxed)
}

#[cfg(test)]
pub fn in_english_on_this_thread<T>(f: impl FnOnce() -> T) -> T {
    EN_ON_THIS_TEST_THREAD.with(|en| en.set(true));
    let out = f();
    EN_ON_THIS_TEST_THREAD.with(|en| en.set(false));
    out
}

pub fn parse(locale: &str) -> bool {
    locale == "en"
}

#[tauri::command]
#[specta::specta]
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

    #[test]
    fn english_on_this_thread_does_not_leak_to_other_threads() {
        super::in_english_on_this_thread(|| {
            assert_eq!(tr!("無法復原", "Can't undo"), "Can't undo");
            let other = std::thread::spawn(|| tr!("無法復原", "Can't undo")).join().unwrap();
            assert_eq!(other, "無法復原");
        });
        assert_eq!(tr!("無法復原", "Can't undo"), "無法復原");
    }
}
