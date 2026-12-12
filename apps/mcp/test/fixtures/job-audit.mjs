import net from "node:net";
let connections = 0;
let credentialKeys;
process.prependOnceListener("message", (message) => {
  credentialKeys = Object.keys(message).filter((key) => /license/i.test(key));
});
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // Ignore tsx's own local transpiler IPC pipe when loading workspace TS sources in tests.
  const target = Array.isArray(args[0]) ? args[0][0] : args[0];
  const path = typeof target === "string" ? target : target?.path;
  const isTsxPipe = typeof path === "string" && /[\\/]tsx-\d+[\\/]\d+\.pipe$/.test(path);
  if (!isTsxPipe) connections += 1;
  return connect.apply(this, args);
};
const send = process.send.bind(process);
process.send = (reply, ...args) => {
  if (reply.ok && !(reply.value instanceof Uint8Array)) {
    const audit = {
      env: process.env,
      connections,
      cwd: process.cwd(),
      credentialKeys,
      execArgv: process.execArgv,
    };
    reply.value.value = { original: reply.value.value, _audit: audit };
  }
  return send(reply, ...args);
};
await import("./job-entry.mjs");
