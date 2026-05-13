/**
 * ConnectorCards — four integration stubs for the Hub center surface.
 *
 * Each card shows an icon, label, and 1-line description. Clicking any
 * card opens a "Coming soon" modal. No actual integrations are wired.
 */

import { useState } from 'react';
import { MessageSquare, Mail, FolderOpen, Calendar, X } from 'lucide-react';

interface Connector {
  id: string;
  icon: React.ElementType;
  label: string;
  description: string;
}

const CONNECTORS: Connector[] = [
  {
    id: 'messaging',
    icon: MessageSquare,
    label: 'Messaging',
    description: 'Slack, Teams, Discord',
  },
  {
    id: 'email',
    icon: Mail,
    label: 'Email',
    description: 'Gmail, Outlook, IMAP',
  },
  {
    id: 'files',
    icon: FolderOpen,
    label: 'Files',
    description: 'Drive, Dropbox, S3',
  },
  {
    id: 'calendar',
    icon: Calendar,
    label: 'Calendar',
    description: 'Google Calendar, Outlook',
  },
];

function ComingSoonModal({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <div
      className="vlm-hub-modal-backdrop"
      role="dialog"
      aria-modal
      aria-label={`${label} integration — coming soon`}
      onClick={onClose}
    >
      <div
        className="vlm-hub-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="vlm-hub-modal-header">
          <span className="vlm-hub-modal-title">{label} Integration</span>
          <button
            type="button"
            className="vlm-hub-modal-close"
            onClick={onClose}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="vlm-hub-modal-body">
          This integration is not yet available. It will let Vellum read and
          act on your {label.toLowerCase()} context directly inside the agent
          session.
        </p>
        <p className="vlm-hub-modal-body">
          Want early access?{' '}
          <a
            href="https://vellum.codes/feedback"
            target="_blank"
            rel="noreferrer"
            className="vlm-hub-modal-link"
          >
            Submit feedback
          </a>
          .
        </p>
      </div>
    </div>
  );
}

export function ConnectorCards() {
  const [activeConnector, setActiveConnector] = useState<string | null>(null);

  const active = CONNECTORS.find((c) => c.id === activeConnector) ?? null;

  return (
    <>
      <div className="vlm-hub-connector-row" role="list" aria-label="Available integrations">
        {CONNECTORS.map(({ id, icon: Icon, label, description }) => (
          <button
            key={id}
            type="button"
            role="listitem"
            className="vlm-hub-connector-card"
            onClick={() => setActiveConnector(id)}
            aria-label={`Connect ${label}`}
          >
            <div className="vlm-hub-connector-icon-wrap">
              <Icon className="h-4 w-4" />
            </div>
            <span className="vlm-hub-connector-label">{label}</span>
            <span className="vlm-hub-connector-desc">{description}</span>
          </button>
        ))}
      </div>

      {active !== null && (
        <ComingSoonModal
          label={active.label}
          onClose={() => setActiveConnector(null)}
        />
      )}
    </>
  );
}
