// Preloaded (via `node -r` / `tsx --require`) before the worker's own code, so that every file it
// transitively imports resolves "server-only" to a local no-op instead of the real package, which
// unconditionally throws unless loaded through Next's own bundler (Next swaps it for an identical
// no-op itself, via a build-time export condition it sets that a plain Node process never sets).
// Scoped to this one package specifier only — every other module resolves exactly as it normally would.
const Module = require("module");
const path = require("path");

const stubPath = path.join(__dirname, "server-only-stub.cjs");
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === "server-only") return stubPath;
  return originalResolve.call(this, request, ...rest);
};
