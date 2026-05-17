/// <reference types="vite/client" />

import type { VellumApi } from '../../preload/index';

declare global {
  interface Window {
    api: VellumApi;
  }
}

export {};
