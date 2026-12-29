import * as THREE from "three";
import {
  railHeight,
  railWidth,
  tableHalfSize,
  tableSlabDepth,
} from "./tableLayout";

export const cameraTarget: [number, number, number] = [0, -0.92, 0];

// Keep the same horizontal clearance on tablets and portrait displays.
export function verticalFov(base: number, aspect: number) {
  const halfWidth = aspect <= 0.8 ? 0.35 : 0.47;
  const fitWidth = 2 * Math.atan(halfWidth / aspect) * THREE.MathUtils.RAD2DEG;
  return Math.max(base, Math.min(88, fitWidth));
}

// Bounds measured from the felt origin, including the bottom of the slab.
// Work in camera space so a throw toward the camera gets more clearance
// than one traveling away, regardless of the seat or the user's orbit.
const rim = tableHalfSize + railWidth;
const corners = [-rim, rim].flatMap((x) =>
  [-rim, rim].flatMap((z) =>
    [-tableSlabDepth, railHeight].map((y) => new THREE.Vector3(x, y, z)),
  ),
);
const point = new THREE.Vector3();
const cameraSpace = new THREE.Matrix4();

export function frameTableFlip(
  camera: THREE.PerspectiveCamera,
  tableWorld: THREE.Matrix4,
  elapsed: number,
) {
  const distance = camera.position.distanceTo(point.set(...cameraTarget));
  const progress = THREE.MathUtils.smootherstep(elapsed, 0.12, 0.96);
  const lift = THREE.MathUtils.smootherstep(elapsed, 0.24, 0.8);
  // Follow part of the motion so the trailing tiles stay in the shot.
  point.setFromMatrixPosition(tableWorld);
  camera.position.addScaledVector(point, 0.6 * lift);
  camera.position.y += 2 * lift;

  camera.updateMatrixWorld();
  cameraSpace.multiplyMatrices(camera.matrixWorldInverse, tableWorld);
  const scaleX = camera.projectionMatrix.elements[0];
  const scaleY = camera.projectionMatrix.elements[5];
  let pullback = (22 - distance) * progress;
  for (const corner of corners) {
    point.copy(corner).applyMatrix4(cameraSpace);
    const depth = Math.max(
      Math.abs(point.x * scaleX),
      Math.abs(point.y * scaleY),
    );
    pullback = Math.max(pullback, point.z + depth / 0.96);
  }
  camera.translateZ(pullback);
}
