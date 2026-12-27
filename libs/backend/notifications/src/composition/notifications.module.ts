import { type DynamicModule, Module } from "@nestjs/common";
import { UnitOfWork } from "@tradeflow/platform";
import { PlatformModule } from "@tradeflow/platform/nest";
import { markRead } from "../application/mark-read";
import { NotificationService } from "../application/notification-service";
import { inbox, list, type MembershipLock } from "../infrastructure/pg-inbox";

export function createNotificationService(
  unit: UnitOfWork,
  lock: MembershipLock,
): NotificationService {
  return {
    list,
    read: (org, user, id) =>
      unit.run(async (m) => {
        const status = await markRead(inbox(m, lock), org, user, id);

        return { status };
      }),
  };
}

@Module({})
export class NotificationsModule {
  static register(lock: MembershipLock): DynamicModule {
    return {
      module: NotificationsModule,
      imports: [PlatformModule],
      providers: [
        {
          provide: NotificationService,
          inject: [UnitOfWork],
          useFactory: (unit: UnitOfWork) => createNotificationService(unit, lock),
        },
      ],
      exports: [NotificationService],
    };
  }
}
