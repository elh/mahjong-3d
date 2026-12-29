import { useThree } from "@react-three/fiber";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import * as THREE from "three";
import type { TileInstance } from "../../sim/tiles";
import { tileSize } from "./tableLayout";

import {
  atlasRows,
  atlasColumns,
  tileFace,
  type TileFace,
  faceCells,
  packContacts,
  packTiles,
} from "./tileInstances";

const capacity = 160; // 144 tiles plus transient animation handoffs
const TileRoots = createContext<Map<THREE.Group, TileFace> | null>(null);

export function createFaceAtlas(
  getImage: (url: string) => CanvasImageSource | undefined,
) {
  const canvas = document.createElement("canvas");
  const w = 192;
  const h = 256;
  canvas.width = w * atlasColumns;
  canvas.height = h * atlasRows;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas for Mahjong tile artwork");
  for (const [url, id] of faceCells) {
    const image = getImage(url);
    if (!image) continue;
    const left = (id % atlasColumns) * w;
    const top = Math.floor(id / atlasColumns) * h;
    context.drawImage(image, left + 14, top + 17, w - 28, h - 34);
  }
  const atlas = new THREE.CanvasTexture(canvas);
  // Keep transparent atlas pixels from bleeding black into the enamel in
  // lower mip levels. The shader recovers the pigment before shading it.
  atlas.premultiplyAlpha = true;
  atlas.flipY = false;
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 8;
  return atlas;
}

export function TileBlock({
  tile,
  faceUp,
  faceVisible = true,
}: {
  tile: TileInstance;
  faceUp: boolean;
  faceVisible?: boolean;
}) {
  const roots = useContext(TileRoots);
  const ref = useRef<THREE.Group>(null);
  const face = useMemo(
    () => tileFace(tile, faceUp && faceVisible),
    [tile, faceUp, faceVisible],
  );
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !roots) return;
    roots.set(root, face);
    return () => {
      roots.delete(root);
    };
  }, [face, roots]);
  return <group ref={ref} rotation={[faceUp ? 0 : Math.PI, 0, 0]} />;
}

// Every pose still belongs to the replay/animation or Rapier group. Only the
// last step is batched, so flick handoffs and the full table flip stay intact.
export function TileBatch({
  geometry,
  material,
  children,
  contacts,
}: {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  children: ReactNode;
  contacts: boolean;
}) {
  const [roots] = useState(() => new Map<THREE.Group, TileFace>());
  const scene = useThree((state) => state.scene);
  const batch = useRef<THREE.InstancedMesh>(null);
  const shadow = useRef<THREE.InstancedMesh>(null);
  const mesh = useMemo(() => {
    const copy = geometry.clone();
    const cells = new THREE.InstancedBufferAttribute(
      new Float32Array(capacity * 3),
      3,
    );
    copy.setAttribute("faceCell", cells);
    const neighbours = new THREE.InstancedBufferAttribute(
      new Float32Array(capacity * 4),
      4,
    ).setUsage(THREE.DynamicDrawUsage);
    copy.setAttribute("neighbours", neighbours);
    return { copy, cells, neighbours };
  }, [geometry]);
  useEffect(() => () => mesh.copy.dispose(), [mesh]);
  // Three has updated the whole scene at this point, including this tick's
  // Rapier and animation callbacks, but hasn't drawn the shadow map yet.
  useLayoutEffect(() => {
    const previous = scene.onBeforeRender.bind(scene);
    scene.onBeforeRender = (...args) => {
      previous(...args);
      const tiles = batch.current;
      if (!tiles) return;
      packTiles(roots, tiles, mesh.cells);
      packContacts(tiles, mesh.neighbours);
      if (shadow.current) {
        if (shadow.current.instanceMatrix !== tiles.instanceMatrix) {
          tiles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          shadow.current.instanceMatrix = tiles.instanceMatrix;
        }
        shadow.current.count = tiles.count;
      }
    };
    return () => {
      scene.onBeforeRender = previous;
    };
  }, [scene, roots, mesh]);
  return (
    <TileRoots.Provider value={roots}>
      {children}
      <instancedMesh
        ref={batch}
        args={[mesh.copy, material, capacity]}
        castShadow
        receiveShadow
        frustumCulled={false}
      />
      <instancedMesh
        ref={shadow}
        args={[undefined, undefined, capacity]}
        visible={contacts}
        frustumCulled={false}
      >
        <planeGeometry />
        <shaderMaterial
          transparent
          depthWrite={false}
          toneMapped={false}
          vertexShader={footprint}
          fragmentShader={contact}
        />
      </instancedMesh>
    </TileRoots.Provider>
  );
}

// A soft occlusion footprint for the bottom layer. It shortens as a tile
// stands up and fades as soon as it leaves the felt.
const footprint = `
  varying vec2 local;
  varying vec2 halfSize;
  varying float strength;
  void main() {
    vec3 p = instanceMatrix[3].xyz;
    vec3 axis = instanceMatrix[0].xyz;
    vec2 right = normalize(axis.xz + vec2(1e-6,0.));
    vec2 down = vec2(right.y,-right.x);
    float upright = abs(instanceMatrix[2].y);
    float height = mix(${tileSize.height / 2},${tileSize.depth / 2},upright);
    halfSize = vec2(${tileSize.width / 2},mix(${tileSize.depth / 2},${tileSize.height / 2},upright));
    strength = 1.-smoothstep(.012,.126,p.y-height);
    local = position.xy * (2.*halfSize+.21);
    p.xz += right*local.x + down*local.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(p.x,.002,p.z,1.);
  }
`;

const contact = `
  varying vec2 local;
  varying vec2 halfSize;
  varying float strength;
  void main() {
    vec2 q = abs(local)-halfSize+.023;
    float d = length(max(q,0.)) + min(max(q.x,q.y),0.) - .023;
    float shade = .44*exp(-max(0.,d+.007)*75.) + .23*(1.-smoothstep(-.03,.102,d));
    gl_FragColor = vec4(.036,.018,.004,shade*strength);
  }
`;
