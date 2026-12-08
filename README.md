# CloudDrive

CloudDrive is a Windows desktop application that mounts Google Drive storage as a native virtual drive letter in Windows File Explorer using **Rclone** and **WinFsp**.

## Key Capabilities

- **Virtual Drive Mounting**: Mount Google Drive onto any available Windows drive letter (`D:`–`Z:`), avoiding conflicts with already-assigned letters (`C:`, `G:`, etc.).
- **Persistent Background Mounts & System Tray**: Mounted drives run via detached `rclone` processes and stay mounted in Windows File Explorer even if you close the CloudDrive window to the Windows System Tray or quit the CloudDrive UI completely. Reopening CloudDrive automatically re-adopts active background mounts for status monitoring and clean unmounting.
- **Cloud-First Streaming**: Uses Rclone VFS caching (`--vfs-cache-mode writes` by default with configurable `--vfs-cache-max-size`) so files stay in Google Drive and only temporarily cache active reads/writes—supporting multi-terabyte (5 TB+) Google Drive accounts without downloading the full Drive locally.
- **Google OAuth 2.0 Desktop Flow**: Uses PKCE + local loopback `http://127.0.0.1:<port>/callback` in the Electron main process. Refresh tokens and OAuth client secrets are encrypted at rest via Windows DPAPI (`safeStorage`).
- **Four Core Views**:
  - **Dashboard**: Account connection status, total/used/available cloud storage, active mount status, and quick mount/unmount actions.
  - **My Drives**: Connected Google accounts, Drive/Trash storage breakdown, assigned drive letters, and per-drive mount controls.
  - **Mount Manager**: Available drive letter picker, Explorer volume label, VFS cache mode & size cap, start/stop controls, and Rclone diagnostics/errors.
  - **Settings**: Windows startup toggle, cache directory & default VFS limits, WinFsp & Rclone detection, OAuth credential configuration, and live application logs.

## Tech Stack

- **Desktop Runtime**: Electron `36.9.5` (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`)
- **Frontend**: React `19`, TypeScript, Vite `6`
- **Persistence**: SQLite (`node:sqlite`) + Windows DPAPI (`safeStorage`)
- **Mount Engine**: Rclone (`v1.76.0` verified) + WinFsp (`2.2.26323` verified)

## Scripts

```powershell
npm install          # Install Node dependencies & Electron
npm run typecheck    # Typecheck both renderer and Electron main/preload
npm run build        # Build Electron main/preload + Vite production bundle
npm run dev          # Start Vite dev server + Electron desktop app
npm run preview      # Build production bundles and launch Electron
npm run package:exe  # Build standalone Windows portable CloudDrive.exe + win-unpacked
```

## Documentation

- [INSTALLATION.md](./INSTALLATION.md) — Prerequisites, OAuth Desktop App setup, and build/run steps
- [ARCHITECTURE.md](./ARCHITECTURE.md) — Security boundary, main-process services, and Rclone VFS mount lifecycle
- [DEVELOPMENT_STATUS.md](./DEVELOPMENT_STATUS.md) — Verified capabilities, test results, and Phase 1 completion checklist
