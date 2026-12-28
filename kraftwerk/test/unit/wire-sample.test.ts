import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { wireSample } from "../helpers/wire-sample.js";

test("schema/chat-events.sample.json holds one of every chat event, as clients elsewhere read it", () => {
  const file = new URL("../../schema/chat-events.sample.json", import.meta.url);
  if (process.env.UPDATE_SAMPLES) writeFileSync(file, wireSample);
  assert.equal(readFileSync(file, "utf8"), wireSample, "UPDATE_SAMPLES=1 node --import tsx --test test/unit/wire-sample.test.ts writes it");
});
