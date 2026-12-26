import { Module } from '@nestjs/common';
import { WorkspaceQueries } from '../queries/workspace-lots';
import { ReportQueries } from '../queries/organization-summary';
import { PgWorkspaceReader } from '../infrastructure/pg-workspace-reader';
import { PgSummaryReader } from '../infrastructure/pg-summary-reader';

@Module({
  providers: [
    { provide: WorkspaceQueries, useValue: new WorkspaceQueries(new PgWorkspaceReader()) },
    { provide: ReportQueries, useValue: new ReportQueries(new PgSummaryReader()) },
  ],
  exports: [WorkspaceQueries, ReportQueries],
})
export class ReportingModule {}
