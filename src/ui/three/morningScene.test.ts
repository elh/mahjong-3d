import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createTileSet } from "../../sim/tiles";
import { tileImage } from "../tileImages";
import { sampleBreeze } from "./morningMaterials";
import {
  playerRevealedHandPosition,
  playerWinningTilePosition,
  tileSize,
} from "./tableLayout";
import {
  atlasColumns,
  atlasRows,
  blankCell,
  faceCells,
  packContacts,
  packTiles,
  tileFace,
} from "./tileInstances";

describe("Morning in Taipei", () => {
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
