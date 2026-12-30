import { expect, test } from "bun:test";
import { stageStill } from "./stageStill";
import { tileSize } from "./ui/three/tableLayout";

test("the cover is a reproducible mid-hand replay with space for every discard", () => {
  const { replay, tiles } = stageStill("taipei-77", 30);
  expect(replay.currentEvent).toMatchObject({
    type: "tileDiscarded",
    turn: 30,
  });
  expect(tiles).toHaveLength(144);
  expect(new Set(tiles.map((p) => p.tile.id)).size).toBe(144);
  expect(tiles).toEqual(stageStill("taipei-77", 30).tiles);
  const pile = tiles.filter((p) => p.owner === "discard");
  expect(pile).toHaveLength(23);
  expect(pile.map((p) => p.tile.id)).toEqual(
    replay.players.flatMap((p) => p.discards.map((t) => t.id)),
  );
  for (const [index, placement] of pile.entries()) {
    expect(placement.faceUp).toBe(true);
    const [x, , z] = placement.position;
    for (const other of pile.slice(0, index)) {
      expect(
        Math.hypot(other.position[0] - x, other.position[2] - z),
      ).toBeGreaterThanOrEqual(Math.hypot(tileSize.width, tileSize.depth));
    }
  }
});
test("a nonexistent turn never silently captures a different game", () => {
  expect(() => stageStill("taipei-77", 999)).toThrow("No discard");
});
