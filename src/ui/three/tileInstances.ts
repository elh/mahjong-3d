import type * as THREE from "three";
import type { TileInstance } from "../../sim/tiles";
import { allTileImageUrls, tileImage } from "../tileImages";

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
