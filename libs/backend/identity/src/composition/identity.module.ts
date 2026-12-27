import { Module } from "@nestjs/common";
import { UnitOfWork } from "@tradeflow/platform";
import { PlatformModule } from "@tradeflow/platform/nest";
import { RegisterUser, ResolveSession, SignIn, SignOut } from "../application";
import { passwords, SessionStore, users } from "../infrastructure";

@Module({
  imports: [PlatformModule],
  providers: [
    {
      provide: SessionStore,
      inject: [UnitOfWork],
      useFactory: (unit: UnitOfWork) => new SessionStore(unit),
    },
    { provide: RegisterUser, useFactory: () => new RegisterUser(users, passwords) },
    {
      provide: SignIn,
      inject: [SessionStore],
      useFactory: (sessions: SessionStore) => new SignIn(users, passwords, sessions),
    },
    {
      provide: ResolveSession,
      inject: [SessionStore],
      useFactory: (sessions: SessionStore) => new ResolveSession(sessions),
    },
    {
      provide: SignOut,
      inject: [SessionStore],
      useFactory: (sessions: SessionStore) => new SignOut(sessions),
    },
  ],
  exports: [RegisterUser, SignIn, ResolveSession, SignOut],
})
export class IdentityModule {}
