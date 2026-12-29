import type * as THREE from "three";
import { allTileImageUrls } from "../tileImages";

export const atlasColumns = 8;
export const atlasRows = 6;
// The bottom-right cell has no ink. Keep it reserved for hidden faces.
export const blankCell = atlasColumns * atlasRows - 1;
export const faceCells = new Map(
  allTileImageUrls().map((url, index) => [url, index]),
);

function visibleThroughParents(object: THREE.Object3D) {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (!node.visible) return false;
  }
  return true;
}

// The animation and the rigid body briefly coexist during a discard.
// Test visibility on the complete parent chain before assigning a slot.
export function packTiles(
  roots: ReadonlyMap<THREE.Group, number>,
  tiles: THREE.InstancedMesh,
  cells: THREE.InstancedBufferAttribute,
) {
  let count = 0;
  for (const [root, id] of roots) {
    if (!visibleThroughParents(root)) continue;
    tiles.setMatrixAt(count, root.matrixWorld);
    cells.setXY(count, id % atlasColumns, Math.floor(id / atlasColumns));
    count++;
  }
  tiles.count = count;
  tiles.instanceMatrix.needsUpdate = true;
  cells.needsUpdate = true;
}
