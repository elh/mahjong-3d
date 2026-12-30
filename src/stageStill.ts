import { createBaselineBots } from "./bots/baselineBot";
import { simulateRound } from "./sim/engine";
import { replayEvents } from "./sim/replay";
import { createSeededRng } from "./sim/rng";
import {
  createThreeTableLayout,
  type TilePlacement,
  tileSize,
} from "./ui/three/tableLayout";

// Keep the actual hands, wall, flowers and claims. Only the resting poses of
// unclaimed discards need staging when we skip the live physics simulation.
export function stageStill(seed: string, turn: number) {
  const { events } = simulateRound({ seed, bots: createBaselineBots() });
  const eventIndex = events.findIndex(
    (event) => event.type === "tileDiscarded" && event.turn === turn,
  );
  if (eventIndex < 0) throw new Error(`No discard on turn ${turn} for ${seed}`);
  const replay = replayEvents(events, eventIndex);
  const { tiles } = createThreeTableLayout(
    replay,
    replay.currentEvent,
    undefined,
    events[eventIndex + 1],
  );
  const rng = createSeededRng(`${seed}-discards`);
  const placed: TilePlacement[] = [];
  const clearance = Math.hypot(tileSize.width, tileSize.depth);
  for (const tile of tiles) {
    if (tile.owner !== "discard") continue;
    // Widen the search gradually, keeping even the corners clear of the wall.
    for (let attempt = 0; ; attempt++) {
      if (attempt === 1000)
        throw new Error("Discard area full. Choose an earlier turn.");
      const radius = Math.min(1.76, 0.65 + attempt * 0.012);
      const x = (rng.next() * 2 - 1) * radius;
      const z = (rng.next() * 2 - 1) * radius;
      if (
        placed.some(
          (other) =>
            Math.hypot(other.position[0] - x, other.position[2] - z) <
            clearance,
        )
      )
        continue;
      tile.position = [x, tileSize.height / 2, z];
      tile.rotation = [0, tile.rotation[1] + (rng.next() - 0.5) * 1.85, 0];
      tile.physics = false;
      placed.push(tile);
      break;
    }
  }
  return { replay, eventIndex, tiles };
}
