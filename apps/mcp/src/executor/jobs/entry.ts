import type { JobRequest } from "./protocol.js";

process.once("disconnect", () => process.exit(0));

process.once("message", (message: JobRequest) => {
  void (async () => {
    try {
      const { materializeWorkspaceDocument } =
        await import("@univerjs/univer-workspace-client-core/document-materialize");
      const value: unknown = await materializeWorkspaceDocument(message, {
        format: message.format ?? "Markdown",
        license: message.license,
      });
      if (message.kind === "markdown.materialize") {
        const size = Buffer.byteLength(JSON.stringify(value));
        if (size > 900 * 1024) {
          process.send?.(
            {
              ok: false,
              error: {
                code: "workspace-import-too-large",
                message: `Converted UnitData is ${size} bytes, above the 900 KiB Workspace client limit. Reduce the source document and retry.`,
                detail: { size, maxBytes: 900 * 1024 },
              },
            },
            () => process.disconnect(),
          );
          return;
        }
      }
      process.send?.({ ok: true, value }, () => process.disconnect());
    } catch (error) {
      process.send?.(
        {
          ok: false,
          error: {
            code:
              error instanceof Error && "code" in error && typeof error.code === "string"
                ? error.code
                : "workspace-exchange-conversion-failed",
            message: error instanceof Error ? error.message : "Conversion job failed.",
            ...(error instanceof Error && "detail" in error ? { detail: error.detail } : {}),
          },
        },
        () => process.disconnect(),
      );
    }
  })();
});
