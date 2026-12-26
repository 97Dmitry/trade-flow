import { InvitationView } from '@/views/invitation';
import { accountPage } from '../../_providers/page-context';

export default function Invite() {
  return accountPage(<InvitationView />);
}
