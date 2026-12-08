# Installation & Setup Guide

## System Prerequisites

1. **Windows 10 / 11 (64-bit)**
2. **Node.js 22+ & npm** (tested with Node `v24.21.0` and npm `11.19.0`)
3. **WinFsp (Windows File System Proxy)**
   - Install from <https://winfsp.dev/rel/> or `winget install WinFsp.WinFsp`.
   - Ensure the `WinFsp.Launcher` service is running.
   - CloudDrive automatically checks `HKLM\SOFTWARE\WOW6432Node\WinFsp`, `HKLM\SOFTWARE\WinFsp`, `winfsp-x64.dll` version, and `sc query WinFsp.Launcher`.
4. **Rclone (`rclone.exe`)**
   - Install via `winget install Rclone.Rclone`, or place an official Windows x64 `rclone.exe` at `resources/bin/rclone.exe`, or select a custom binary in **Settings**.
   - Detection order:
     1. Bundled `resources/bin/rclone.exe` (or `<resourcesPath>/bin/rclone.exe` in packaged builds)
     2. Custom path configured in **Settings**
     3. System `PATH`, WinGet package folder (`%LOCALAPPDATA%\Microsoft\WinGet\Packages\Rclone.Rclone*`), and standard install paths
5. **Google Cloud OAuth 2.0 Desktop App Credentials**
   - Go to [Google Cloud Console](https://console.cloud.google.com/).
   - Create/select a project and enable the **Google Drive API**.
   - Configure the OAuth Consent Screen (add your Google account as a Test User if the app is in Testing mode).
   - Under **Credentials → Create Credentials → OAuth client ID**, choose **Desktop app**.
   - Provide the Client ID & Client Secret using **either**:
     - `.env` in the project root (copy `.env.example` to `.env` and fill `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`), **or**
     - CloudDrive **Settings → Google OAuth 2.0 Desktop Credentials** (Client Secret is stored encrypted via Windows DPAPI).

## Install & Run

```powershell
# 1. Install dependencies
npm install

# 2. Typecheck renderer + Electron main/preload
npm run typecheck

# 3. Launch in development mode
npm run dev
```

## Production Build & Launch

```powershell
npm run build
npm run preview
```

## Packaging Windows `.exe`

```powershell
# Disable code-signing discovery if building without a Windows code-signing certificate
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
npm run package:exe
```

This generates:

- `release\CloudDrive.exe` — Single-file portable Windows executable (`x64`)
- `release\win-unpacked\CloudDrive.exe` — Fast-launch unpacked Windows build (requires the adjacent `resources\` and runtime files)

Note: A standalone copy at `CloudDrive.exe` in the project folder reads `.env` from the same folder via `PORTABLE_EXECUTABLE_DIR`.

## Storage & Drive Letter Notes

- **Local Disk Space**: CloudDrive does not synchronize your entire Google Drive locally. The default VFS cache cap is `1024 MB` (`1 GB`), configurable in **Settings** and per mount in **Mount Manager**.
- **Drive Letter Selection**: Occupied Windows drive letters (such as `C:` or an active `G:` volume from Google Drive for Desktop) are automatically marked **In use** and disabled in **Mount Manager** so mounts never collide silently.
