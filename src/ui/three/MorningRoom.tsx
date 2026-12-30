import { useFrame, useLoader } from "@react-three/fiber";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { createFilmGrain } from "./filmGrain";
import {
  type DaylightSettings,
  morningMaterial,
  sampleBreeze,
} from "./morningMaterials";
import { sceneMode } from "../sceneMode";
import { TileBatch } from "./TileBatch";
import { Teahouse } from "./Teahouse";

const root = `${import.meta.env.BASE_URL ?? "/"}morning/`;
const modelUrl = `${root}table.glb`;
const probeUrl = `${root}window.hdr`;
const maps = ["daylight", "wool", "maple"].map((name) => `${root}${name}.jpg`);
if (typeof document !== "undefined") {
  useLoader.preload(GLTFLoader, modelUrl);
  useLoader.preload(HDRLoader, probeUrl);
  useLoader.preload(THREE.TextureLoader, maps);
}

function geometry(scene: THREE.Group, name: string) {
  const item = scene.getObjectByName(name);
  if (!(item instanceof THREE.Mesh))
    throw new Error(`Missing morning model: ${name}`);
  return item.geometry as THREE.BufferGeometry;
}

type Table = {
  felt: THREE.Material;
  rail: THREE.Material;
  clothMesh: THREE.BufferGeometry;
  woodMesh: THREE.BufferGeometry;
};
const TableContext = createContext<Table | null>(null);

export function TableSurface() {
  const table = useContext(TableContext);
  if (!table) return null;
  return (
    <group>
      <mesh geometry={table.clothMesh} material={table.felt} receiveShadow />
      <mesh
        geometry={table.woodMesh}
        material={table.rail}
        castShadow
        receiveShadow
      />
    </group>
  );
}

export function MorningRoom({
  children,
  settings,
  atlas,
  seal,
  polished,
  flipping,
  preview,
  shadowMapSize,
  animateDaylight,
}: {
  children: ReactNode;
  settings: DaylightSettings;
  atlas: THREE.Texture;
  seal: THREE.Texture | undefined;
  polished: boolean;
  flipping: boolean;
  preview: boolean;
  shadowMapSize: number;
  animateDaylight: boolean;
}) {
  const { scene } = useLoader(GLTFLoader, modelUrl);
  const probe = useLoader(HDRLoader, probeUrl);
  const [sun, wool, maple] = useLoader(THREE.TextureLoader, maps);
  const bounce = useRef<THREE.DirectionalLight>(null);
  const elapsed = useRef(0);
  const breeze = useMemo(() => new THREE.Vector4(0, 0, 0, 1), []);
  const film = useMemo(
    () => (preview || sceneMode !== "teahouse" ? undefined : createFilmGrain()),
    [preview],
  );
  useEffect(() => () => film?.dispose(), [film]);
  const finishes = useMemo(() => {
    for (const texture of [wool, maple]) {
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 4;
    }
    probe.mapping = THREE.EquirectangularReflectionMapping;
    const materials = {
      tile: morningMaterial("ivory", settings, sun, breeze, atlas, {
        polished,
        film,
      }),
      felt: morningMaterial("baize", settings, sun, breeze, wool, {
        seal,
        film,
      }),
      rail: morningMaterial("maple", settings, sun, breeze, maple, { film }),
    };
    if (settings.environment)
      for (const material of Object.values(materials)) material.envMap = probe;
    return materials;
  }, [sun, breeze, atlas, polished, wool, maple, seal, probe, settings, film]);
  useEffect(
    () => () => {
      for (const material of Object.values(finishes)) material.dispose();
    },
    [finishes],
  );
  const table = useMemo(
    () => ({
      clothMesh: geometry(scene, "Baize"),
      woodMesh: geometry(scene, "Maple"),
      felt: finishes.felt,
      rail: finishes.rail,
    }),
    [scene, finishes],
  );
  useFrame(({ camera }, delta) => {
    if (bounce.current) bounce.current.position.copy(camera.position);
    if (animateDaylight && !preview) {
      elapsed.current += Math.min(delta, 0.1);
      sampleBreeze(elapsed.current, breeze);
      film?.update(elapsed.current);
    }
  });
  return (
    <TableContext.Provider value={table}>
      <color attach="background" args={["#192521"]} />
      {sceneMode === "teahouse" ? (
        <Teahouse preview={preview} animate={animateDaylight} film={film} />
      ) : null}
      <ambientLight color="#ffeedf" intensity={settings.ambientIntensity} />
      <hemisphereLight
        color="#93c3d6"
        groundColor="#b28354"
        intensity={settings.fillIntensity}
      />
      <directionalLight
        castShadow
        position={[settings.keyX, settings.keyY, settings.keyZ]}
        color="#ffdb89"
        intensity={settings.keyIntensity}
        shadow-mapSize={[shadowMapSize, shadowMapSize]}
        shadow-camera-near={0.5}
        shadow-camera-far={18}
        shadow-camera-top={4}
        shadow-camera-bottom={-4}
        shadow-camera-left={-4.94}
        shadow-camera-right={4.94}
        shadow-bias={-0.00014}
        shadow-normalBias={0.004}
        shadow-radius={3.7}
      />
      <directionalLight
        ref={bounce}
        color="#ffebd5"
        intensity={settings.cameraFillIntensity}
      />
      <TileBatch
        geometry={geometry(scene, "Ivory")}
        material={finishes.tile}
        contacts={!flipping}
      >
        {children}
      </TileBatch>
    </TableContext.Provider>
  );
}
