process.once("message", (message) => {
  process.send(
    {
      ok: false,
      error: {
        code: message.targetUnitId,
        message: "failed at /private/secret/input.xlsx",
        detail: {
          diagnostics: [{
            sourcePath: `${process.cwd()}/nested/page.md`,
            reason: `file not found (searched at ${process.cwd()}/nested/missing.png)`,
            suggestedRewrite: "check /private/secret/other.txt",
          }],
        },
      },
    },
    () => process.disconnect(),
  );
});
