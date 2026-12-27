import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from "@nestjs/common";
import { AppDataSource } from "./data-source";

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);

  async ping(): Promise<void> {
    await AppDataSource.query("SELECT 1");
  }

  async onModuleInit(): Promise<void> {
    if (!AppDataSource.isInitialized) {
      await AppDataSource.initialize();
      this.logger.log("Database connected");
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (AppDataSource.isInitialized) {
      await AppDataSource.destroy();
      this.logger.log("Database disconnected");
    }
  }
}
