import { OrganizationEntity } from './infrastructure/persistence/organization.orm-entity';
import { MembershipEntity } from './infrastructure/persistence/membership.orm-entity';
import { InvitationEntity } from './infrastructure/persistence/invitation.orm-entity';

export const organizationEntities = [OrganizationEntity, MembershipEntity, InvitationEntity];
