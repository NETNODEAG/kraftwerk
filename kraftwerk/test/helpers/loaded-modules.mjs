// Preloaded into a CLI process by a test (NODE_OPTIONS=--import): writes the URL of every module the process
// loaded to the file KRAFTWERK_TEST_LOADED names when it ends. For test/cli/startup.test.ts: what a command
// starts with is what it costs.
import { writeFileSync } from "node:fs";
import { registerHooks } from "node:module";

const loaded = new Set();
registerHooks({
  load(url, context, nextLoad) {
    loaded.add(url);
    return nextLoad(url, context);
  },
});
process.on("exit", () => {
  if (process.env.KRAFTWERK_TEST_LOADED) writeFileSync(process.env.KRAFTWERK_TEST_LOADED, JSON.stringify([...loaded]));
});
