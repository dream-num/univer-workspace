import type { WorkspaceSourceFiles } from "@univerjs/univer-workspace-client-core";

export type ConversionJob =
  | { kind: "typst.compile"; bundle: WorkspaceSourceFiles }
  | {
      kind: "markdown.materialize";
      javascript: string;
      targetUnitId: string;
      format?: "Markdown" | "Typst";
    };

export interface JobCredentials {
  readonly license: string;
  readonly licenseKey: string;
}

export type JobRequest = ConversionJob & JobCredentials;
