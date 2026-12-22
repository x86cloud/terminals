# Tauri + React + Typescript

This template should help get you started developing with Tauri, React and Typescript in Vite.

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)

## Desktop releases

Push a version tag on the commit to distribute. The [release workflow](.github/workflows/release.yml) accepts `v2.1.0`, `2.1.0`, `release-2.1.0` and `release-v2.1.0`. About shows the exact tag. The installers and update checker use the corresponding SemVer, such as `2.1.0`. CI updates the version manifests only in the runner checkout.

| Platform | x64 | ARM64 |
| --- | --- | --- |
| Windows | EXE, MSI | EXE |
| macOS | DMG (Intel) | DMG (Apple Silicon) |
| Linux | DEB, RPM, AppImage | DEB, RPM, AppImage |

All six builds must succeed before GitHub publishes the installers and `SHA256SUMS.txt`. Tags such as `v2.1.0-rc.1` create a prerelease. Windows always gets an EXE. The additional x64 MSI is built only for plain numeric versions within [WiX version limits](https://v2.tauri.app/reference/config/#wixconfig).

For a dry run, select **Actions → Desktop release → Run workflow** and leave `tag_name` blank. This uses the checked-in Tauri version and uploads workflow artifacts only. Supplying a tag publishes the selected commit. An existing tag must already point to that commit.

Run `node --test tests/release/release.test.mjs` from the repository root to test tag parsing, manifest changes and installer staging.
