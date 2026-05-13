import type { DeepLink } from '@shared/types';

export function handleDeepLink(link: DeepLink): void {
  switch (link.kind) {
    case 'workspace.open':
      // Open the workspace folder via the existing workspace API.
      void window.api.workspace?.openFolder?.();
      break;
    case 'chat.share':
      // Navigate to the share route — a stub until the sharing pipeline lands.
      window.location.hash = `#/share/${link.id}`;
      break;
    case 'license.activate':
      // Worker B handles this event — emit a custom event so LicenseProvider
      // can pick it up without coupling to this handler.
      window.dispatchEvent(
        new CustomEvent('vellum:license.activate', { detail: { token: link.token } })
      );
      break;
    case 'unknown':
      console.warn('[vellum] unknown deep link:', link.raw);
      break;
  }
}
