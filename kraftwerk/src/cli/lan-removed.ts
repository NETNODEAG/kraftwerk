import { Option } from "commander";

/**
 * `--lan` put kraftwerk on the network as plain http (removed 2026-12-13).
 * A login item installed with it still runs `kraftwerk daemon --lan`, so the
 * option stays, hidden from --help, and does nothing but say so: kraftwerk
 * listens on this machine only, and devices come in through the relay.
 */
export const lanOption = (): Option => new Option("--lan").hideHelp();

export const LAN_REMOVED =
  "--lan was removed: kraftwerk listens on this machine only. A phone or another computer pairs through “reach this machine from anywhere” " +
  "(settings → devices, or `kraftwerk remote on`, then `kraftwerk remote pair`).";
