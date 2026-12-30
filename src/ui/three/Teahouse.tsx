import { useFrame, useLoader, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { sceneMode } from "../sceneMode";
import { Incense } from "./Incense";
import { type FilmGrain, withFilmGrain } from "./filmGrain";
import {
  furnitureMaterial,
  glazedFurniture,
  roomTargetSize,
  slattedShell,
} from "./teahouseDetails";

const base = `${import.meta.env.BASE_URL ?? "/"}morning/teahouse`;
const model = `${base}.glb`;
const atlas = `${base}.jpg`;

if (sceneMode === "teahouse" && typeof document !== "undefined") {
  useLoader.preload(GLTFLoader, model);
  useLoader.preload(THREE.TextureLoader, atlas);
}

function bakedRoom(source: THREE.Group, texture: THREE.Texture) {
  const room = new THREE.Scene();
  room.background = new THREE.Color("#192521");
  texture.flipY = false;
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
  const plaster = new THREE.MeshBasicMaterial({
    map: texture,
    vertexColors: true,
  });
  const furniture = furnitureMaterial();
  // Both meshes are exported in room coordinates. The loader owns the
  // originals, so dispose only the two detailed geometries created here.
  const shell = slattedShell(roomGeometry(source, "Teahouse"));
  const props = glazedFurniture(roomGeometry(source, "Furniture"));
  room.add(
    new THREE.Mesh(shell.geometry, plaster),
    new THREE.Mesh(props, furniture),
  );
  return {
    room,
    shell,
    tip: source.getObjectByName("IncenseTip")?.position,
    dispose() {
      shell.geometry.dispose();
      props.dispose();
      plaster.dispose();
      furniture.dispose();
    },
  };
}

function roomGeometry(source: THREE.Group, name: string) {
  const part = source.getObjectByName(name);
  if (!(part instanceof THREE.Mesh))
    throw new Error(`Missing teahouse mesh: ${name}`);
  return part.geometry as THREE.BufferGeometry;
}

// One bilinear sample keeps the furniture legible at the capped resolution.
// The far plane lets the table and tiles stay sharp at full canvas size.
const vertexShader = `
  varying vec2 sampleUv;
  void main() {
    sampleUv = uv;
    gl_Position = vec4(position.xy, 1., 1.);
  }
`;

const fragmentShader = `
  varying vec2 sampleUv;
  uniform sampler2D room;
  void main() {
    // Warm the bright window and glaze while keeping the shaded wood cool.
    // Apply the falloff here so it never darkens the tabletop or tile faces.
    vec3 rgb = texture2D(room, sampleUv).rgb;
    float luma = dot(rgb, vec3(.24, .68, .08));
    float gold = smoothstep(.16, .62, luma);
    vec2 offset = sampleUv - .5;
    float vignette = 1. - .38 * smoothstep(.11, .57, dot(offset, offset));
    rgb = rgb * vec3(.66, .64, .60) + luma * vec3(.04, .087, .124);
    rgb = (rgb + vec3(.91, .59, .22) * gold) * vignette + vec3(.002, .0024, .0026);
    gl_FragColor = vec4(rgb, 1.);
    #include <colorspace_fragment>
  }
`;

const filmShader = withFilmGrain(fragmentShader);

export function Teahouse({
  preview,
  animate,
  film,
}: {
  preview: boolean;
  animate: boolean;
  film?: FilmGrain;
}) {
  const { scene } = useLoader(GLTFLoader, model);
  const texture = useLoader(THREE.TextureLoader, atlas);
  const interior = useMemo(() => bakedRoom(scene, texture), [scene, texture]);
  const { width, height } = useThree((state) => state.size);
  const { target, lastView } = useMemo(() => {
    const size = roomTargetSize(width, height, preview);
    const target = new THREE.WebGLRenderTarget(size.width, size.height, {
      colorSpace: THREE.SRGBColorSpace,
      samples: preview ? 0 : 4,
    });
    return { target, lastView: new THREE.Matrix4() };
  }, [width, height, preview]);
  const uniforms = useMemo(
    () => ({ room: { value: target.texture }, ...film?.uniforms }),
    [target, film],
  );
  const view = useMemo(() => new THREE.Matrix4(), []);
  useEffect(() => () => interior.dispose(), [interior]);
  useEffect(() => () => target.dispose(), [target]);

  useFrame(({ gl, camera }) => {
    camera.updateMatrixWorld();
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (view.equals(lastView)) return;
    interior.shell.updateSlatVisibility(camera.position.z);
    const previous = gl.getRenderTarget();
    gl.setRenderTarget(target);
    gl.render(interior.room, camera);
    gl.setRenderTarget(previous);
    lastView.copy(view);
  });
  return (
    <>
      <mesh frustumCulled={false} renderOrder={100}>
        <planeGeometry args={[2, 2]} />
        <shaderMaterial
          depthWrite={false}
          toneMapped={false}
          vertexShader={vertexShader}
          fragmentShader={film ? filmShader : fragmentShader}
          uniforms={uniforms}
        />
      </mesh>
      {animate && !preview && interior.tip ? (
        <Incense tip={interior.tip} />
      ) : null}
    </>
  );
}
