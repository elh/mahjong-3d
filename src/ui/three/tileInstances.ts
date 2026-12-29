import type * as THREE from "three";
import type { TileInstance } from "../../sim/tiles";
import { allTileImageUrls, tileImage } from "../tileImages";
import { tileSize } from "./tableLayout";

export const atlasColumns = 8;
export const atlasRows = 6;
// The bottom-right cell has no ink. Keep it reserved for hidden faces.
export const blankCell = atlasColumns * atlasRows - 1;
export const faceCells = new Map(
  allTileImageUrls().map((url, index) => [url, index]),
);

export type TileFace = { cell: number; depth: number };
const hiddenFace = { cell: blankCell, depth: 0 };

// Match the original inset depths. Broad dots need a shallower recess so the
// inner wall doesn't swallow the smaller rings when seen at grazing angles.
export function tileFace(tile: TileInstance, visible: boolean): TileFace {
  if (!visible) return hiddenFace;
  const cell = faceCells.get(tileImage(tile));
  if (cell === undefined) return hiddenFace;
  const dots = tile.kind.category === "suited" && tile.kind.suit === "dots";
  return { cell, depth: dots ? 0.017 : 0.028 };
}

function visibleThroughParents(object: THREE.Object3D) {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (!node.visible) return false;
  }
  return true;
}

// The animation and the rigid body briefly coexist during a discard.
// Test visibility on the complete parent chain before assigning a slot.
export function packTiles(
  roots: ReadonlyMap<THREE.Group, TileFace>,
  tiles: THREE.InstancedMesh,
  cells: THREE.InstancedBufferAttribute,
) {
  let count = 0;
  for (const [root, { cell, depth }] of roots) {
    if (!visibleThroughParents(root)) continue;
    tiles.setMatrixAt(count, root.matrixWorld);
    cells.setXYZ(
      count,
      cell % atlasColumns,
      Math.floor(cell / atlasColumns),
      depth,
    );
    count++;
  }
  tiles.count = count;
  tiles.instanceMatrix.needsUpdate = true;
  cells.needsUpdate = true;
}

// Four local directions (-X, +X, -Y, +Y) cover rows and stacks. Work from
// the final instance transforms so a drawn tile takes its shadow with it.
// The deck is bounded at 144 tiles. Reject distant pairs before projecting.
export function packContacts(
  tiles: THREE.InstancedMesh,
  contacts: THREE.InstancedBufferAttribute,
) {
  const m = tiles.instanceMatrix.array;
  const end = tiles.count * 16;
  const falloff = 0.06;
  const { width, height, depth } = tileSize;
  const reachSquared = (width + falloff) ** 2 + height ** 2 + (depth / 2) ** 2;
  for (let i = 0; i < end; i += 16) {
    let left = 0,
      right = 0,
      back = 0,
      face = 0;
    for (let j = 0; j < end; j += 16) {
      if (i === j) continue;
      const dx = m[j + 12] - m[i + 12];
      const dy = m[j + 13] - m[i + 13];
      const dz = m[j + 14] - m[i + 14];
      if (dx * dx + dy * dy + dz * dz > reachSquared) continue;

      const x = dx * m[i] + dy * m[i + 1] + dz * m[i + 2];
      const y = dx * m[i + 4] + dy * m[i + 5] + dz * m[i + 6];
      const z = dx * m[i + 8] + dy * m[i + 9] + dz * m[i + 10];
      const overlap = Math.max(0, 1 - Math.abs(z) / (depth / 2));
      if (!overlap) continue;
      const side =
        overlap *
        Math.max(0, 1 - Math.abs(y) / height) *
        Math.max(0, 1 - Math.abs(Math.abs(x) - width) / falloff);
      const layer =
        overlap *
        Math.max(0, 1 - Math.abs(x) / width) *
        Math.max(0, 1 - Math.abs(Math.abs(y) - height) / falloff);
      if (x < 0) left = Math.max(left, side);
      else right = Math.max(right, side);
      if (y < 0) back = Math.max(back, layer);
      else face = Math.max(face, layer);
    }
    contacts.setXYZW(i / 16, left, right, back, face);
  }
  contacts.needsUpdate = true;
}
