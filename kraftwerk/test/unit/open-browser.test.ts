import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { browserCommand } from "../../src/cli/cloud.js";

/**
 * `kraftwerk login` and `kraftwerk join` open an address the cloud answered
 * with. It is opened as a web address or not at all, and no shell reads it.
 */
describe("opening the browser from the CLI", () => {
  it("opens a web address with the system's opener, the address as one argument", () => {
    assert.deepEqual(browserCommand("https://cloud.example.com/claim/ABC-123", "darwin"), ["open", ["https://cloud.example.com/claim/ABC-123"]]);
    assert.deepEqual(browserCommand("http://team.localhost:1980/auth/handoff?t=x", "linux"), ["xdg-open", ["http://team.localhost:1980/auth/handoff?t=x"]]);
    assert.deepEqual(browserCommand("https://cloud.example.com/claim/ABC", "win32"), ["rundll32", ["url.dll,FileProtocolHandler", "https://cloud.example.com/claim/ABC"]]);
  });

  it("on Windows no shell reads the address: an & in it starts nothing", () => {
    const command = browserCommand("https://cloud.example.com/x?a=1&calc.exe&b=\"2\" ^|whoami", "win32")!;
    assert.notEqual(command[0].toLowerCase(), "cmd");
    assert.ok(!command[1].includes("/c"));
    assert.equal(command[1].length, 2, "the opener and the address, nothing else");
    assert.match(command[1][1], /^https:\/\/cloud\.example\.com\/x\?a=1&calc\.exe&b=%222%22%20\^\|whoami$/);
  });

  it("anything that is not a web address is not opened", () => {
    for (const url of ["file:///Applications/Calculator.app", "/Applications/Calculator.app", "calculator://", "javascript:alert(1)", "smb://host/share", "-a Calculator", "", "not a url"]) {
      for (const platform of ["darwin", "win32", "linux"] as const) assert.equal(browserCommand(url, platform), null, `${url} on ${platform}`);
    }
  });
});
