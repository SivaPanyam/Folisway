# Desktop packaging

Folisway uses Tauri 2 to load the same Vite build as the browser application. The desktop shell uses browser file selection and IndexedDB in its own webview profile. Use portable exports to move documents between the browser and desktop. The shell declares no filesystem, network, updater, or shell plugin permissions.

Install Node.js 24, Rust stable, and the system dependencies for your platform. Windows needs MSVC and WebView2. Linux needs WebKitGTK 4.1 and the associated development libraries. macOS needs Xcode command-line tools. See [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
npm ci
npm run desktop:dev
npm run desktop:check
npm run desktop:build
```

Use `npm.cmd` in PowerShell if its execution policy blocks `npm.ps1`. Select the platform bundle explicitly with `npm run desktop:build -- --bundles nsis` on Windows, `--bundles deb` on Linux, or `--bundles app` on macOS.

The [desktop Actions workflow](../.github/workflows/desktop.yml) checks debug packaging on pushes and pull requests. Run it manually from the Actions tab to build release-profile artifacts for these targets.

| Platform | Rust target | Package |
| --- | --- | --- |
| Windows x64 | `x86_64-pc-windows-msvc` | NSIS installer |
| Ubuntu x64 | `x86_64-unknown-linux-gnu` | Debian package |
| macOS arm64 | `aarch64-apple-darwin` | Compressed application bundle |

Main-branch pushes and manual dispatches upload each release-mode package as a separate run artifact with a versioned filename. Each artifact includes the resolved `Cargo.lock`, `build.json` with the source commit, target, tool versions and lockfile hashes, and `SHA256SUMS` for those files and the package. Node.js 24 can verify a downloaded and extracted artifact.

```sh
node scripts/desktop-artifact.js verify <artifact-directory>
```

To reproduce a release build locally, use the source commit and tool versions in `build.json`. Copy the verified `Cargo.lock` into `src-tauri/` in a clean checkout. Install the target with Rustup and use the matching platform prerequisites and bundle type.

```sh
npm ci
rustup target add <rust-target>
npm run desktop:build -- --target <rust-target> --bundles <nsis-or-deb-or-app>
node scripts/desktop-artifact.js stage <nsis-or-deb-or-app> <rust-target>
```

The staging command prints the directory containing the release artifact. Compare the resulting lockfile hash with the original metadata to detect dependency resolution changes. Build metadata helps reproduce the inputs, but package timestamps and platform tools can affect output bytes.

| Verification gate | Evidence |
| --- | --- |
| Debug builds | Verified for the three platform bundles by the [previous desktop workflow](https://github.com/SivaPanyam/Folisway/actions/runs/53129154548). |
| Release packages and uploads | Unsigned Windows NSIS, Ubuntu DEB and macOS arm64 packages passed checksum staging in [the beta artifact run](https://github.com/SivaPanyam/Folisway/actions/runs/53291692858). |
| Linux native launch | The beta artifact run extracted the Debian package and verified a visible Folisway window under Xvfb. |
| Installer execution | Pending on Windows, Ubuntu and macOS. |
| Native runtime workflows | Document import, storage and restart, file opening, and backup and PDF exports need native runs. |
| Signing and notarization | Credentials remain optional. The workflow has no signing credentials configured. |
