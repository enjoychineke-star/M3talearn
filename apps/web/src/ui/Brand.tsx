import { Link } from 'react-router';
import { Icon } from './Icon';

export function Brand({ to }: { to: string }) {
  return (
    <Link className="brand" to={to} aria-label="M3TA DEVS home">
      <Icon name="m3-mark" className="brand__mark" />
      <span className="brand__word">M3TA<small>DEVS</small></span>
    </Link>
  );
}
