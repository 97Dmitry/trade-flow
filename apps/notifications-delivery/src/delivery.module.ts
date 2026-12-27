import { Module } from "@nestjs/common";
import { PgInbox } from "./infrastructure/pg-inbox";

@Module({})
export class DeliveryModule {
  static register(url: string) {
    return {
      module: DeliveryModule,
      providers: [{ provide: PgInbox, useFactory: () => new PgInbox(url) }],
    };
  }
}
