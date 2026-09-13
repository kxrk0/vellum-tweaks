import NextAuth from 'next-auth';
import Google from 'next-auth/providers/google';
import PostgresAdapter from '@auth/pg-adapter';

import { db } from './db';
import { recordEvent } from './events';

/**
 * Sign-in, one provider deep.
 *
 * Google alone, on purpose: it is the account a developer already has, and a
 * second provider is a second set of secrets to rotate and a second support
 * path for an account system that gates nothing anyone needs to work. Email
 * links would need a mail sender the project does not have.
 *
 * Sessions live in Postgres rather than in a JWT. The desktop handshake mints
 * licenses against a user row, and a revoked device must stop working before
 * a token would have expired — which a stateless session cannot promise.
 */
export const { handlers, auth, signIn, signOut } = NextAuth(() => ({
  adapter: PostgresAdapter(db()),
  session: { strategy: 'database' },
  providers: [
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      // No offline access: the site reads a name, an email and an avatar at
      // sign-in and never calls Google again, so a refresh token would be a
      // credential held for nothing.
      authorization: { params: { prompt: 'select_account' } },
    }),
  ],
  pages: { signIn: '/signin' },
  callbacks: {
    session({ session, user }) {
      // The adapter's user id is what every one of our own tables keys on.
      if (session.user) session.user.id = String(user.id);
      return session;
    },
  },
  events: {
    // Fires once per sign-in, not per page: `session()` above runs on every
    // request and would write a row for each one.
    signIn({ user }) {
      if (user?.id) void recordEvent(user.id, 'signed_in').catch(() => {});
    },
  },
}));
