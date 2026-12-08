# CloudDrive Architecture

## Process & Security Boundaries

- **Electron Main Process (`electron/main.ts`, `electron/ipc/registerHandlers.ts`, `electron/services/*`)**:
  - Owns SQLite persistence, DPAPI secret encryption, OAuth loopback HTTP server & token exchange, Google Drive API requests, environment probes, Rclone config generation, and `rclone mount` child processes.
- **Sandboxed Preload Bridge (`electron/preload.ts`)**:
  - Compiled as a single self-contained CommonJS bundle via `esbuild` (`scripts/build-electron.mjs`) so Electron `sandbox: true` works cleanly with `contextIsolation: true` and `nodeIntegration: false`.
  - Exposes only the typed `window.cloudDrive` contract defined in `shared/ipc.ts`.
  - Never exposes raw `ipcRenderer`, Node.js APIs, OAuth client secrets, access tokens, or refresh tokens to the React renderer.
- **React Renderer (`src/`)**:
  - Subscribes to main-process snapshots (`events:state-changed`) and live log entries (`events:log-appended`) across four pages: `DashboardPage`, `MyDrivesPage`, `MountManagerPage`, and `SettingsPage`.

## Main-Process Services

| Service | File | Responsibility |
| --- | --- | --- |
| `CryptoService` | `electron/services/cryptoService.ts` | Encrypts/decrypts OAuth tokens & client secrets via Windows DPAPI (`safeStorage`) |
| `DatabaseService` | `electron/services/databaseService.ts` | SQLite (`node:sqlite`, WAL mode) persistence for settings, accounts, 64-bit storage quotas, mounts, encrypted detached `mount_sessions`, and logs |
| `LoggerService` | `electron/services/loggerService.ts` | Redacts sensitive tokens, writes rotating file logs (`<userData>/logs/clouddrive.log`), persists SQLite logs, and streams to UI |
| `SettingsService` | `electron/services/settingsService.ts` | Loads `.env` & SQLite settings, manages tray/background-exit behavior, cache directory/limits, startup flag, custom Rclone path, and encrypted OAuth credentials |
| `EnvironmentService` | `electron/services/environmentService.ts` | Probes WinFsp registry/DLL/service, priority-ordered Rclone binaries, Windows drive letters (`Win32_LogicalDisk`), and `C:` free space |
| `AuthService` | `electron/services/authService.ts` | Google OAuth 2.0 Desktop PKCE + `127.0.0.1` ephemeral loopback flow, DPAPI token persistence, automatic refresh, and revocation |
| `StorageService` | `electron/services/storageService.ts` | Queries Google Drive API v3 `about` (`user`, `storageQuota`) handling 5 TB+ and unlimited Workspace quotas |
| `MountService` | `electron/services/mountService.ts` | Manages isolated `<userData>/rclone/rclone.conf`, spawns detached `rclone mount` with `--log-file` & authenticated RC port, persists DPAPI-encrypted RC sessions so drives survive UI exit, re-adopts running mounts on relaunch, and unmounts gracefully via `core/quit` |

## Cloud-First Rclone VFS Configuration

Each mount is invoked with:

- `--vfs-cache-mode <mode>` (default `writes`)
- `--vfs-cache-max-size <mb>M` (default `1024M`)
- `--vfs-cache-max-age 24h`
- `--vfs-read-chunk-size 32M` and `--vfs-read-chunk-size-limit 512M`
- `--dir-cache-time 5m`, `--poll-interval 30s`, `--buffer-size 16M`
- `--rc --rc-addr 127.0.0.1:<ephemeral-port> --rc-user ... --rc-pass ...` (random per-process credentials in memory for clean `POST /core/quit` shutdown)
