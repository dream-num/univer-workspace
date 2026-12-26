export type ConversionJob = {
  kind: "markdown.materialize";
  javascript: string;
  targetUnitId: string;
  format?: "Markdown";
};

export interface JobCredentials {
  readonly license: string;
}

export type JobRequest = ConversionJob & JobCredentials;
