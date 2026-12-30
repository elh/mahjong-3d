import { describe, expect, test } from "bun:test";
import { createBaselineBots } from "../../bots/baselineBot";
import { simulateRound, simulateTestScenarioRound } from "../../sim/engine";
import type { GameEvent } from "../../sim/events";
import { type ReplayState, replayEvents } from "../../sim/replay";
import { createTileSet } from "../../sim/tiles";
import { createShuffledWalls } from "../../sim/wall";
import {
  createTableFlipTilePhysics,
  tableFlipAngularVelocity,
  tableFlipLinearVelocity,
  tableFlipOriginPlayer,
} from "./tableFlip";
import {
  createThreeTableLayout,
  discardDropPosition,
  discardFallPosition,
  discardFlightSeconds,
  considerationSeconds,
  discardFlickAngularVelocity,
  discardFlickVelocity,
  playerDrawStagingPosition,
  playerHandTileRotation,
  playerRevealedHandPosition,
  playerRight,
  playerWinningTilePosition,
  tileSize,
} from "./tableLayout";

describe("3D table layout", () => {
  test("maps replay tiles into stable wall, hand, and discard placements", () => {
    const result = simulateRound({
      seed: "three-layout",
      bots: createBaselineBots(),
      maxTurns: 2,
    });
    const discardIndex = result.events.findIndex(
      (event) => event.type === "tileDiscarded",
    );
    const replay = replayEvents(result.events, discardIndex);
    const layout = createThreeTableLayout(replay, result.events[discardIndex]);

    expect(layout.tiles.filter((tile) => tile.owner === "wall").length).toBe(
      replay.wall.length,
    );
    expect(
      layout.tiles.filter((tile) => tile.owner === "deadWall").length,
    ).toBe(replay.deadWall.length);
    expect(layout.tiles.filter((tile) => tile.owner === "hand").length).toBe(
      replay.players.reduce((total, player) => total + player.hand.length, 0),
    );
    expect(
      layout.tiles.filter((tile) => tile.owner === "discard" && tile.physics),
    ).toHaveLength(1);
  });

  test("creates deterministic table-flip physics for every visible tile", () => {
    const result = simulateTestScenarioRound("test-self-draw-win");
    const replay = replayEvents(result.events, result.events.length - 1);
    const layout = createThreeTableLayout(
      replay,
      result.events[result.events.length - 1],
      replayEvents(result.events, result.events.length - 2),
    );
    const tilePhysics = createTableFlipTilePhysics(
      layout.tiles,
      "test-self-draw-win",
    );

    expect(tilePhysics).toHaveLength(layout.tiles.length);
    expect(tilePhysics.map((entry) => entry.placement.tile.id).sort()).toEqual(
      layout.tiles.map((placement) => placement.tile.id).sort(),
    );

    const faceStates = new Map(
      layout.tiles.map((placement) => [placement.tile.id, placement.faceUp]),
    );
    for (const entry of tilePhysics) {
      const faceUp = faceStates.get(entry.placement.tile.id);
      expect(faceUp).toBeDefined();
      expect(entry.placement.faceUp).toBe(faceUp ?? false);
    }

    const sample = layout.tiles[0];
    expect(tilePhysics[0].linearVelocity).toEqual(
      tableFlipLinearVelocity(sample, "test-self-draw-win"),
    );
    expect(tilePhysics[0].angularVelocity).toEqual(
      tableFlipAngularVelocity(sample, "test-self-draw-win"),
    );
    expect(
      createTableFlipTilePhysics(layout.tiles, "test-self-draw-win"),
    ).toEqual(tilePhysics);
  });

  test("chooses a loser side as the table-flip origin", () => {
    expect(tableFlipOriginPlayer("discard-win", 2, 0)).toBe(0);

    const selfDrawOrigin = tableFlipOriginPlayer("test-self-draw-win", 0);
    expect(selfDrawOrigin).not.toBe(0);
    expect([1, 2, 3]).toContain(selfDrawOrigin);
    expect(tableFlipOriginPlayer("test-self-draw-win", 0)).toBe(selfDrawOrigin);
  });

  test("creates draw and discard animation endpoints from replay events", () => {
    const result = simulateRound({
      seed: "three-animation",
      bots: createBaselineBots(),
      maxTurns: 8,
    });
    const drawIndex = result.events.findIndex(
      (event) => event.type === "tileDrawn" && event.phase === "turn",
    );
    const discardIndex = result.events.findIndex(
      (event) => event.type === "tileDiscarded",
    );

    const drawEvent = result.events[drawIndex];
    const drawReplay = replayEvents(result.events, drawIndex);
    const drawPreviousReplay = replayEvents(result.events, drawIndex - 1);
    const drawLayout = createThreeTableLayout(
      drawReplay,
      drawEvent,
      drawPreviousReplay,
    );
    const drawAnimation = drawLayout.animations[0];
    expect(drawAnimation?.event.type).toBe("tileDrawn");
    if (drawEvent?.type === "tileDrawn") {
      const previousWallPlacement = createThreeTableLayout(
        drawPreviousReplay,
        undefined,
      ).tiles.find((placement) => placement.tile.id === drawEvent.tile.id);
      expect(previousWallPlacement).toBeDefined();
      expect(drawAnimation?.from).toEqual(previousWallPlacement!.position);
      expect(drawAnimation?.fromRotation).toEqual(
        previousWallPlacement!.rotation,
      );
      expect(drawAnimation?.motion).toBe("drawConcealed");
      expect(drawAnimation?.drawStaging).toEqual({
        position: playerDrawStagingPosition(
          drawEvent.player,
          drawAnimation!.to,
        ),
      });
      expect(drawAnimation?.to).toEqual(
        expect.arrayContaining([expect.any(Number)]),
      );
    }

    const discardEvent = result.events[discardIndex];
    const discardReplay = replayEvents(result.events, discardIndex);
    const discardPreviousReplay = replayEvents(result.events, discardIndex - 1);
    const discardLayout = createThreeTableLayout(
      discardReplay,
      discardEvent,
      discardPreviousReplay,
    );
    const discardAnimation = discardLayout.animations[0];
    expect(discardAnimation?.event.type).toBe("tileDiscarded");
    if (
      discardEvent?.type === "tileDiscarded" &&
      discardAnimation?.event.type === "tileDiscarded"
    ) {
      const previousHandPlacement = createThreeTableLayout(
        discardPreviousReplay,
        undefined,
      ).tiles.find((placement) => placement.tile.id === discardEvent.tile.id);
      expect(previousHandPlacement).toBeDefined();
      expect(discardAnimation.from).toEqual(previousHandPlacement!.position);
      expect(discardAnimation.fromRotation).toEqual(
        playerHandTileRotation(discardEvent.player),
      );
      expect(discardAnimation.via).toEqual({
        position: expect.arrayContaining([expect.any(Number)]),
        rotation: [0, discardEvent.player * (Math.PI / 2), 0],
      });
      expect(discardAnimation.motion).toBe("discardToss");
      expect(discardAnimation.to).toEqual(
        discardFallPosition(discardEvent.player),
      );
      expect(discardAnimation.flick).toEqual({
        position: discardFallPosition(discardEvent.player),
        rotation: [0, discardEvent.player * (Math.PI / 2), 0],
        linearVelocity: discardFlickVelocity(
          discardEvent.tile,
          discardEvent.player,
        ),
        angularVelocity: discardFlickAngularVelocity(
          discardEvent.tile,
          discardEvent.player,
        ),
        delayMs:
          1000 *
          (discardAnimation.timing!.delay +
            discardFlightSeconds * discardAnimation.timing!.tempo),
      });
      expect(discardAnimation.flick!.angularVelocity[0]).toBe(0);
      expect(discardAnimation.flick!.angularVelocity[2]).toBe(0);
      expect(discardAnimation.flick!.linearVelocity[1]).toBeGreaterThan(0);
      expect(
        Math.hypot(
          discardAnimation.flick!.linearVelocity[0],
          discardAnimation.flick!.linearVelocity[2],
        ),
      ).toBeGreaterThan(5.5);
      expect(discardAnimation.via!.position[1]).toBeCloseTo(
        tileSize.height / 2 + 0.56,
        5,
      );
      expect(discardAnimation.via!.position[0]).toBeCloseTo(
        discardAnimation.to[0],
        5,
      );
      expect(discardAnimation.via!.position[2]).toBeCloseTo(
        discardAnimation.to[2],
        5,
      );
      expect(discardAnimation.flick!.position[1]).toBeCloseTo(
        tileSize.height / 2 + 0.01,
        5,
      );
      expect(discardDropPosition(discardEvent.player)[1]).toBeGreaterThan(
        discardAnimation.to[1],
      );
      expect(discardFallPosition(discardEvent.player)[1]).toBeCloseTo(
        discardAnimation.to[1],
        1,
      );
    }
  });

  test("subtle, repeatable turn variations always use the original corner and impulse", () => {
    const { events } = simulateRound({
      seed: "bench-0015",
      bots: createBaselineBots(),
    });
    const at = (i: number) =>
      createThreeTableLayout(
        replayEvents(events, i),
        events[i],
        replayEvents(events, i - 1),
        events[i + 1],
      ).animations;
    const heights = new Set<number>();
    let pauses = 0;
    let freshReturns = 0;
    for (const [i, event] of events.entries()) {
      if (event.type !== "tileDiscarded") continue;
      const moves = at(i);
      expect(at(i)).toEqual(moves);
      const { flick, timing } = moves[0];
      heights.add(timing!.lift);
      expect(flick!.position).toEqual(discardFallPosition(event.player));
      expect(flick!.rotation).toEqual([0, (event.player * Math.PI) / 2, 0]);
      expect(flick!.linearVelocity).toEqual(
        discardFlickVelocity(event.tile, event.player),
      );
      expect(flick!.angularVelocity).toEqual(
        discardFlickAngularVelocity(event.tile, event.player),
      );
      expect(flick!.delayMs).toBeCloseTo(
        1000 * (timing!.delay + discardFlightSeconds * timing!.tempo),
      );
      expect(flick!.delayMs).toBeLessThan(800);
      const considered = moves.filter((a) => a.timing?.consider);
      if (timing!.delay) {
        pauses++;
        expect(considered).toHaveLength(1);
        expect(event.consideredTileId).toBe(considered[0].tile.id);
        expect(timing!.delay).toBe(considerationSeconds);
        expect(considered[0].timing!.delay).toBeGreaterThan(
          considerationSeconds,
        );
      }
      const prev = events[i - 1];
      if (prev.type === "tileDrawn" && prev.tile.id === event.tile.id) {
        freshReturns++;
        const draw = at(i - 1);
        expect(draw).toHaveLength(1);
        expect(moves).toHaveLength(1);
        expect(moves[0].from).toEqual(draw[0].to);
        expect(timing!.delay).toBe(0);
      }
    }
    expect(heights.size).toBeGreaterThan(1);
    expect(pauses).toBeGreaterThan(0);
    expect(freshReturns).toBeGreaterThan(0);
  });

  test("keeps live wall draw origins in their seeded physical slots", () => {
    const result = simulateRound({
      seed: "three-wall-origin",
      bots: createBaselineBots(),
      maxTurns: 4,
    });
    const drawIndex = result.events.findIndex(
      (event) => event.type === "tileDrawn" && event.phase === "turn",
    );
    const drawEvent = result.events[drawIndex];
    const replay = replayEvents(result.events, drawIndex);
    const previousReplay = replayEvents(result.events, drawIndex - 1);
    const layout = createThreeTableLayout(replay, drawEvent, previousReplay);
    const compressedPreviousReplay: ReplayState = { ...previousReplay };
    delete compressedPreviousReplay.seed;

    expect(drawEvent?.type).toBe("tileDrawn");
    if (drawEvent?.type === "tileDrawn") {
      const stablePreviousPlacement = createThreeTableLayout(
        previousReplay,
        undefined,
      ).tiles.find((placement) => placement.tile.id === drawEvent.tile.id);
      const compressedPreviousPlacement = createThreeTableLayout(
        compressedPreviousReplay,
        undefined,
      ).tiles.find((placement) => placement.tile.id === drawEvent.tile.id);
      const drawAnimation = layout.animations[0];

      expect(stablePreviousPlacement).toBeDefined();
      expect(compressedPreviousPlacement).toBeDefined();
      expect(drawAnimation?.from).toEqual(stablePreviousPlacement!.position);
      expect(drawAnimation?.from).not.toEqual(
        compressedPreviousPlacement!.position,
      );
    }
  });

  test("lays live wall draw order as top then bottom of each stack", () => {
    const seed = "three-wall-stack-order";
    const { wall, deadWall } = createShuffledWalls(seed);
    const replay = emptyReplayState();
    replay.seed = seed;
    replay.wall = wall;
    replay.deadWall = deadWall;
    const layout = createThreeTableLayout(replay, undefined);
    const firstTile = layout.tiles.find(
      (placement) => placement.tile.id === wall[0].id,
    );
    const secondTile = layout.tiles.find(
      (placement) => placement.tile.id === wall[1].id,
    );

    expect(firstTile).toBeDefined();
    expect(secondTile).toBeDefined();
    expect(firstTile!.position[0]).toBeCloseTo(secondTile!.position[0], 5);
    expect(firstTile!.position[2]).toBeCloseTo(secondTile!.position[2], 5);
    expect(firstTile!.position[1]).toBeGreaterThan(secondTile!.position[1]);
  });

  test("positions live and dead wall tiles as one contiguous two-high square", () => {
    const seed = "three-contiguous-wall";
    const { wall, deadWall } = createShuffledWalls(seed);
    const replay = emptyReplayState();
    replay.seed = seed;
    replay.wall = wall;
    replay.deadWall = deadWall;
    const layout = createThreeTableLayout(replay, undefined);
    const wallPlacements = layout.tiles.filter(
      (placement) =>
        placement.owner === "wall" || placement.owner === "deadWall",
    );
    const stackCounts = new Map<string, number>();

    for (const placement of wallPlacements) {
      const key = `${placement.position[0].toFixed(5)},${placement.position[2].toFixed(5)}`;
      stackCounts.set(key, (stackCounts.get(key) ?? 0) + 1);
    }

    expect(wallPlacements).toHaveLength(144);
    expect(stackCounts).toHaveLength(72);
    expect([...stackCounts.values()].every((count) => count === 2)).toBe(true);
  });

  test("draws dead wall visually from the cut end top then bottom", () => {
    const seed = "three-dead-wall-end";
    const { wall, deadWall } = createShuffledWalls(seed);
    const replay = emptyReplayState();
    replay.seed = seed;
    replay.wall = wall;
    replay.deadWall = deadWall;
    const layout = createThreeTableLayout(replay, undefined);
    const firstLive = layout.tiles.find(
      (placement) => placement.tile.id === wall[0].id,
    );
    const firstDead = layout.tiles.find(
      (placement) => placement.tile.id === deadWall[0].id,
    );
    const secondDead = layout.tiles.find(
      (placement) => placement.tile.id === deadWall[1].id,
    );

    expect(firstLive).toBeDefined();
    expect(firstDead).toBeDefined();
    expect(secondDead).toBeDefined();
    expect(firstDead!.position[0]).toBeCloseTo(secondDead!.position[0], 5);
    expect(firstDead!.position[2]).toBeCloseTo(secondDead!.position[2], 5);
    expect(firstDead!.position[1]).toBeGreaterThan(secondDead!.position[1]);
    expect(distance(firstLive!.position, firstDead!.position)).toBeCloseTo(
      tileSize.width,
      5,
    );
    expect(distance(firstLive!.position, firstDead!.position)).toBeLessThan(
      tileSize.width + tileSize.depth,
    );
  });

  test("packs player rows and wall sides edge to edge without corner overlap", () => {
    const replay = emptyReplayState();
    replay.wall = createTileSet().slice(0, 72);
    replay.players[0].hand = createTileSet().slice(72, 74);
    const layout = createThreeTableLayout(replay, undefined);
    const eastHand = layout.tiles
      .filter(
        (placement) => placement.owner === "hand" && placement.player === 0,
      )
      .sort((left, right) => left.position[0] - right.position[0]);
    const wall = layout.tiles.filter((placement) => placement.owner === "wall");
    const southWallSide = wall.slice(0, 18);
    const eastWallSide = wall.slice(18, 36);

    expect(distance(eastHand[0].position, eastHand[1].position)).toBeCloseTo(
      tileSize.width,
      5,
    );
    expect(eastHand[0].position[1]).toBeCloseTo(tileSize.depth / 2 + 0.01, 5);
    expect(eastHand[0].rotation).toEqual(playerHandTileRotation(0));
    expect(
      distance(southWallSide[0].position, southWallSide[1].position),
    ).toBeCloseTo(tileSize.width, 5);
    expect(
      distance(eastWallSide[0].position, eastWallSide[1].position),
    ).toBeCloseTo(tileSize.width, 5);
    expect(southWallSide.at(-1)!.position[0] + tileSize.width / 2).toBeCloseTo(
      eastWallSide[0].position[0] - tileSize.depth / 2,
      5,
    );
  });

  test("orients every concealed hand upright toward its player", () => {
    const tiles = createTileSet();
    const replay = emptyReplayState();
    for (const player of replay.players) {
      player.hand = tiles.slice(player.id * 2, player.id * 2 + 2);
    }

    const layout = createThreeTableLayout(replay, undefined);

    for (const player of replay.players) {
      const hand = layout.tiles
        .filter(
          (placement) =>
            placement.owner === "hand" && placement.player === player.id,
        )
        .sort((left, right) => left.tile.id.localeCompare(right.tile.id));
      const right = playerRight(player.id);

      expect(hand[0].rotation).toEqual(playerHandTileRotation(player.id));
      expect(hand[0].position[1]).toBeCloseTo(tileSize.depth / 2 + 0.01, 5);
      expect(hand[1].position[0] - hand[0].position[0]).toBeCloseTo(
        right[0] * tileSize.width,
        5,
      );
      expect(hand[1].position[2] - hand[0].position[2]).toBeCloseTo(
        right[2] * tileSize.width,
        5,
      );
    }
  });

  test("animates a chow with the claimed discard in the middle", () => {
    const tiles = createTileSet();
    const claimed = tiles[0];
    const handTiles = tiles.slice(1, 3);
    const previousReplay = emptyReplayState();
    previousReplay.players[0].hand = handTiles;
    previousReplay.players[1].discards = [claimed];

    const replay = emptyReplayState();
    replay.players[0].melds = [
      {
        type: "chow",
        tiles: [handTiles[0], claimed, handTiles[1]],
        claimedFrom: 1,
      },
    ];
    const event: GameEvent = {
      type: "claimMade",
      phase: "turn",
      groupId: "turn-1",
      turn: 1,
      player: 0,
      from: 1,
      claim: "chow",
      tile: claimed,
      tiles: [handTiles[0], claimed, handTiles[1]],
    };

    const previousLayout = createThreeTableLayout(previousReplay, undefined);
    const layout = createThreeTableLayout(replay, event, previousReplay);
    const claimedAnimation = layout.animations.find(
      (animation) => animation.tile.id === claimed.id,
    );
    const handAnimation = layout.animations.find(
      (animation) => animation.tile.id === handTiles[0].id,
    );
    const previousDiscard = previousLayout.tiles.find(
      (placement) => placement.tile.id === claimed.id,
    );
    const previousHand = previousLayout.tiles.find(
      (placement) => placement.tile.id === handTiles[0].id,
    );

    expect(layout.animations).toHaveLength(3);
    expect(previousDiscard).toBeDefined();
    expect(previousHand).toBeDefined();
    expect(claimedAnimation?.from).toEqual(previousDiscard!.position);
    expect(handAnimation?.from).toEqual(previousHand!.position);
    expect(claimedAnimation?.to).toEqual(
      layout.tiles.find((placement) => placement.tile.id === claimed.id)
        ?.position,
    );
    const meldPlacements = layout.tiles
      .filter(
        (placement) => placement.owner === "meld" && placement.player === 0,
      )
      .sort((left, right) => left.position[0] - right.position[0]);
    expect(meldPlacements[1].tile.id).toBe(claimed.id);
    expect(claimedAnimation?.via?.position[1]).toBeCloseTo(
      tileSize.height / 2 + 0.56,
      5,
    );
    expect(claimedAnimation?.via?.position[0]).toBeCloseTo(
      (claimedAnimation!.from[0] + claimedAnimation!.to[0]) / 2,
      5,
    );
    expect(claimedAnimation?.via?.position[2]).toBeCloseTo(
      (claimedAnimation!.from[2] + claimedAnimation!.to[2]) / 2,
      5,
    );
    expect(claimedAnimation?.motion).toBe("claimToss");
    expect(handAnimation?.via).toBeUndefined();
  });

  test("animates a test-seed concealed kong from hand into melds", () => {
    const result = simulateTestScenarioRound("test-concealed-kong");
    const kongIndex = result.events.findIndex(
      (event) => event.type === "kongDeclared" && event.kong === "concealed",
    );
    const kongEvent = result.events[kongIndex];
    const previousReplay = replayEvents(result.events, kongIndex - 1);
    const replay = replayEvents(result.events, kongIndex);
    const previousLayout = createThreeTableLayout(previousReplay, undefined);
    const layout = createThreeTableLayout(replay, kongEvent, previousReplay);

    expect(kongEvent?.type).toBe("kongDeclared");
    expect(layout.animations).toHaveLength(4);
    if (kongEvent?.type === "kongDeclared") {
      for (const tile of kongEvent.tiles) {
        const animation = layout.animations.find(
          (candidate) => candidate.tile.id === tile.id,
        );
        const previousPlacement = previousLayout.tiles.find(
          (placement) => placement.tile.id === tile.id,
        );
        const finalPlacement = layout.tiles.find(
          (placement) => placement.tile.id === tile.id,
        );

        expect(previousPlacement?.owner).toBe("hand");
        expect(finalPlacement?.owner).toBe("meld");
        expect(finalPlacement?.faceUp).toBe(false);
        expect(animation?.from).toEqual(previousPlacement?.position);
        expect(animation?.to).toEqual(finalPlacement?.position);
        expect(animation?.faceUp).toBe(false);
      }
    }
  });

  test("reveals concealed kong melds when a test fixture ends in a draw", () => {
    const result = simulateTestScenarioRound("test-concealed-kong");
    const drawIndex = result.events.findIndex(
      (event) => event.type === "drawDeclared",
    );
    const previousReplay = replayEvents(result.events, drawIndex - 1);
    const replay = replayEvents(result.events, drawIndex);
    const drawEvent = result.events[drawIndex];
    const previousLayout = createThreeTableLayout(previousReplay, undefined);
    const layout = createThreeTableLayout(replay, drawEvent, previousReplay);
    const previousConcealedMelds = previousLayout.tiles.filter(
      (placement) => placement.owner === "meld" && !placement.faceUp,
    );
    const revealedMelds = layout.tiles.filter(
      (placement) =>
        placement.owner === "meld" &&
        previousConcealedMelds.some(
          (tile) => tile.tile.id === placement.tile.id,
        ),
    );

    expect(previousConcealedMelds).toHaveLength(4);
    expect(revealedMelds.every((placement) => placement.faceUp)).toBe(true);
    expect(layout.animations).toHaveLength(4);
    expect(
      layout.animations.every(
        (animation) =>
          animation.motion === "flipReveal" &&
          animation.faceUp === true &&
          animation.flipAxis !== undefined,
      ),
    ).toBe(true);
  });

  test("animates a test-seed added kong by moving only the fourth tile from hand", () => {
    const result = simulateTestScenarioRound("test-added-kong");
    const intentIndex = result.events.findIndex(
      (event) => event.type === "addedKongDeclared",
    );
    const intentEvent = result.events[intentIndex];
    const previousReplay = replayEvents(result.events, intentIndex - 1);
    const replay = replayEvents(result.events, intentIndex);
    const previousLayout = createThreeTableLayout(previousReplay, undefined);
    const layout = createThreeTableLayout(replay, intentEvent, previousReplay);

    expect(intentEvent?.type).toBe("addedKongDeclared");
    expect(layout.animations).toHaveLength(1);
    if (intentEvent?.type === "addedKongDeclared") {
      const addedAnimation = layout.animations.find(
        (animation) => animation.tile.id === intentEvent.addedTile.id,
      );
      const previousAddedPlacement = previousLayout.tiles.find(
        (placement) => placement.tile.id === intentEvent.addedTile.id,
      );
      const finalAddedPlacement = layout.tiles.find(
        (placement) => placement.tile.id === intentEvent.addedTile.id,
      );
      const existingMeldTiles = intentEvent.tiles.filter(
        (tile) => tile.id !== intentEvent.addedTile.id,
      );

      expect(previousAddedPlacement?.owner).toBe("hand");
      expect(finalAddedPlacement?.owner).toBe("meld");
      expect(addedAnimation?.from).toEqual(previousAddedPlacement?.position);
      expect(addedAnimation?.to).toEqual(finalAddedPlacement?.position);
      for (const tile of existingMeldTiles) {
        expect(
          previousLayout.tiles.find(
            (placement) => placement.tile.id === tile.id,
          )?.owner,
        ).toBe("meld");
        expect(
          layout.animations.some((animation) => animation.tile.id === tile.id),
        ).toBe(false);
      }
    }
  });

  test("does not replay added kong placement after robbing window finalizes", () => {
    const result = simulateTestScenarioRound("test-added-kong");
    const kongIndex = result.events.findIndex(
      (event) => event.type === "kongDeclared" && event.kong === "added",
    );
    const kongEvent = result.events[kongIndex];
    const previousReplay = replayEvents(result.events, kongIndex - 1);
    const replay = replayEvents(result.events, kongIndex);
    const layout = createThreeTableLayout(replay, kongEvent, previousReplay);

    expect(kongEvent?.type).toBe("kongDeclared");
    expect(layout.animations).toHaveLength(0);
  });

  test("animates fixture draws from their prebuilt wall positions", () => {
    const added = simulateTestScenarioRound("test-added-kong");
    const replacementIndex = added.events.findIndex(
      (event) => event.type === "tileDrawn" && event.replacement,
    );
    const replacementEvent = added.events[replacementIndex];
    const previousReplacementReplay = replayEvents(
      added.events,
      replacementIndex - 1,
    );
    const replacementReplay = replayEvents(added.events, replacementIndex);
    const previousReplacementLayout = createThreeTableLayout(
      previousReplacementReplay,
      undefined,
    );
    const replacementLayout = createThreeTableLayout(
      replacementReplay,
      replacementEvent,
      previousReplacementReplay,
    );

    const selfDraw = simulateTestScenarioRound("test-self-draw-win");
    const drawIndex = selfDraw.events.findIndex(
      (event) => event.type === "tileDrawn" && !event.replacement,
    );
    const drawEvent = selfDraw.events[drawIndex];
    const previousDrawReplay = replayEvents(selfDraw.events, drawIndex - 1);
    const drawReplay = replayEvents(selfDraw.events, drawIndex);
    const previousDrawLayout = createThreeTableLayout(
      previousDrawReplay,
      undefined,
    );
    const drawLayout = createThreeTableLayout(
      drawReplay,
      drawEvent,
      previousDrawReplay,
    );

    expect(replacementEvent?.type).toBe("tileDrawn");
    expect(drawEvent?.type).toBe("tileDrawn");
    if (
      replacementEvent?.type === "tileDrawn" &&
      drawEvent?.type === "tileDrawn"
    ) {
      const previousReplacementPlacement = previousReplacementLayout.tiles.find(
        (placement) => placement.tile.id === replacementEvent.tile.id,
      );
      const replacementAnimation = replacementLayout.animations.find(
        (animation) => animation.tile.id === replacementEvent.tile.id,
      );
      const previousDrawPlacement = previousDrawLayout.tiles.find(
        (placement) => placement.tile.id === drawEvent.tile.id,
      );
      const drawAnimation = drawLayout.animations.find(
        (animation) => animation.tile.id === drawEvent.tile.id,
      );

      expect(previousReplacementPlacement?.owner).toBe("deadWall");
      expect(replacementAnimation?.from).toEqual(
        previousReplacementPlacement?.position,
      );
      expect(previousDrawPlacement?.owner).toBe("wall");
      expect(drawAnimation?.from).toEqual(previousDrawPlacement?.position);
    }
  });

  test("reveals a winning hand flat with the winning tile to the right", () => {
    const tiles = createTileSet();
    const handTiles = tiles.slice(0, 3);
    const winningTile = tiles[3];
    const previousReplay = emptyReplayState();
    previousReplay.players[0].hand = handTiles;
    previousReplay.players[1].discards = [winningTile];

    const replay = emptyReplayState();
    replay.players[0].hand = handTiles;
    replay.players[0].winningTile = winningTile;
    replay.players[0].melds = [{ type: "pong", tiles: tiles.slice(4, 7) }];
    replay.players[0].flowers = tiles.slice(7, 9);
    const event: GameEvent = {
      type: "winDeclared",
      phase: "turn",
      groupId: "turn-1",
      turn: 1,
      player: 0,
      from: 1,
      tile: winningTile,
    };

    const previousLayout = createThreeTableLayout(previousReplay, undefined);
    const layout = createThreeTableLayout(replay, event, previousReplay);
    const winnerHand = layout.tiles
      .filter(
        (placement) => placement.owner === "hand" && placement.player === 0,
      )
      .sort((left, right) => left.position[0] - right.position[0]);
    const winningPlacement = winnerHand.find(
      (placement) => placement.tile.id === winningTile.id,
    );
    const winningAnimation = layout.animations.find(
      (animation) => animation.tile.id === winningTile.id,
    );
    const melds = layout.tiles.filter(
      (placement) => placement.owner === "meld" && placement.player === 0,
    );
    const flowers = layout.tiles.filter(
      (placement) => placement.owner === "flower" && placement.player === 0,
    );
    const previousDiscard = previousLayout.tiles.find(
      (placement) => placement.tile.id === winningTile.id,
    );

    expect(layout.animations).toHaveLength(4);
    expect(melds).toHaveLength(3);
    expect(flowers).toHaveLength(2);
    expect(winningPlacement?.position).toEqual(playerWinningTilePosition(0, 3));
    expect(winnerHand[0].position).toEqual(playerRevealedHandPosition(0, 0, 3));
    expect(winnerHand[0].rotation).toEqual([0, 0, 0]);
    expect(
      winningPlacement!.position[0] -
        (winnerHand[2].position[0] + tileSize.width),
    ).toBeCloseTo(tileSize.width, 5);
    expect(previousDiscard).toBeDefined();
    expect(winningAnimation?.from).toEqual(previousDiscard!.position);
    expect(winningAnimation?.to).toEqual(winningPlacement?.position);
    expect(winningAnimation?.motion).toBe("claimToss");
    expect(winningAnimation?.via?.position[1]).toBeGreaterThan(
      previousDiscard!.position[1],
    );
  });

  test("reveals multiple discard winners with one physical winning tile", () => {
    const tiles = createTileSet();
    const winningTile = tiles[0];
    const firstWinnerHand = tiles.slice(1, 4);
    const secondWinnerHand = tiles.slice(4, 8);
    const previousReplay = emptyReplayState();
    previousReplay.ended = true;
    previousReplay.winners = [1];
    previousReplay.players[1].hand = firstWinnerHand;
    previousReplay.players[1].winningTile = winningTile;
    previousReplay.players[2].hand = secondWinnerHand;

    const replay = emptyReplayState();
    replay.ended = true;
    replay.winners = [1, 2];
    replay.players[1].hand = firstWinnerHand;
    replay.players[1].winningTile = winningTile;
    replay.players[2].hand = secondWinnerHand;
    replay.players[2].winningTile = winningTile;
    const event: GameEvent = {
      type: "winDeclared",
      phase: "turn",
      groupId: "turn-1",
      turn: 1,
      player: 2,
      from: 0,
      tile: winningTile,
    };

    const layout = createThreeTableLayout(replay, event, previousReplay);
    const firstWinnerTiles = layout.tiles.filter(
      (placement) => placement.owner === "hand" && placement.player === 1,
    );
    const secondWinnerTiles = layout.tiles.filter(
      (placement) => placement.owner === "hand" && placement.player === 2,
    );
    const physicalWinningTiles = layout.tiles.filter(
      (placement) => placement.tile.id === winningTile.id,
    );
    const secondWinnerAnimations = layout.animations.filter(
      (animation) => animation.event.type === "winDeclared",
    );

    expect(firstWinnerTiles).toHaveLength(firstWinnerHand.length + 1);
    expect(secondWinnerTiles).toHaveLength(secondWinnerHand.length);
    expect(physicalWinningTiles).toHaveLength(1);
    expect(physicalWinningTiles[0].player).toBe(1);
    expect(
      secondWinnerAnimations.some(
        (animation) => animation.tile.id === winningTile.id,
      ),
    ).toBe(false);
    expect(secondWinnerAnimations).toHaveLength(secondWinnerHand.length);
    expectUniqueTileIds(layout.tiles);
  });

  test("test-multi-discard-win reveals both winners without duplicate physical tiles", () => {
    const result = simulateTestScenarioRound("test-multi-discard-win");
    const winIndexes = result.events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => event.type === "winDeclared")
      .map(({ index }) => index);
    const secondWinIndex = winIndexes.at(-1);
    if (secondWinIndex === undefined) {
      throw new Error("missing multi-winner fixture win");
    }

    const winEvent = result.events[secondWinIndex];
    const previousReplay = replayEvents(result.events, secondWinIndex - 1);
    const replay = replayEvents(result.events, secondWinIndex);
    const layout = createThreeTableLayout(replay, winEvent, previousReplay);
    const firstWinnerTiles = layout.tiles.filter(
      (placement) => placement.owner === "hand" && placement.player === 1,
    );
    const secondWinnerTiles = layout.tiles.filter(
      (placement) => placement.owner === "hand" && placement.player === 2,
    );

    expect(winEvent?.type).toBe("winDeclared");
    expect(replay.winners).toEqual([1, 2]);
    expect(firstWinnerTiles).toHaveLength(17);
    expect(secondWinnerTiles).toHaveLength(16);
    if (winEvent?.type === "winDeclared") {
      const winningTilePlacements = layout.tiles.filter(
        (placement) => placement.tile.id === winEvent.tile.id,
      );
      expect(winningTilePlacements).toHaveLength(1);
      expect(winningTilePlacements[0].player).toBe(1);
    }
    expectUniqueTileIds(layout.tiles);
  });

  test("reveals concealed kong melds when a player wins", () => {
    const tiles = createTileSet();
    const concealedKongTiles = tiles.slice(20, 24);
    const previousReplay = emptyReplayState();
    previousReplay.players[0].hand = tiles.slice(0, 3);
    previousReplay.players[1].discards = [tiles[3]];
    previousReplay.players[2].melds = [
      { type: "kong", tiles: concealedKongTiles, concealed: true },
    ];

    const replay = emptyReplayState();
    replay.ended = true;
    replay.players[0].hand = tiles.slice(0, 3);
    replay.players[0].winningTile = tiles[3];
    replay.players[2].melds = [
      { type: "kong", tiles: concealedKongTiles, concealed: true },
    ];
    const event: GameEvent = {
      type: "winDeclared",
      phase: "turn",
      groupId: "turn-1",
      turn: 1,
      player: 0,
      from: 1,
      tile: tiles[3],
    };

    const previousLayout = createThreeTableLayout(previousReplay, undefined);
    const layout = createThreeTableLayout(replay, event, previousReplay);
    const previousConcealedMelds = previousLayout.tiles.filter(
      (placement) =>
        placement.owner === "meld" &&
        concealedKongTiles.some((tile) => tile.id === placement.tile.id),
    );
    const revealedMelds = layout.tiles.filter(
      (placement) =>
        placement.owner === "meld" &&
        concealedKongTiles.some((tile) => tile.id === placement.tile.id),
    );
    const revealAnimations = layout.animations.filter(
      (animation) => animation.motion === "flipReveal",
    );

    expect(previousConcealedMelds.every((placement) => !placement.faceUp)).toBe(
      true,
    );
    expect(revealedMelds.every((placement) => placement.faceUp)).toBe(true);
    expect(revealAnimations).toHaveLength(4);
    expect(revealAnimations.map((animation) => animation.flipAxis)).toEqual(
      Array.from({ length: 4 }, () => playerRight(2)),
    );
  });

  test("stages a self-drawn winning tile outside the hand before reveal", () => {
    const tiles = createTileSet();
    const handTiles = tiles.slice(0, 3);
    const winningTile = tiles[3];
    const previousReplay = emptyReplayState();
    previousReplay.wall = [winningTile];

    const replay = emptyReplayState();
    replay.players[0].hand = [...handTiles, winningTile];
    replay.currentEvent = {
      type: "tileDrawn",
      phase: "turn",
      groupId: "turn-1",
      turn: 1,
      player: 0,
      tile: winningTile,
      replacement: false,
      source: "liveWall",
      wallCount: 0,
      deadWallCount: 0,
    };
    const winEvent: GameEvent = {
      type: "winDeclared",
      phase: "turn",
      groupId: "turn-1",
      turn: 1,
      player: 0,
      tile: winningTile,
    };

    const layout = createThreeTableLayout(
      replay,
      replay.currentEvent,
      previousReplay,
      winEvent,
    );
    const stagedPlacement = layout.tiles.find(
      (placement) => placement.tile.id === winningTile.id,
    );
    const drawAnimation = layout.animations.find(
      (animation) => animation.tile.id === winningTile.id,
    );
    const concealedPlacement = layout.tiles.find(
      (placement) => placement.tile.id === handTiles[0].id,
    );

    expect(stagedPlacement?.position).toEqual(
      drawAnimation?.drawStaging?.position,
    );
    expect(drawAnimation?.to).toEqual(stagedPlacement?.position);
    expect(stagedPlacement!.position[2]).toBeLessThan(
      concealedPlacement!.position[2],
    );
  });

  test("moves a staged self-drawn winning tile to the side on win reveal", () => {
    const tiles = createTileSet();
    const handTiles = tiles.slice(0, 3);
    const winningTile = tiles[3];
    const drawEvent: GameEvent = {
      type: "tileDrawn",
      phase: "turn",
      groupId: "turn-1",
      turn: 1,
      player: 0,
      tile: winningTile,
      replacement: false,
      source: "liveWall",
      wallCount: 0,
      deadWallCount: 0,
    };
    const winEvent: GameEvent = {
      type: "winDeclared",
      phase: "turn",
      groupId: "turn-1",
      turn: 1,
      player: 0,
      tile: winningTile,
    };
    const previousReplay = emptyReplayState();
    previousReplay.currentEvent = drawEvent;
    previousReplay.players[0].hand = [...handTiles, winningTile];

    const replay = emptyReplayState();
    replay.ended = true;
    replay.players[0].hand = handTiles;
    replay.players[0].winningTile = winningTile;

    const previousLayout = createThreeTableLayout(
      previousReplay,
      drawEvent,
      undefined,
      winEvent,
    );
    const layout = createThreeTableLayout(replay, winEvent, previousReplay);
    const stagedPlacement = previousLayout.tiles.find(
      (placement) => placement.tile.id === winningTile.id,
    );
    const winningPlacement = layout.tiles.find(
      (placement) => placement.tile.id === winningTile.id,
    );
    const winningAnimation = layout.animations.find(
      (animation) => animation.tile.id === winningTile.id,
    );

    expect(winningPlacement?.position).toEqual(playerWinningTilePosition(0, 3));
    expect(winningAnimation?.from).toEqual(stagedPlacement?.position);
    expect(winningAnimation?.to).toEqual(winningPlacement?.position);
  });

  test("animates a test-seed robbed kong as a win from the declarer hand", () => {
    const result = simulateTestScenarioRound("test-rob-added-kong");
    const winIndex = result.events.findIndex(
      (event) => event.type === "winDeclared",
    );
    const intentIndex = result.events.findIndex(
      (event) => event.type === "addedKongDeclared",
    );
    const winEvent = result.events[winIndex];
    const previousReplay = replayEvents(result.events, winIndex - 1);
    const replay = replayEvents(result.events, winIndex);
    const previousLayout = createThreeTableLayout(previousReplay, undefined);
    const layout = createThreeTableLayout(replay, winEvent, previousReplay);

    expect(result.events.some((event) => event.type === "kongDeclared")).toBe(
      false,
    );
    expect(intentIndex).toBe(winIndex - 1);
    expect(winEvent?.type).toBe("winDeclared");
    if (winEvent?.type === "winDeclared") {
      const previousRobbedTile = previousLayout.tiles.find(
        (placement) => placement.tile.id === winEvent.tile.id,
      );
      const winningPlacement = layout.tiles.find(
        (placement) =>
          placement.owner === "hand" &&
          placement.player === winEvent.player &&
          placement.tile.id === winEvent.tile.id,
      );
      const winningAnimation = layout.animations.find(
        (animation) => animation.tile.id === winEvent.tile.id,
      );

      expect(previousRobbedTile?.owner).toBe("meld");
      expect(previousRobbedTile?.player).toBe(winEvent.from);
      expect(winningPlacement).toBeDefined();
      expect(winningAnimation?.from).toEqual(previousRobbedTile?.position);
      expect(winningAnimation?.to).toEqual(winningPlacement?.position);
      expect(winningAnimation?.motion).toBe("knockdown");
    }
  });

  test("reveals multiple robbed-kong winners with one physical winning tile", () => {
    const tiles = createTileSet();
    const robbedTile = tiles[0];
    const declarerMeldTiles = tiles.slice(1, 4);
    const firstWinnerHand = tiles.slice(4, 7);
    const secondWinnerHand = tiles.slice(7, 11);
    const previousReplay = emptyReplayState();
    previousReplay.ended = true;
    previousReplay.winners = [1];
    previousReplay.players[0].melds = [
      { type: "pong", tiles: declarerMeldTiles, claimedFrom: 3 },
    ];
    previousReplay.players[1].hand = firstWinnerHand;
    previousReplay.players[1].winningTile = robbedTile;
    previousReplay.players[2].hand = secondWinnerHand;

    const replay = emptyReplayState();
    replay.ended = true;
    replay.winners = [1, 2];
    replay.players[0].melds = [
      { type: "pong", tiles: declarerMeldTiles, claimedFrom: 3 },
    ];
    replay.players[1].hand = firstWinnerHand;
    replay.players[1].winningTile = robbedTile;
    replay.players[2].hand = secondWinnerHand;
    replay.players[2].winningTile = robbedTile;
    const event: GameEvent = {
      type: "winDeclared",
      phase: "turn",
      groupId: "turn-1",
      turn: 1,
      player: 2,
      from: 0,
      tile: robbedTile,
    };

    const layout = createThreeTableLayout(replay, event, previousReplay);
    const firstWinnerTiles = layout.tiles.filter(
      (placement) => placement.owner === "hand" && placement.player === 1,
    );
    const secondWinnerTiles = layout.tiles.filter(
      (placement) => placement.owner === "hand" && placement.player === 2,
    );
    const physicalRobbedTiles = layout.tiles.filter(
      (placement) => placement.tile.id === robbedTile.id,
    );

    expect(firstWinnerTiles).toHaveLength(firstWinnerHand.length + 1);
    expect(secondWinnerTiles).toHaveLength(secondWinnerHand.length);
    expect(physicalRobbedTiles).toHaveLength(1);
    expect(physicalRobbedTiles[0].player).toBe(1);
    expect(
      layout.animations.some(
        (animation) => animation.tile.id === robbedTile.id,
      ),
    ).toBe(false);
    expectUniqueTileIds(layout.tiles);
  });

  test("keeps melds and flowers on one fixed auxiliary row", () => {
    const tiles = createTileSet();
    const replay = emptyReplayState();
    replay.players[0].hand = tiles.slice(0, 6);
    replay.players[0].melds = [{ type: "pong", tiles: tiles.slice(6, 9) }];
    replay.players[0].flowers = tiles.slice(9, 11);

    const layout = createThreeTableLayout(replay, undefined);
    const hand = layout.tiles
      .filter(
        (placement) => placement.owner === "hand" && placement.player === 0,
      )
      .sort((left, right) => left.position[0] - right.position[0]);
    const melds = layout.tiles
      .filter(
        (placement) => placement.owner === "meld" && placement.player === 0,
      )
      .sort((left, right) => left.position[0] - right.position[0]);
    const flowers = layout.tiles
      .filter(
        (placement) => placement.owner === "flower" && placement.player === 0,
      )
      .sort((left, right) => left.position[0] - right.position[0]);

    expect(
      new Set([...melds, ...flowers].map((tile) => tile.position[2])),
    ).toHaveLength(1);
    expect(melds[0].position[2]).toBeLessThan(hand[0].position[2]);
    expect(flowers.at(-1)!.position[0] + tileSize.width / 2).toBeCloseTo(
      (16 * tileSize.width) / 2,
      5,
    );
    expect(
      flowers[0].position[0] -
        tileSize.width / 2 -
        (melds.at(-1)!.position[0] + tileSize.width / 2),
    ).toBeCloseTo(tileSize.width * 0.5, 5);

    replay.players[0].hand = tiles.slice(0, 12);
    const longerHandLayout = createThreeTableLayout(replay, undefined);
    const longerHandMelds = longerHandLayout.tiles
      .filter(
        (placement) => placement.owner === "meld" && placement.player === 0,
      )
      .sort((left, right) => left.position[0] - right.position[0]);
    expect(longerHandMelds[0].position[0]).toBeCloseTo(melds[0].position[0], 5);
  });
});

function distance(
  left: [number, number, number],
  right: [number, number, number],
) {
  return Math.hypot(left[0] - right[0], left[2] - right[2]);
}

function expectUniqueTileIds(tiles: { tile: { id: string } }[]): void {
  expect(new Set(tiles.map((placement) => placement.tile.id)).size).toBe(
    tiles.length,
  );
}

function emptyReplayState(): ReplayState {
  return {
    players: [
      { id: 0, hand: [], flowers: [], discards: [], melds: [] },
      { id: 1, hand: [], flowers: [], discards: [], melds: [] },
      { id: 2, hand: [], flowers: [], discards: [], melds: [] },
      { id: 3, hand: [], flowers: [], discards: [], melds: [] },
    ],
    wall: [],
    deadWall: [],
    wallCount: 0,
    deadWallCount: 0,
    dealer: 0,
    eventIndex: 0,
    ended: false,
    rulesErrors: [],
  };
}
