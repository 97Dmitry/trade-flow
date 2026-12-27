import { Module } from "@nestjs/common";
import { WorkspaceQueries, ReportQueries } from "../queries";
import { PgWorkspaceReader, PgSummaryReader } from "../infrastructure";

@Module({
  providers: [
    { provide: WorkspaceQueries, useValue: new WorkspaceQueries(new PgWorkspaceReader()) },
    { provide: ReportQueries, useValue: new ReportQueries(new PgSummaryReader()) },
  ],
  exports: [WorkspaceQueries, ReportQueries],
})
export class ReportingModule {}
