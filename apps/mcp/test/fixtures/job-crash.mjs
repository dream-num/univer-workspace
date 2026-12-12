// Keep IPC referenced so invalid-result jobs wait for the parent's kill.
process.on("message", (job) => {
  const mode = job.targetUnitId;
  const stderr =
    "native conversion failed\nAuthorization: Bearer fixture-secret\nfixture-private-content\n";
  process.stderr.write(
    (mode === "large" ? "discarded-prefix\n" + "x".repeat(64 * 1024) : "") +
      stderr,
    () => {
      if (mode === "signal") process.kill(process.pid, "SIGTERM");
      else if (mode === "invalid") process.send({ ok: "invalid" });
      else process.exit(7);
    },
  );
});
