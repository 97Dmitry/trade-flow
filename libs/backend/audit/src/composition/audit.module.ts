import { Module } from "@nestjs/common";
import { AuditQueries, AuditService } from "../infrastructure/pg-audit-log";

@Module({
  providers: [AuditService, AuditQueries],
  exports: [AuditService, AuditQueries],
})
export class AuditModule {}
