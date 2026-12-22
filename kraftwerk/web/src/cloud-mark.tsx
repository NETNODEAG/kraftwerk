/**
 * The cloud of kraftwerk cloud, a tile of dots like the logo's K (signal.tsx): lit while the workspace is
 * connected, its outline alone while it is only on this machine, red where the cloud does not answer. Its own mark,
 * so it is not taken for git's.
 */
const CLOUD = ["....###..", ".#######.", "########.", "#########", "#########", ".#######."];
const TILE = "#221c2b";
const AMBER = "#ffab2e";
const BAD = "#ff6363";

const lit = (x: number, y: number): boolean => CLOUD[y]?.[x] === "#";
/** A dot of the outline: one of its four neighbours is outside. */
const edge = (x: number, y: number): boolean => !(lit(x - 1, y) && lit(x + 1, y) && lit(x, y - 1) && lit(x, y + 1));

/** Two pixels a dot at the usual 22: sharp on any screen. */
export function CloudMark({ state, size = 22, className }: { state: "on" | "local" | "broken"; size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 11 11" width={size} height={size} aria-hidden="true" className={className} data-cloud={state}>
      <rect width={11} height={11} rx={2.2} fill={TILE} />
      {CLOUD.flatMap((row, y) =>
        [...row].map((c, x) =>
          c === "#" ? <rect key={`${x} ${y}`} x={x + 1.06} y={y + 2.56} width={0.88} height={0.88} rx={0.12} fill={state === "broken" ? BAD : AMBER} opacity={state === "on" || edge(x, y) ? (state === "local" ? 0.75 : 1) : 0.14} /> : null,
        ),
      )}
    </svg>
  );
}
