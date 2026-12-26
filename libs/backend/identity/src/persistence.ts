import { SessionEntity } from './infrastructure/persistence/session.orm-entity';
import { UserEntity } from './infrastructure/persistence/user.orm-entity';

export const identityEntities = [UserEntity, SessionEntity];
