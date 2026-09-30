/**
 * A dispatch that needs a project refused because none is open. Its own class
 * so a caller that shows it — an automation's last run — can word it in the
 * reader's language instead of relaying this English.
 */
export class NoWorkspaceError extends Error {
  constructor() {
    super('Open a workspace before dispatching background tasks.');
    this.name = 'NoWorkspaceError';
  }
}
