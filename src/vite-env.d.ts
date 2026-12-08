/// <reference types="vite/client" />

import type { CloudDriveBridge } from '../shared/ipc';

declare global {
  interface Window {
    cloudDrive: CloudDriveBridge;
  }
}

export {};
