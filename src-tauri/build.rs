fn main() {
    println!("cargo:rerun-if-changed=src");
    println!("cargo:rerun-if-env-changed=SOURCE_DATE_EPOCH");
    let date = std::env::var("SOURCE_DATE_EPOCH")
        .ok()
        .and_then(|epoch| chrono::DateTime::from_timestamp(epoch.parse().ok()?, 0))
        .unwrap_or_else(chrono::Utc::now);
    println!("cargo:rustc-env=BUILD_DATE={}", date.format("%Y-%m-%d"));

    if let Ok(head) = std::fs::read_to_string("../.git/HEAD") {
        println!("cargo:rerun-if-changed=../.git/HEAD");
        if let Some(branch) = head.trim().strip_prefix("ref: ") {
            if std::path::Path::new("../.git").join(branch).is_file() {
                println!("cargo:rerun-if-changed=../.git/{branch}");
            }
        }
    }
    if let Ok(output) = std::process::Command::new("git")
        .args(["rev-parse", "--short=8", "HEAD"])
        .output()
    {
        if output.status.success() {
            println!(
                "cargo:rustc-env=GIT_COMMIT={}",
                String::from_utf8_lossy(&output.stdout).trim()
            );
        }
    }
    tauri_build::build()
}
