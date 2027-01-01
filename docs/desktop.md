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

The desktop CI matrix compiles on Windows, Linux, and macOS. It also requests the corresponding unsigned debug bundle. See GitHub Actions for the packaging result on a specific commit. Signing and launch smoke tests remain separate release gates.
