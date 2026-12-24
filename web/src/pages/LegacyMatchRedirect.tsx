import { Navigate, useLocation, useParams } from 'react-router-dom';

export default function LegacyMatchRedirect() {
  const { id = '' } = useParams<{ id: string }>();
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  params.set('standalone', '1');
  return <Navigate replace to={`/tournament/${encodeURIComponent(id)}?${params.toString()}`} />;
}
