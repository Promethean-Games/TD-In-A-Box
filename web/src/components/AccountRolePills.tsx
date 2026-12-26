import { Link } from 'react-router-dom';
import type { AccountRole } from '@/lib/adminAccounts';

const labels: Record<AccountRole, string> = {
  TD: 'TD', VISITOR: 'Visitor', VENUE_MANAGER: 'Venue Manager', VENUE: 'Venue'
};

export default function AccountRolePills({ roles, userId, current }: {
  roles: AccountRole[];
  userId?: string;
  current?: AccountRole;
}) {
  return <span className="account-role-pills" aria-label="Account roles">
    {roles.map((role) => {
      const className = `account-role-pill account-role-pill--${role.toLowerCase().replace('_', '-')}`;
      return role === 'VISITOR' && userId && current !== role
        ? <Link key={role} className={className} to={`/admin/visitors?account=${encodeURIComponent(userId)}`}>{labels[role]}</Link>
        : role === 'TD' && userId && current !== role
        ? <Link key={role} className={className} to={`/admin/directors?account=${encodeURIComponent(userId)}`}>{labels[role]}</Link>
        : role === 'VENUE_MANAGER' && userId && current !== role
        ? <Link key={role} className={className} to={`/admin/venue-managers?account=${encodeURIComponent(userId)}`}>{labels[role]}</Link>
        : <span key={role} className={className}>{labels[role]}</span>;
    })}
  </span>;
}
