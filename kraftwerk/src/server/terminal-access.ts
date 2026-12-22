import { IN_CONTAINER } from "./bind.js";
import { sandboxOrigin } from "./sandbox.js";
import type { Trust } from "./trust.js";

/**
 * Where there are terminals, and whose. A terminal is the person's whole account on this machine, so it is for
 * the browser on the machine itself: `local` trust, never a paired device or a member. And only where `local`
 * means that: in a container, a sandbox or behind KRAFTWERK_UI_TRUST_NETWORK=1 the network counts as `local`
 * too (trust.ts), so there are none there. (A sandbox's, for every member of its team, is a step of its own.)
 */
export const terminalsHere = (env: NodeJS.ProcessEnv = process.env): boolean => !IN_CONTAINER && !sandboxOrigin() && env.KRAFTWERK_UI_TRUST_NETWORK !== "1";

export const mayUseTerminals = (trust: Trust): boolean => trust.kind === "local" && !trust.outside && terminalsHere();
