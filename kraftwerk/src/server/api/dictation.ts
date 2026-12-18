import * as z from "zod";
import { resolveWorkspace } from "../../config.js";
import { listAgents } from "../../core/agents.js";
import { workspaceRoot } from "../../core/context.js";
import { keywordList, MAX_SECONDS, pushDictation, RATE, startDictation, stopDictation } from "../../core/dictation/sessions.js";
import { listProjects } from "../../core/projects.js";
import { fail, readRawBody, route, statusByMessage } from "./router.js";

/** One push carries at most this much audio (a few seconds is normal; more is a stalled tab catching up). */
const MAX_PUSH_BYTES = 60 * RATE * 2;

/** The names in this workspace the engine should favour: its agents, its projects, itself. */
async function workspaceNames(): Promise<string | undefined> {
  const [agents, projects, ws] = await Promise.all([
    listAgents().catch(() => []),
    listProjects().catch(() => ({ projects: [] as Array<{ title: string }> })),
    resolveWorkspace(workspaceRoot()).catch(() => null),
  ]);
  return keywordList([ws?.config.name, ...agents.filter((a) => !a.archived).map((a) => a.name), ...projects.projects.map((p) => p.title)]);
}

const errors = statusByMessage(/^no such dictation/);

/**
 * Speech to text for the composer's microphone (core/dictation): transcribed by this server, the audio
 * goes nowhere else. start → push (16 kHz mono 16-bit PCM, about once a second) → stop.
 */
export const dictationRoutes = [
  route(
    {
      name: "dictation.start",
      method: "POST",
      path: "/api/dictation",
      summary: `start a dictation {language?: en|de|fr|es|it|nl|pl}; loads the speech model on first use; at most ${MAX_SECONDS / 60} minutes`,
      errors: 503,
      body: z.object({ language: z.string().optional() }),
    },
    async (c) => {
      const { language } = await c.body();
      return startDictation({ language, keywords: await workspaceNames() });
    },
  ),
  route(
    {
      name: "dictation.push",
      method: "POST",
      path: "/api/dictation/:id/audio",
      summary: "more audio: the body is 16 kHz mono 16-bit little-endian PCM; answers the words heard so far {text, pending, seconds, full?}",
      errors,
      upload: true,
    },
    async (c) => {
      const data = await readRawBody(c.req, MAX_PUSH_BYTES).catch((err: Error) => fail(413, err.message));
      return pushDictation(c.params.id, data);
    },
  ),
  route(
    {
      name: "dictation.stop",
      method: "POST",
      path: "/api/dictation/:id/stop",
      summary: "end a dictation: the text of the whole recording {text, language, seconds}, nothing with {cancel: true}",
      errors,
      body: z.object({ cancel: z.boolean().default(false) }),
    },
    async (c) => {
      const { cancel } = await c.body();
      return stopDictation(c.params.id, cancel);
    },
  ),
];
