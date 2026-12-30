/**
 * Baseline legal-play bot, not a strong Mahjong AI.
 *
 * This strategy is intentionally shallow: it wins when possible, declares
 * available kongs, picks discards with a shanten-ish hand-shape heuristic,
 * considers visible tile exhaustion, and compares passing to the best legal
 * discard after each chow or pong. It does not score Taiwanese tai/fan, model
 * opponents, read discard danger, search future draws, optimize seat/dealer
 * context, or adapt to house-rule variants.
 */
import type { BotContext, LegalAction } from "../sim/actions";
import { analyzeHand, evaluateDiscard } from "../sim/handAnalysis";
import { canDiscardAfterClaim } from "../sim/legalActions";
import type { Meld } from "../sim/state";
import type { TileInstance } from "../sim/tiles";
import { tileKey } from "../sim/tiles";
import type { MahjongBot } from "./types";

export function createBaselineBot(name = "Baseline Bot"): MahjongBot {
  return {
    name,
    chooseAction(context) {
      const win = context.legalActions.find(
        (action) => action.type === "claim" && action.claim === "win",
      );
      if (win) {
        return win;
      }

      const concealedKong = context.legalActions.find(
        (action): action is Extract<LegalAction, { type: "declareKong" }> =>
          action.type === "declareKong",
      );
      if (concealedKong) {
        return concealedKong;
      }

      const discardActions = context.legalActions.filter(
        (action): action is Extract<LegalAction, { type: "discard" }> =>
          action.type === "discard",
      );
      if (discardActions.length > 0) {
        const legalIds = new Set(discardActions.map((action) => action.tileId));
        const [best, other] = rankDiscards(
          context.hand,
          context.melds,
          context.visibleTiles,
          context.hand.filter((t) => legalIds.has(t.id)),
          context.drawnTileId,
        );
        if (!best) return discardActions[0];
        // Preserve the runner-up for replay only when two different faces are close.
        const close =
          context.drawnTileId &&
          context.drawnTileId !== best.tile.id &&
          other &&
          best.analysis.shanten === other.analysis.shanten &&
          best.analysis.liveWaits - other.analysis.liveWaits <= 2;
        return {
          type: "discard",
          tileId: best.tile.id,
          ...(close ? { consideredTileId: other.tile.id } : {}),
        };
      }

      const claim = chooseClaim(context);
      if (claim) {
        return claim;
      }

      return { type: "pass" };
    },
  };
}

export function createBaselineBots(): [
  MahjongBot,
  MahjongBot,
  MahjongBot,
  MahjongBot,
] {
  return [
    createBaselineBot("East Baseline"),
    createBaselineBot("South Baseline"),
    createBaselineBot("West Baseline"),
    createBaselineBot("North Baseline"),
  ];
}

function rankDiscards(
  hand: TileInstance[],
  melds: Meld[],
  visibleTiles: TileInstance[],
  candidates: TileInstance[],
  drawnTileId?: string,
) {
  // Equivalent copies have the same value. Prefer returning a fresh draw
  // directly over pulling an identical tile out of the sorted row.
  const unique = new Map<string, TileInstance>();
  for (const tile of candidates) {
    const key = tileKey(tile.kind);
    const prior = unique.get(key);
    if (
      !prior ||
      tile.id === drawnTileId ||
      (prior.id !== drawnTileId && tile.id < prior.id)
    )
      unique.set(key, tile);
  }
  const handCounts = countTileKeys(hand);
  const visibleCounts = countTileKeys(visibleTiles);
  return [...unique.values()]
    .map((tile) => ({
      tile,
      analysis: evaluateDiscard(hand, melds, visibleTiles, tile),
      discardability: tileDiscardability(tile, visibleCounts, handCounts),
      usefulness: tileUsefulness(tile, hand, visibleCounts),
    }))
    .sort(
      (left, right) =>
        left.analysis.shanten - right.analysis.shanten ||
        right.analysis.liveWaits - left.analysis.liveWaits ||
        right.discardability - left.discardability ||
        left.usefulness - right.usefulness ||
        left.tile.id.localeCompare(right.tile.id),
    );
}

function chooseClaim(
  context: BotContext,
): Extract<LegalAction, { type: "claim" }> | undefined {
  const current = analyzeHand(
    context.hand,
    context.melds,
    context.visibleTiles,
  );

  const claims = context.legalActions
    .filter(
      (action): action is Extract<LegalAction, { type: "claim" }> =>
        action.type === "claim" && action.claim !== "win",
    )
    .map((action) => ({ action, projected: projectClaim(context, action) }))
    .filter(hasProjectedClaim)
    .filter(({ action, projected }) => shouldClaim(action, projected));

  return claims.sort(
    (left, right) =>
      left.projected.analysis.shanten - right.projected.analysis.shanten ||
      right.projected.analysis.liveWaits - left.projected.analysis.liveWaits ||
      claimValue(right.action.claim) - claimValue(left.action.claim) ||
      claimTieBreak(left.action).localeCompare(claimTieBreak(right.action)),
  )[0]?.action;

  function shouldClaim(
    action: Extract<LegalAction, { type: "claim" }>,
    projected: ClaimProjection,
  ): boolean {
    if (projected.analysis.shanten > current.shanten) {
      return false;
    }
    // Keep a hand closed on a tie. Only a kong gets an extra draw.
    if (projected.analysis.shanten === current.shanten) {
      const gain = projected.analysis.liveWaits - current.liveWaits;
      if (gain < 0 || (gain === 0 && action.claim !== "kong")) return false;
    }
    if (action.claim === "kong") {
      return true;
    }
    if (action.claim === "pong") {
      return (
        projected.analysis.shanten <= 3 && projected.analysis.liveWaits >= 4
      );
    }
    return (
      projected.analysis.shanten <= 2 ||
      (context.wallCount < 50 && projected.analysis.liveWaits >= 4)
    );
  }
}

type ClaimProjection = {
  analysis: ReturnType<typeof analyzeHand>;
};

function hasProjectedClaim(claim: {
  action: Extract<LegalAction, { type: "claim" }>;
  projected: ClaimProjection | undefined;
}): claim is {
  action: Extract<LegalAction, { type: "claim" }>;
  projected: ClaimProjection;
} {
  return Boolean(claim.projected);
}

function projectClaim(
  context: BotContext,
  action: Extract<LegalAction, { type: "claim" }>,
): ClaimProjection | undefined {
  const claimed = context.visibleTiles.find(
    (tile) => tile.id === action.tileId,
  );
  if (!claimed || action.claim === "win") {
    return undefined;
  }

  const consumed = consumedTilesForClaim(context.hand, action, claimed);
  if (!consumed) {
    return undefined;
  }

  const consumedIds = new Set(consumed.map((tile) => tile.id));
  const hand = context.hand.filter((tile) => !consumedIds.has(tile.id));
  const meld: Meld = {
    type: action.claim,
    tiles:
      action.claim === "chow"
        ? [consumed[0], claimed, consumed[1]]
        : [...consumed, claimed],
  };
  const melds = [...context.melds, meld];
  const visible = [...context.visibleTiles, ...consumed];
  // Kongs get a replacement draw. A chow or pong commits us to discarding now.
  if (action.claim === "kong")
    return { analysis: analyzeHand(hand, melds, visible) };
  const [best] = rankDiscards(
    hand,
    melds,
    visible,
    hand.filter((t) => canDiscardAfterClaim(t, meld)),
  );
  return best && { analysis: best.analysis };
}

function consumedTilesForClaim(
  hand: readonly TileInstance[],
  action: Extract<LegalAction, { type: "claim" }>,
  claimed: TileInstance,
): TileInstance[] | undefined {
  if (action.claim === "chow") {
    const ids = action.consumedTileIds;
    if (!ids) {
      return undefined;
    }
    const consumed = ids
      .map((id) => hand.find((tile) => tile.id === id))
      .filter((tile): tile is TileInstance => Boolean(tile));
    return consumed.length === 2 ? consumed : undefined;
  }

  const count = action.claim === "kong" ? 3 : 2;
  const consumed = hand
    .filter((tile) => tileKey(tile.kind) === tileKey(claimed.kind))
    .slice(0, count);
  return consumed.length === count ? consumed : undefined;
}

function claimValue(claim: "chow" | "pong" | "kong" | "win"): number {
  switch (claim) {
    case "kong":
      return 3;
    case "pong":
      return 2;
    case "chow":
      return 1;
    case "win":
      return 4;
  }
}

function claimTieBreak(
  action: Extract<LegalAction, { type: "claim" }>,
): string {
  return (
    action.consumedTileIds?.join("|") ?? `${action.claim}|${action.tileId}`
  );
}

function countTileKeys(tiles: readonly TileInstance[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const tile of tiles) {
    const key = tileKey(tile.kind);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function tileDiscardability(
  tile: TileInstance,
  visibleCounts: Map<string, number>,
  handCounts: Map<string, number>,
): number {
  const key = tileKey(tile.kind);
  const matching = handCounts.get(key) ?? 0;
  let score = 0;

  if (matching >= 4) {
    score += 7;
  } else if (matching === 3) {
    score -= 6;
  } else if (matching === 2) {
    score -= 4;
  }

  if (tile.kind.category !== "suited") {
    return score + (matching === 1 ? 6 : 0);
  }

  const { rank, suit } = tile.kind;
  const directSupport = [-1, 1].filter((offset) =>
    hasLiveNeighbor(handCounts, visibleCounts, `${suit[0]}${rank + offset}`),
  ).length;
  const nearSupport = [-2, 2].filter((offset) =>
    hasLiveNeighbor(handCounts, visibleCounts, `${suit[0]}${rank + offset}`),
  ).length;

  if (directSupport + nearSupport === 0) {
    score += rank === 1 || rank === 9 ? 5 : 3;
  } else if ((rank === 1 || rank === 9) && directSupport === 0) {
    score += 2;
  }

  return score + exhaustedNeighborCount(tile, handCounts, visibleCounts);
}

function hasLiveNeighbor(
  handCounts: Map<string, number>,
  visibleCounts: Map<string, number>,
  key: string,
): boolean {
  const handCount = handCounts.get(key) ?? 0;
  if (handCount === 0) {
    return false;
  }
  return handCount + (visibleCounts.get(key) ?? 0) < 4;
}

function exhaustedNeighborCount(
  tile: TileInstance,
  handCounts: Map<string, number>,
  visibleCounts: Map<string, number>,
): number {
  if (tile.kind.category !== "suited") {
    return 0;
  }
  const suited = tile.kind;
  return [-2, -1, 1, 2].filter((offset) => {
    const rank = suited.rank + offset;
    if (rank < 1 || rank > 9) {
      return false;
    }
    const key = `${suited.suit[0]}${rank}`;
    const handCount = handCounts.get(key) ?? 0;
    return handCount > 0 && handCount + (visibleCounts.get(key) ?? 0) >= 4;
  }).length;
}

function tileUsefulness(
  tile: TileInstance,
  hand: readonly TileInstance[],
  visibleCounts: Map<string, number>,
): number {
  const key = tileKey(tile.kind);
  const matching = hand.filter(
    (candidate) => tileKey(candidate.kind) === key,
  ).length;
  const exhaustedPenalty = (visibleCounts.get(key) ?? 0) >= 4 ? -3 : 0;

  if (tile.kind.category !== "suited") {
    return matching >= 2 ? 8 + exhaustedPenalty : 1 + exhaustedPenalty;
  }

  const suited = tile.kind;
  const neighborScore = [-2, -1, 1, 2].reduce((score, offset) => {
    const rank = suited.rank + offset;
    if (rank < 1 || rank > 9) {
      return score;
    }
    const neighborKey = `${suited.suit[0]}${rank}`;
    const inHand = hand.some(
      (candidate) => tileKey(candidate.kind) === neighborKey,
    );
    const visible = visibleCounts.get(neighborKey) ?? 0;
    return score + (inHand ? 2 : 0) - (visible >= 4 ? 1 : 0);
  }, 0);

  return matching * 4 + neighborScore + exhaustedPenalty;
}
