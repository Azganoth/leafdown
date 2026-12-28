use tauri::{
    Runtime, Url,
    plugin::{Builder, TauriPlugin},
};

const LOCAL_HOST_SUFFIX: &str = ".localhost";
const LOCAL_HOSTS: [&str; 3] = ["localhost", "127.0.0.1", "[::1]"];

pub(crate) fn build_navigation_guard_plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("leafdown-navigation-guard")
        .on_navigation(|_webview, url| {
            if is_remote_navigation(url) {
                log::warn!(
                    "blocked webview navigation to a remote origin: {}",
                    url.as_str()
                );
                return false;
            }

            true
        })
        .build()
}

fn is_remote_navigation(url: &Url) -> bool {
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }

    url.host_str()
        .is_none_or(|host| !(LOCAL_HOSTS.contains(&host) || host.ends_with(LOCAL_HOST_SUFFIX)))
}

#[cfg(test)]
mod tests {
    use tauri::{Url, ipc::Origin};

    use super::is_remote_navigation;
    use crate::window::MAIN_WINDOW_LABEL;

    fn parsed(url: &str) -> Url {
        Url::parse(url).expect("test URL should parse")
    }

    #[test]
    fn local_windows_deny_sidecar_resolution_and_additional_tray_actions() {
        let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
        let authority = context.runtime_authority_mut();

        for label in [MAIN_WINDOW_LABEL, "window-2"] {
            let allowed = |command| {
                authority
                    .resolve_access(command, label, label, &Origin::Local)
                    .is_some()
            };
            assert!(allowed("plugin:path|join"));
            for command in [
                "plugin:path|resolve_external_bin",
                "plugin:tray|set_icon_templated",
                "plugin:tray|set_native_icon",
                "plugin:tray|set_show_menu_on_right_click",
                "plugin:tray|show_menu",
            ] {
                assert!(!allowed(command), "{label} should not allow {command}");
            }
        }
    }

    #[test]
    fn allows_local_frontend_origins() {
        for url in [
            "tauri://localhost",
            "tauri://localhost/index.html",
            "http://tauri.localhost/",
            "https://tauri.localhost/index.html",
            "http://localhost:1420/",
            "http://127.0.0.1:1420/",
            "http://asset.localhost/C%3A%2FNotes%2Ficon.png",
        ] {
            assert!(!is_remote_navigation(&parsed(url)), "{url}");
        }
    }

    #[test]
    fn denies_remote_origins() {
        for url in [
            "http://example.com/",
            "https://example.com/steal",
            "https://localhost.example.com/",
            "https://tauri.localhost.example.com/",
        ] {
            assert!(is_remote_navigation(&parsed(url)), "{url}");
        }
    }
}
