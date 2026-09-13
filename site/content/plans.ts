/**
 * What each plan is, in one place.
 *
 * The pricing section, the account page and the app's own upgrade copy all
 * read from here, so a plan cannot say three different things in three places.
 *
 * Read the shape of it: no tier buys model access. Every plan reaches every
 * provider with the user's own keys, and the paid ones sell the thing that
 * actually costs something to run — a server holding state between somebody's
 * machines, and the controls an organisation asks for.
 */

export interface Plan {
  tier: 'free' | 'pro' | 'max';
  name: string;
  price: string;
  /** One sentence: who this is for. */
  note: string;
  includes: string[];
  /** Nothing is on sale yet; the card says so instead of offering a dead button. */
  available: boolean;
}

export const PLANS: Plan[] = [
  {
    tier: 'free',
    name: 'Free',
    price: '$0',
    note: 'The whole app, on your own keys.',
    includes: [
      'Every provider, every model — bring your own key',
      'The fleet, the browser, the terminal, MCP servers',
      'Unlimited local chats, unlimited machines',
      'No telemetry you did not switch on',
    ],
    available: true,
  },
  {
    tier: 'pro',
    name: 'Pro',
    price: 'Soon',
    note: 'For working across more than one machine.',
    includes: [
      'Everything in Free',
      'Settings, memory and permission rules follow your account',
      'Chats kept server-side and picked up on another machine',
      'Reach your own vellum serve runner without a tunnel',
    ],
    available: false,
  },
  {
    tier: 'max',
    name: 'Max',
    price: 'Soon',
    note: 'For a team that has to answer for what the agent did.',
    includes: [
      'Everything in Pro',
      'Org policy and shared permission rules',
      'SSO',
      'Audit export of every tool call and approval',
      'Priority support',
    ],
    available: false,
  },
];
