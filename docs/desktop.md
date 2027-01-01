# Desktop packaging

Folisway uses Tauri 2 to load the same Vite build as the browser application. The desktop shell uses browser file selection and IndexedDB in its own webview profile. Use portable exports to move documents between the browser and desktop. The shell declares no filesystem, network, updater, or shell plugin permissions.

Install Node.js 24, Rust stable, and the system dependencies for your platform. Windows needs MSVC and WebView2. Linux needs WebKitGTK 4.1 and the associated development libraries. macOS needs Xcode command-line tools. See [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
npm ci
npm run desktop:dev
npm run desktop:check
npm run desktop:build
```

Use `npm.cmd` in PowerShell if its execution policy blocks `npm.ps1`. The bundle targets are a Windows NSIS installer, a Debian package, and a macOS app bundle. The desktop CI matrix compiles local executables on Windows, Linux, and macOS; packaging, signing, and launch smoke tests still require separate verification.
