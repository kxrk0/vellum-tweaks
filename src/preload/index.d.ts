import type { VellumApi } from './index';

declare global {
  interface Window {
    api: VellumApi;
  }
}

export {};
