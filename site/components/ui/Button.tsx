import s from '../../styles/components/button.module.scss';
import { cx } from '../../lib/cx';

type Weight = 'primary' | 'quiet';
type Size = 'md' | 'sm' | 'xs';

interface CommonProps {
  weight?: Weight;
  size?: Size;
  children: React.ReactNode;
}

/** The classes a button wears, for a control that has to render its own
 *  element — a link with behaviour of its own, like the one that plays the tour. */
export function buttonClassName(weight: Weight = 'primary', size: Size = 'md'): string {
  return cx(s.base, s[size], s[weight]);
}

export function ButtonLink({
  href,
  external = false,
  weight = 'primary',
  size = 'md',
  children,
}: CommonProps & { href: string; external?: boolean }) {
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className={buttonClassName(weight, size)}
    >
      {children}
    </a>
  );
}

export function Button({
  weight = 'primary',
  size = 'md',
  onClick,
  type = 'button',
  children,
  ...rest
}: CommonProps & { onClick?: () => void; type?: 'button' | 'submit' } & React.AriaAttributes) {
  return (
    <button type={type} onClick={onClick} {...rest} className={buttonClassName(weight, size)}>
      {children}
    </button>
  );
}
