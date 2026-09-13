import { signIn } from '../../lib/auth';
import { Button } from '../ui/Button';

/**
 * The sign-in control, as a server action rather than a client handler.
 *
 * `signIn` runs on the server and issues the redirect itself, so this page
 * ships no JavaScript for the one thing it does.
 */
export function GoogleButton({ next }: { next?: string }) {
  return (
    <form
      action={async () => {
        'use server';
        await signIn('google', { redirectTo: next ?? '/account' });
      }}
    >
      <Button type="submit" size="md">
        Continue with Google
      </Button>
    </form>
  );
}
