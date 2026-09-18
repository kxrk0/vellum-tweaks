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
 * Every sentence below is checkable against the source. What the server stores
 * is the tables in `site/deploy/schema.sql`; what the app sends on its own is
 * the update check in `src/main/index.ts` and the marketplace fetch in
 * `src/main/plugins/marketplace-fetcher.ts`; what the agent sends is the
 * provider request the user's own key pays for. A claim here that stops
 * matching one of those is a bug in this file, and `legal-accuracy.test.ts`
 * fails on the ones a test can see.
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

/**
 * Who is answerable for the data.
 *
 * GDPR Article 13(1)(a) and KVKK Article 10 both require the controller to be
 * identified by name before anything is collected — an email address alone
 * does not satisfy either. Vellum Code is run by one person rather than a
 * company, so the name is a person's name; that is a normal and sufficient
 * answer, and leaving it blank is not.
 *
 * `legal-accuracy.test.ts` fails while this is still the placeholder, so an
 * unfinished identity cannot reach the published site quietly.
 */
export const CONTROLLER = {
  name: 'REPLACE_ME',
  /** Where the operator is established, and where the server is. */
  country: 'Türkiye',
} as const;

const CONTROLLER_LINE =
  `Vellum Code is run by ${CONTROLLER.name}, an individual established in ` +
  `${CONTROLLER.country}, who is the data controller for everything described ` +
  `on this page. Questions, requests and complaints go to ${CONTACT_EMAIL}.`;

export const PRIVACY: LegalDoc = {
  title: 'Privacy',
  lede:
    'Vellum Code runs on your computer. This page is about the small amount that does not — the website, the optional account, and the few things the app asks our servers for on its own.',
  updated: '2026-09-18',
  sections: [
    {
      heading: 'Who is responsible',
      body: [CONTROLLER_LINE],
    },
    {
      heading: 'What never leaves your machine',
      body: [
        'Your source code, your files, your prompts and your chats are held on your own computer and are never sent to us. There is no server of ours in the path between you and a model: the app calls the provider directly with the API key you configured, and that request is between you and them under their terms.',
        'In the desktop app your API keys are stored using your operating system’s own encryption — DPAPI on Windows through Electron’s safeStorage. The command-line tool is different and weaker on purpose: it writes keys to a plain JSON file at ~/.vellum/cli/secrets.json, readable by anyone who can read your home directory, with file mode 0600 where the operating system honours it. If that trade-off is wrong for your machine, set the provider’s environment variable instead — the CLI prefers it over the file.',
      ],
    },
    {
      heading: 'What the app asks our servers for, signed in or not',
      body: [
        'Two requests are made by the app itself rather than by you, and both reach a server we run. Neither carries anything from your projects.',
      ],
      points: [
        'An update check to updates.vellumcode.com — ten seconds after launch, then every five minutes, and again when the window regains focus or the computer wakes. It sends the app version and platform; like any HTTP request it also reveals your IP address to that server.',
        'A plugin marketplace listing from vellumcode.com, at most once every thirty minutes while the marketplace is open.',
        'Both are ordinary web requests. Our web server keeps standard access logs, which contain IP addresses, for no longer than thirty days, and they are used to keep the service running and to investigate abuse.',
      ],
    },
    {
      heading: 'What the agent can send to third parties, when you ask it to',
      body: [
        'Some tools reach the internet by design, and what they send is what you asked for. It does not pass through us.',
      ],
      points: [
        'Model requests go to the provider whose key you configured — Anthropic, OpenAI, Google, DeepSeek, Groq, Ollama or OpenRouter — and carry the conversation and the file content the agent has read. Their privacy terms govern that, not ours.',
        'Web search sends your query to DuckDuckGo and, if those refuse, to Brave; page reading and screenshots fetch the URL you or the agent named.',
        'Any MCP server you configure receives whatever that tool is called with. You choose which ones to install.',
      ],
    },
    {
      heading: 'What we store if you sign in',
      body: [
        'Signing in is optional and the app works identically without it. If you do sign in with Google, this is the whole of what lands in our database:',
      ],
      points: [
        'Your name, email address and avatar URL, as Google returns them.',
        'The OAuth tokens Google issues for your sign-in, which the authentication library stores so a session can be re-established. We request only the basic profile scope and no other.',
        'A record of each device that has activated a licence: the computer name you gave it, its operating system, the app version, when it was last seen, and when its licence expires. This is what the account page lists and what a revoke acts on.',
        'Your plan, if you have a paid one.',
        'An account activity history — signed in, device connected, device revoked, device renewed, plan changed — so you can answer “what happened to my account”. It deliberately holds no IP address, no user agent and no request detail.',
        'A session cookie, so the site knows it is you on your next visit.',
      ],
    },
    {
      heading: 'What we do not store',
      points: [
        'Nothing from your projects: no code, no file names, no prompts, no model responses.',
        'No API keys. We never see them.',
        'No analytics or advertising trackers on this website, and no third-party script of any kind.',
        'No Google data beyond the basic profile above. We request no other scope.',
      ],
    },
    {
      heading: 'Cookies',
      body: [
        'One cookie, set only after you sign in, holding your session so the site recognises you on the next page. It is strictly necessary for the account to work and is not used to track you across sites or to advertise. There is nothing else to consent to, which is why there is no consent banner.',
      ],
    },
    {
      heading: 'Crash and usage reports',
      body: [
        'Crash reports are written to a file on your own computer and are not uploaded: the app has no code that sends them anywhere. The same is true of its audit log of model requests, which records metadata and a hash of the prompt — never the prompt — and stays on your disk. Telemetry is blocked by default in Settings → Privacy.',
      ],
    },
    {
      heading: 'Where it is kept, and for how long',
      body: [
        `The account database and the website run on a server in ${CONTROLLER.country}. Google processes your sign-in and Cloudflare handles email forwarding and sits in front of the site; both may process data outside ${CONTROLLER.country} under their own terms. Nothing else is shared with anyone.`,
        'Your account data is kept while the account exists and is deleted when you ask for it to be. Web server access logs are kept for up to thirty days. A device record survives revocation so the account history stays honest, and goes with the account when the account goes.',
      ],
    },
    {
      heading: 'Your rights',
      body: [
        'Under the GDPR and under KVKK you can ask what is held about you, have it corrected, have it deleted, get a copy in a portable form, object to a use of it, or restrict a use of it. Write from the address you signed up with and it is done — there is no form and no fee.',
        'Deleting the account removes everything listed above. Revoking a single device stops that machine renewing its licence without touching the rest.',
        'If an answer does not satisfy you, you may complain to your national data protection authority — in Türkiye that is the Kişisel Verileri Koruma Kurumu (KVKK), and in the EU or UK it is your own supervisory authority.',
      ],
    },
    {
      heading: 'Age',
      body: [
        'This is a developer tool and is not directed at children. Do not create an account if you are under 16, or under the age your country sets for consenting to data processing if that age is higher.',
      ],
    },
    {
      heading: 'Changes',
      body: [
        'If this page changes materially, the date above changes with it. The history of this file is public in the repository the site is built from, so a change can be read rather than taken on trust.',
      ],
    },
  ],
};

export const TERMS: LegalDoc = {
  title: 'Terms',
  lede:
    'Short, because the product is a program you run yourself and an account that carries a plan.',
  updated: '2026-09-18',
  sections: [
    {
      heading: 'Who provides this',
      body: [CONTROLLER_LINE.replace('data controller for everything described on this page', 'person you are contracting with')],
    },
    {
      heading: 'The software',
      body: [
        'Vellum Code is released under the MIT licence. You may use it, modify it and distribute it under that licence’s terms, which are included with the source. Nothing on this page narrows the rights the MIT licence gives you over the software itself.',
      ],
    },
    {
      heading: 'The name and the mark are not part of that licence',
      body: [
        'The MIT licence covers the code. It does not grant any right to the name “Vellum Code”, the V mark, the wordmark, or the look of this website, and those are reserved. You may say your work is built on Vellum Code, or that it is compatible with it, in a way that does not suggest we made it or endorse it. You may not name a fork or a product after it, use the mark as your own, or publish a modified build under this name.',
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
        'An account is optional and free. It carries your plan between machines and nothing else. You are responsible for the Google account you sign in with and for what is done under it.',
        'Do not use the service to attack it or anyone else, to break into systems you do not have permission to touch, to send unlawful content through it, or to work around its limits by automated means. An account doing any of that can be ended without notice; otherwise you can close yours whenever you like and we will give reasonable notice before ending one.',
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
        'The software and the website are provided as they are, without warranty of any kind, and we are not liable for loss arising from their use — the same disclaimer the MIT licence states, and it applies to the website and the account service too. Nothing here limits liability that the law does not allow to be limited, and nothing here takes away rights a consumer has under the mandatory law of the country they live in.',
      ],
    },
    {
      heading: 'The service can change',
      body: [
        'Features can change or be withdrawn, and a free service can be discontinued. Where a paid plan is affected we will say so before it happens.',
      ],
    },
    {
      heading: 'Which law applies',
      body: [
        `These terms are governed by the law of ${CONTROLLER.country}, and its courts have jurisdiction — except where you are a consumer, in which case you keep the protections and the courts of the country you live in.`,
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
