import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createTileSet } from "../../sim/tiles";
import { tileImage } from "../tileImages";
import { createFilmGrain } from "./filmGrain";
import { sampleBreeze } from "./morningMaterials";
import { cameraTarget, frameTableFlip, verticalFov } from "./tableCamera";
import {
  playerRevealedHandPosition,
  playerWinningTilePosition,
  tileSize,
} from "./tableLayout";
import {
  glazedFurniture,
  roomTargetSize,
  slattedShell,
} from "./teahouseDetails";
import {
  atlasColumns,
  atlasRows,
  blankCell,
  faceCells,
  packContacts,
  packTiles,
  tileFace,
} from "./tileInstances";

async function loadTeahouse() {
  const file = Bun.file(
    new URL("../../../public/morning/teahouse.glb", import.meta.url),
  );
  return new GLTFLoader().parseAsync(await file.arrayBuffer(), "");
}

describe("Morning in Taipei", () => {
  test("grain is centered and animates at 30 Hz without texture uploads", () => {
    const film = createFilmGrain();
    const texture = film.uniforms.filmNoise.value;
    const offset = film.uniforms.filmOffset.value;
    const version = texture.version;
    const samples = texture.image.data as Uint8Array;
    expect(samples.byteLength).toBe(65536);
    expect(texture.format).toBe(THREE.RedFormat);
    const mean = samples.reduce((sum, n) => sum + n, 0) / samples.length;
    expect(Math.abs(mean - 127.5)).toBeLessThan(0.5);
    for (let i = 0; i < 120; i++) {
      const start = offset.clone();
      film.update((i + 0.5) / 30);
      expect(offset.equals(start)).toBe(true);
      film.update((i + 1) / 30);
      expect(offset.equals(start)).toBe(false);
    }
    expect(texture.version).toBe(version);
    film.dispose();
  });

  test("the room fits the viewport within its own full and preview pixel limits", () => {
    expect(roomTargetSize(1920, 1080, false)).toEqual({
      width: 1200,
      height: 675,
    });
    expect(roomTargetSize(1080, 1920, false)).toEqual({
      width: 675,
      height: 1200,
    });
    expect(roomTargetSize(800, 600, true)).toEqual({ width: 280, height: 210 });
    expect(roomTargetSize(800, 600, false)).toEqual({
      width: 800,
      height: 600,
    });
    expect(roomTargetSize(0, 0, true)).toEqual({ width: 1, height: 1 });
  });

  test("raised wood stays on the window wall and within its atlas panel", async () => {
    const { scene } = await loadTeahouse();
    const source = (scene.getObjectByName("Teahouse") as THREE.Mesh).geometry;
    const originalCount = source.attributes.position.count;
    const { geometry: shell } = slattedShell(source);
    const { position, uv, color } = shell.attributes;
    expect(source.attributes.position.count).toBe(originalCount);
    expect(uv.count).toBe(position.count);
    expect(color.count).toBe(position.count);
    expect(shell.groups).toHaveLength(0);
    expect(shell.index!.count / 3).toBeLessThan(2500);
    const relief = new THREE.Box3();
    const samples = new THREE.Box2();
    for (let i = originalCount; i < position.count; i++) {
      relief.expandByPoint(
        new THREE.Vector3().fromBufferAttribute(position, i),
      );
      samples.expandByPoint(new THREE.Vector2(uv.getX(i), uv.getY(i)));
    }
    expect(relief.min.z).toBeCloseTo(-8.1);
    expect(relief.max.z - relief.min.z).toBeGreaterThan(0.1);
    expect(relief.max.z).toBeLessThan(-7.9);
    expect(samples.min.x).toBeGreaterThan(0);
    expect(samples.max.x).toBeLessThan(0.5);
    expect(samples.min.y).toBeGreaterThan(2 / 3);
    expect(samples.max.y).toBeLessThan(5 / 6);
  });

  test("the window clears the full low orbit and regains its depth from inside", async () => {
    const { scene } = await loadTeahouse();
    const source = (scene.getObjectByName("Teahouse") as THREE.Mesh).geometry;
    const shell = slattedShell(source);
    const mesh = new THREE.Mesh(shell.geometry, new THREE.MeshBasicMaterial());
    const ray = new THREE.Raycaster();
    const eye = new THREE.Vector3();
    const target = new THREE.Vector3(...cameraTarget);
    const direction = new THREE.Vector3();
    for (let degree = 0; degree < 360; degree++) {
      eye
        .setFromSphericalCoords(
          10.4,
          Math.PI / 2.35,
          THREE.MathUtils.degToRad(degree),
        )
        .add(target);
      shell.updateSlatVisibility(eye.z);
      ray.set(eye, direction.copy(target).sub(eye).normalize());
      ray.far = eye.distanceTo(target);
      expect(ray.intersectObject(mesh)).toHaveLength(0);
    }

    // Within the bevels, keep all original panels but none of the relief.
    shell.updateSlatVisibility(-8.03);
    expect(shell.geometry.drawRange.count).toBe(source.index!.count);
    shell.updateSlatVisibility(0);
    ray.set(new THREE.Vector3(-1.71, 0, 0), new THREE.Vector3(0, 0, -1));
    expect(ray.intersectObject(mesh)[0].distance).toBeCloseTo(7.957, 3);
    mesh.material.dispose();
    shell.geometry.dispose();
  });

  test("window highlights use the existing furniture mesh without modifying the cached bake", async () => {
    const { scene } = await loadTeahouse();
    const source = (scene.getObjectByName("Furniture") as THREE.Mesh).geometry;
    const baked = source.attributes.color.array.slice();
    const detailed = glazedFurniture(source);
    const { normal, position, finish } = detailed.attributes;
    expect(source.hasAttribute("finish")).toBe(false);
    expect(source.attributes.color.array).toEqual(baked);
    expect(position.array).toEqual(source.attributes.position.array);
    expect(detailed.index!.count).toBe(source.index!.count);
    expect(normal.count).toBe(position.count);
    expect(finish.count).toBe(position.count);
    const glaze = new THREE.Box3();
    for (let i = 0; i < finish.count; i++) {
      if (finish.getX(i) > 0.5)
        glaze.expandByPoint(
          new THREE.Vector3().fromBufferAttribute(position, i),
        );
    }
    expect(glaze.isEmpty()).toBe(false);
    expect(glaze.min.y).toBeGreaterThan(-1.075);
    expect(glaze.max.y).toBeCloseTo(-0.149);
    expect(glaze.min.x).toBeGreaterThan(5);
    expect(glaze.max.x).toBeLessThan(7.3);
  });

  test("the teahouse has one textured shell and one lit furniture mesh", async () => {
    const { scene } = await loadTeahouse();
    const meshes: THREE.Mesh[] = [];
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh) meshes.push(object);
    });
    expect(meshes).toHaveLength(2);
    const shell = meshes.find((m) => m.name === "Teahouse")!;
    const props = meshes.find((m) => m.name === "Furniture")!;
    expect(shell.geometry.hasAttribute("uv")).toBe(true);
    expect(shell.geometry.hasAttribute("color")).toBe(true);
    expect(props.geometry.hasAttribute("color")).toBe(true);
    expect(new THREE.Box3().setFromObject(shell).min.y).toBeCloseTo(-4.55);
    expect(props.geometry.index!.count / 3).toBeLessThan(30000);
  });

  test("the tea set, incense and plants clear the lowest orbit", async () => {
    const { scene } = await loadTeahouse();
    const tip = scene.getObjectByName("IncenseTip")!.position;
    const props = scene.getObjectByName("Furniture") as THREE.Mesh;
    const vertices = props.geometry.getAttribute("position");
    // At the shallowest desktop angle, the furthest zoom is the tightest
    // sightline. Use the apron corner radius to cover all azimuths.
    const radius = Math.hypot(3.25, 3.255);
    const bottom = -0.765;
    const angle = Math.PI / 2.35;
    const slope =
      (cameraTarget[1] + 10.4 * Math.cos(angle) - bottom) /
      (10.4 * Math.sin(angle) - radius);
    const point = new THREE.Vector3();
    let clearance = Infinity;
    let tipDistance = Infinity;
    for (let i = 0; i < vertices.count; i++) {
      point.fromBufferAttribute(vertices, i);
      tipDistance = Math.min(tipDistance, point.distanceTo(tip));
      const outside = Math.hypot(point.x, point.z) - radius;
      if (outside > 0) {
        clearance = Math.min(clearance, bottom + outside * slope - point.y);
      }
    }
    expect(tipDistance).toBeLessThan(0.001);
    expect(clearance).toBeGreaterThan(0);
  });

  test("the flip keeps all eight rim corners in frame from every seat", () => {
    const point = new THREE.Vector3();
    let largest = 0;
    for (const aspect of [16 / 9, 1, 390 / 844]) {
      const camera = new THREE.PerspectiveCamera(
        verticalFov(43, aspect),
        aspect,
        0.1,
        100,
      );
      for (let seat = 0; seat < 4; seat++) {
        const angle = (seat * Math.PI) / 2;
        for (const t of [0, 0.45, 0.65, 0.9, 1.2, 1.6, 2]) {
          // Travel past the edge of the playing area and back down through
          // floor height. Test the camera independently of Rapier stepping.
          const slab = new THREE.Matrix4()
            .makeRotationY(angle)
            .multiply(
              new THREE.Matrix4().makeTranslation(0, 3 * t * (1 - t), -5 * t),
            )
            .multiply(new THREE.Matrix4().makeRotationX(3 * t));
          camera.position.set(-2.68, 6.65, 7.79);
          camera.lookAt(...cameraTarget);
          frameTableFlip(camera, slab, t);
          camera.updateMatrixWorld();
          for (const x of [-3.436, 3.436])
            for (const z of [-3.436, 3.436])
              for (const y of [-0.24, 0.095]) {
                point.set(x, y, z).applyMatrix4(slab).project(camera);
                largest = Math.max(
                  largest,
                  Math.abs(point.x),
                  Math.abs(point.y),
                );
                expect(Math.abs(point.z)).toBeLessThan(1);
              }
        }
      }
    }
    expect(largest).toBeLessThanOrEqual(0.96001);
  });

  test("foliage moves and thin clouds only partially dim direct light", () => {
    const breeze = new THREE.Vector4();
    sampleBreeze(0, breeze);
    expect(breeze.toArray()).toEqual([0, 0, 0, 1]);
    sampleBreeze(1, breeze);
    expect(breeze.x).not.toBe(0);
    expect(breeze.z).not.toBe(0);
    const light = Array.from({ length: 120 }, (_, i) => {
      sampleBreeze(i / 2, breeze);
      return breeze.w;
    });
    expect(Math.min(...light)).toBeGreaterThanOrEqual(0.83);
    expect(Math.min(...light)).toBeLessThan(0.9);
    expect(Math.max(...light)).toBe(1);
  });

  test("contacts follow rotated rows and stacks and fade after a draw", () => {
    const tiles = new THREE.InstancedMesh(
      new THREE.BoxGeometry(),
      new THREE.MeshBasicMaterial(),
      3,
    );
    const contacts = new THREE.InstancedBufferAttribute(
      new Float32Array(12),
      4,
    );
    const row = new THREE.Matrix4().makeRotationY(Math.PI / 2);
    const place = (i: number, x: number, y: number) => {
      tiles.setMatrixAt(
        i,
        row.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, 0)),
      );
    };
    place(0, 0, 0);
    place(1, tileSize.width, 0);
    place(2, 0, tileSize.height);
    packContacts(tiles, contacts);
    expect(contacts.getX(0)).toBe(0);
    expect(contacts.getY(0)).toBeCloseTo(1);
    expect(contacts.getZ(0)).toBe(0);
    expect(contacts.getW(0)).toBeCloseTo(1);
    expect(contacts.getX(1)).toBeCloseTo(1);
    expect(contacts.getZ(2)).toBeCloseTo(1);

    tiles.count = 2;
    place(1, tileSize.width + 0.03, 0);
    packContacts(tiles, contacts);
    expect(contacts.getY(0)).toBeCloseTo(0.5);
    expect(contacts.getW(0)).toBe(0);
    place(1, 1, 0);
    packContacts(tiles, contacts);
    expect(contacts.getY(0)).toBe(0);
    expect(contacts.getX(1)).toBe(0);
  });

  test("all 144 tiles resolve to artwork apart from the reserved blank", () => {
    const deck = createTileSet();
    expect(deck).toHaveLength(144);
    expect(faceCells.size).toBe(42);
    expect(blankCell).toBeLessThan(atlasColumns * atlasRows);
    for (const tile of deck) {
      expect(faceCells.get(tileImage(tile))).toBeLessThan(blankCell);
    }
  });

  test("engraving uses a shallow cut for dots and none for a hidden face", () => {
    for (const tile of createTileSet()) {
      const dots = tile.kind.category === "suited" && tile.kind.suit === "dots";
      expect(tileFace(tile, true)).toEqual({
        cell: faceCells.get(tileImage(tile))!,
        depth: dots ? 0.017 : 0.028,
      });
      expect(tileFace(tile, false)).toEqual({ cell: blankCell, depth: 0 });
    }
  });

  test("a revealed hand starts the flip clear of all four rails", () => {
    for (const player of [0, 1, 2, 3] as const) {
      const row = Array.from({ length: 16 }, (_, i) =>
        playerRevealedHandPosition(player, i, 16),
      );
      row.push(playerWinningTilePosition(player, 16));
      for (const [x, , z] of row) {
        expect(
          Math.max(Math.abs(x), Math.abs(z)) + tileSize.depth / 2,
        ).toBeLessThan(3.24);
      }
    }
  });

  test("the bundled mould respects the replay and collider dimensions", async () => {
    const file = Bun.file(
      new URL("../../../public/morning/table.glb", import.meta.url),
    );
    const { scene } = await new GLTFLoader().parseAsync(
      await file.arrayBuffer(),
      "",
    );
    for (const part of ["Ivory", "Maple", "Baize"]) {
      expect(scene.getObjectByName(part)).toBeInstanceOf(THREE.Mesh);
    }
    const bounds = new THREE.Box3().setFromObject(
      scene.getObjectByName("Ivory")!,
    );
    const size = bounds.getSize(new THREE.Vector3());
    expect(bounds.getCenter(new THREE.Vector3()).length()).toBeLessThan(0.0001);
    for (const [axis, limit] of [
      ["x", tileSize.width],
      ["y", tileSize.height],
      ["z", tileSize.depth],
    ] as const) {
      expect(size[axis]).toBeLessThanOrEqual(limit + 0.0001);
      expect(size[axis]).toBeGreaterThan(limit - 0.002);
    }
    const top = new THREE.Box3().setFromObject(scene.getObjectByName("Baize")!);
    expect(top.max.y).toBeCloseTo(0);
  });

  test("a discard switches from the animation to the body once, in world space", () => {
    const hand = new THREE.Group();
    const moving = new THREE.Group();
    const body = new THREE.Group();
    const landed = new THREE.Group();
    hand.add(moving);
    body.add(landed);
    body.visible = false;
    hand.position.set(3, 1, 1);
    moving.position.set(-1, 1, 0);
    body.position.set(-0.5, 0.075, 0);
    hand.updateMatrixWorld();
    body.updateMatrixWorld();
    const order = new Map([
      [moving, { cell: blankCell, depth: 0 }],
      [landed, { cell: 10, depth: 0.017 }],
    ]);
    const batch = new THREE.InstancedMesh(
      new THREE.BoxGeometry(),
      new THREE.MeshBasicMaterial(),
      2,
    );
    const cells = new THREE.InstancedBufferAttribute(new Float32Array(6), 3);
    const world = new THREE.Matrix4();
    packTiles(order, batch, cells);
    expect(batch.count).toBe(1);
    expect(cells.getX(0)).toBe(blankCell % atlasColumns);
    batch.getMatrixAt(0, world);
    expect(new THREE.Vector3().setFromMatrixPosition(world).toArray()).toEqual([
      2, 2, 1,
    ]);
    moving.visible = false;
    body.visible = true;
    packTiles(order, batch, cells);
    expect(batch.count).toBe(1);
    expect([cells.getX(0), cells.getY(0)]).toEqual([2, 1]);
    expect(cells.getZ(0)).toBeCloseTo(0.017);
    batch.getMatrixAt(0, world);
    expect(world.elements[12]).toBeCloseTo(-0.5);
    body.visible = false;
    packTiles(order, batch, cells);
    expect(batch.count).toBe(0);
  });
});
