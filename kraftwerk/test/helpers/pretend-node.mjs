// Preloaded (NODE_OPTIONS --import, test/helpers/homebrew.ts) into a kraftwerk process under test: it takes itself for
// the node at KW_TEST_EXEC_PATH on a Mac, as a Homebrew node does, whose execPath names its version's folder.
if (process.env.KW_TEST_EXEC_PATH) {
  process.execPath = process.env.KW_TEST_EXEC_PATH;
  Object.defineProperty(process, "platform", { value: "darwin" });
}
