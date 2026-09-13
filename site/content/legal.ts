/**
 * The privacy policy and the terms, as content rather than markup.
 *
 * Google's consent screen requires a link to both before an OAuth client can
 * be published, which is what prompted these — but the reason they read the
 * way they do is that this product's whole claim is that your code and your
 * keys stay on your machine. A policy written in the usual defensive register
 * ("we may collect information about your use of the services") would say the
 * opposite of what is true here, and a reader who compares the two would be
 * right to believe the policy.
 *
 * Every sentence below is checkable against the source: what the server
 * stores is the four tables in site/deploy/schema.sql, and what leaves the app
 * is the provider request the user's own key pays for.
 */

export interface LegalSection {
  heading: string;
  /** Paragraphs. A list is one section's `points` instead. */
  body?: string[];
  points?: string[];
}

export interface LegalDoc {
  title: string;
  lede: string;
  /** ISO date — rendered, and the one fact a reader checks first. */
  updated: string;
  sections: LegalSection[];
}

/**
 * Where to write about either document.
 *
 * A domain address, not a personal one. It was a maintainer's own Gmail for a
 * day — published at the foot of two pages the whole internet can read, which
 * is a person's inbox handed out rather than a company's. Cloudflare Email
 * Routing forwards it, so the mailbox behind it can move without this line
 * changing.
 */
export const CONTACT_EMAIL = 'info@vellumcode.com';

export const PRIVACY: LegalDoc = {
  title: 'Privacy',
  lede:
    'Vellum Code runs on your computer. This page is about the small amount that does not, which is the website and the optional account behind it.',
  updated: '2026-09-13',
  sections: [
    {
      heading: 'What never leaves your machine',
      body: [
        'Your source code, your files, your prompts and your chats are held on your own computer and are never sent to us. There is no server of ours in the path between you and a model: the app calls the provider directly with the API key you configured, and that request is between you and them under their terms.',
        'Your API keys are stored using your operating system’s own encryption — DPAPI on Windows, the Keychain on macOS — and are never transmitted anywhere except to the provider they belong to.',
      ],
    },
    {
      heading: 'What we store if you sign in',
      body: [
        'Signing in is optional and the app works identically without it. If you do sign in with Google, we receive and store only what Google returns for a basic profile:',
      ],
      points: [
        'Your name, email address and avatar URL.',
        'A record of each device you connect: the computer name you gave it, its operating system, the app version, and when it was last seen. This is what the account page lists and what a revoke acts on.',
        'Your plan, if you have a paid one.',
        'A session cookie, so the site knows it is you on your next visit.',
      ],
    },
    {
      heading: 'What we do not store',
      points: [
        'Nothing from your projects: no code, no file names, no prompts, no model responses.',
        'No API keys. We never see them.',
        'No analytics or advertising trackers on this website.',
        'No Google data beyond the basic profile above. We request no other scope, and we do not call Google again after you sign in.',
      ],
    },
    {
      heading: 'Crash and usage reports',
      body: [
        'The app can report crashes and basic usage, and it is switched off unless you switch it on in Settings → Privacy. When it is off, nothing is sent. Its audit log of model requests — which records metadata and a hash of the prompt, never the prompt — is written to your own computer and is never uploaded.',
      ],
    },
    {
      heading: 'Deleting your data',
      body: [
        'Revoking a device on the account page stops it renewing its license. To delete the account itself and everything listed above, write to the address at the foot of this page from the address you signed up with, and it is removed.',
      ],
    },
    {
      heading: 'Changes',
      body: [
        'If this page changes materially, the date above changes with it. The history of this file is public in the repository the site is built from.',
      ],
    },
  ],
};

export const TERMS: LegalDoc = {
  title: 'Terms',
  lede:
    'Short, because the product is a program you run yourself and an account that carries a plan.',
  updated: '2026-09-13',
  sections: [
    {
      heading: 'The software',
      body: [
        'Vellum Code is released under the MIT licence. You may use it, modify it and distribute it under that licence’s terms, which are included with the source. Nothing on this page narrows the rights the MIT licence gives you over the software itself.',
      ],
    },
    {
      heading: 'Your providers, your bill',
      body: [
        'The app uses the API keys you configure. Whatever you spend with Anthropic, OpenAI, Google, DeepSeek, Groq, Ollama or OpenRouter is between you and them, governed by their terms, and we have no part in it — we do not resell model access and we cannot see your usage.',
      ],
    },
    {
      heading: 'The account',
      body: [
        'An account is optional and free. It carries your plan between machines and nothing else. You are responsible for the Google account you sign in with; we can end an account that is being used to attack the service or other people.',
      ],
    },
    {
      heading: 'What the agent does to your files',
      body: [
        'The agent edits files, runs commands and can take actions you approve. You choose its permission mode, including one that stops asking. Use version control and review what it proposes: you are responsible for what runs on your computer under your account.',
      ],
    },
    {
      heading: 'No warranty',
      body: [
        'The software and the website are provided as they are, without warranty of any kind, and we are not liable for loss arising from their use — the same disclaimer the MIT licence states, and it applies to the website and the account service too.',
      ],
    },
    {
      heading: 'Changes',
      body: [
        'These terms can change; the date above says when they last did. Continuing to use the service after a change is acceptance of it.',
      ],
    },
  ],
};
