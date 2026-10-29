// Azure DevOps 網址判斷與 API 網址組裝的純函式測試。

use crate::ado::{org_url, parse_ado_remote, web_pr_url, AdoId};

fn shop(org: &str) -> AdoId {
    AdoId { org: org.into(), project: "Shop Web".into(), repo: "web".into() }
}

#[test]
fn ado_remote_formats() {
    let want = shop("contoso");
    for url in [
        "https://dev.azure.com/contoso/Shop%20Web/_git/web",
        "https://contoso@dev.azure.com/contoso/Shop%20Web/_git/web",
        "git@ssh.dev.azure.com:v3/contoso/Shop%20Web/web",
        "https://contoso.visualstudio.com/Shop%20Web/_git/web",
        "https://contoso.visualstudio.com/DefaultCollection/Shop%20Web/_git/web",
        "https://Contoso@dev.azure.com/Contoso/Shop%20Web/_git/web.git/",
    ] {
        assert_eq!(parse_ado_remote(url), Some(want.clone()), "{url}");
    }
}

#[test]
fn ado_remote_rejects_other_hosts_and_short_paths() {
    assert_eq!(parse_ado_remote("git@github.com:o/r.git"), None);
    assert_eq!(parse_ado_remote("https://dev.azure.com/contoso"), None);
    assert_eq!(parse_ado_remote("https://dev.azure.com/contoso/Shop/_git/web/extra"), None);
}

#[test]
fn ado_api_encodes() {
    let id = AdoId { org: "contoso".into(), project: "商店 Web".into(), repo: "web".into() };
    let api = id.api("pullrequests");
    assert!(api.contains("%E5%95%86%E5%BA%97%20Web"), "{api}");
    assert_eq!(
        api,
        "https://dev.azure.com/contoso/%E5%95%86%E5%BA%97%20Web/_apis/git/repositories/web/pullrequests"
    );
}

#[test]
fn ado_org_and_web_urls() {
    assert_eq!(org_url("contoso", "projects"), "https://dev.azure.com/contoso/_apis/projects");
    assert_eq!(
        web_pr_url(&shop("contoso"), 7),
        "https://dev.azure.com/contoso/Shop%20Web/_git/web/pullrequest/7"
    );
}
