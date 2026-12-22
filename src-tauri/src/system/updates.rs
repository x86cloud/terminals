use crate::core::UpdateCheckResult;
use reqwest::{Client, StatusCode};
use semver::Version;
use serde::Deserialize;
use std::time::Duration;

const REPO: &str = "https://github.com/x86cloud/terminals";
const RELEASES: &str = "https://api.github.com/repos/x86cloud/terminals/releases?per_page=30";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    published_at: Option<String>,
    body: Option<String>,
}

fn stable_version(release: &Release) -> Option<Version> {
    if release.draft || release.prerelease {
        return None;
    }
    let tag = release
        .tag_name
        .strip_prefix("release-")
        .unwrap_or(&release.tag_name);
    let version = Version::parse(tag.strip_prefix(['v', 'V']).unwrap_or(tag)).ok()?;
    version.pre.is_empty().then_some(version)
}

fn select_release(
    current: &Version,
    releases: Vec<Release>,
) -> Result<UpdateCheckResult, &'static str> {
    let (latest, release) = releases
        .into_iter()
        .filter_map(|r| stable_version(&r).map(|v| (v, r)))
        .max_by(|(a, _), (b, _)| a.cmp_precedence(b))
        .ok_or("noRelease")?;
    let text = release.body.as_deref().unwrap_or_default().trim();
    let mut notes: String = text.chars().take(6000).collect();
    if notes.len() < text.len() {
        notes.push('…');
    }
    // Only a parsed version tag may enter the fixed GitHub release URL.
    Ok(UpdateCheckResult {
        current_version: format!("v{current}"),
        latest_version: format!("v{latest}"),
        has_update: latest.cmp_precedence(current).is_gt(),
        release_url: format!("{REPO}/releases/tag/{}", release.tag_name),
        repo_url: REPO.to_owned(),
        checked_at: chrono::Utc::now().to_rfc3339(),
        published_at: release.published_at,
        release_notes: notes,
    })
}

fn network_error(err: reqwest::Error) -> &'static str {
    if err.is_timeout() {
        "timeout"
    } else if err.is_decode() {
        "invalidResponse"
    } else {
        "network"
    }
}

// GitHub's public latest-release redirect works independently of the API quota.
// Never follow it. Rebuild the URL from a stable tag belonging to this repository.
fn from_location(current: &Version, location: &str) -> Option<UpdateCheckResult> {
    let tag = location
        .strip_prefix(REPO)?
        .strip_prefix("/releases/tag/")?;
    let release = Release {
        tag_name: tag.to_owned(),
        draft: false,
        prerelease: false,
        published_at: None,
        body: None,
    };
    select_release(current, vec![release]).ok()
}

async fn from_api(client: &Client, current: &Version) -> Result<UpdateCheckResult, &'static str> {
    let response = client
        .get(RELEASES)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(network_error)?;
    match response.status() {
        StatusCode::OK => select_release(current, response.json().await.map_err(network_error)?),
        StatusCode::TOO_MANY_REQUESTS => Err("rateLimit"),
        StatusCode::FORBIDDEN
            if response
                .headers()
                .get("x-ratelimit-remaining")
                .is_some_and(|v| v == "0")
                || response.headers().contains_key("retry-after") =>
        {
            Err("rateLimit")
        }
        StatusCode::FORBIDDEN | StatusCode::NOT_FOUND => Err("unavailable"),
        _ => Err("service"),
    }
}

#[tauri::command]
pub async fn check_for_updates(app: tauri::AppHandle) -> Result<UpdateCheckResult, &'static str> {
    let current = &app.package_info().version;
    let client = Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(format!("xTerminal/{current}"))
        .build()
        .map_err(network_error)?;
    let error = match from_api(&client, current).await {
        Err(code @ ("rateLimit" | "service" | "network")) => code,
        result => return result,
    };
    let response = client
        .head(format!("{REPO}/releases/latest"))
        .timeout(Duration::from_secs(5))
        .send()
        .await
        .map_err(|_| error)?;
    if !response.status().is_redirection() {
        return Err(error);
    }
    response
        .headers()
        .get(reqwest::header::LOCATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|location| from_location(current, location))
        .ok_or(error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fallback_requires_a_stable_release_on_the_same_repository() {
        let current = Version::new(1, 0, 0);
        let url = format!("{REPO}/releases/tag/v1.1.1");
        let update = from_location(&current, &url).unwrap();
        assert!(update.has_update);
        assert_eq!(update.release_url, url);
        assert!(update.release_notes.is_empty());
        assert!(from_location(&current, &format!("{url}-rc.1")).is_none());
        assert!(from_location(&current, &format!("{url}?extra")).is_none());
        assert!(
            from_location(&current, "https://github.com/other/app/releases/tag/v2.0.0").is_none()
        );
    }

    fn release(tag: &str) -> Release {
        Release {
            tag_name: tag.into(),
            draft: false,
            prerelease: false,
            published_at: None,
            body: None,
        }
    }

    #[test]
    fn selects_highest_stable_release_regardless_of_order() {
        let mut draft = release("v9.0.0");
        draft.draft = true;
        let mut preview = release("v8.0.0");
        preview.prerelease = true;
        let releases = vec![
            release("v1.9.4"),
            release("release-v1.10.1"),
            release("v2.0.0-beta.1"),
            draft,
            preview,
            release("1.1.1"),
        ];
        let result = select_release(&Version::new(1, 9, 8), releases).unwrap();
        assert!(result.has_update);
        assert_eq!(result.latest_version, "v1.10.1");
        assert!(result
            .release_url
            .ends_with("/releases/tag/release-v1.10.1"));
    }

    #[test]
    fn ignores_build_metadata_and_never_downgrades() {
        for current in ["1.2.0+build.1", "1.3.0"] {
            let result =
                select_release(&current.parse().unwrap(), vec![release("v1.2.0+build.2")]).unwrap();
            assert!(!result.has_update);
        }
        assert!(
            select_release(
                &"1.2.0-rc.1".parse().unwrap(),
                vec![release("release-1.2.0")]
            )
            .unwrap()
            .has_update
        );
    }

    #[test]
    fn empty_or_invalid_list_is_not_success() {
        for list in [
            vec![],
            vec![
                release("dev"),
                release("v1.2.3/other"),
                release("v3.0.0-alpha"),
            ],
        ] {
            assert_eq!(
                select_release(&Version::new(1, 0, 0), list).unwrap_err(),
                "noRelease"
            );
        }
    }

    #[test]
    fn notes_are_bounded_without_splitting_unicode() {
        let mut item = release("v1.2.3");
        item.body = Some("改".repeat(6001));
        let result = select_release(&Version::new(1, 0, 0), vec![item]).unwrap();
        assert_eq!(result.release_notes, "改".repeat(6000) + "…");
    }
}
