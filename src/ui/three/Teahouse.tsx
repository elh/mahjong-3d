import { useFrame, useLoader, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { sceneMode } from "../sceneMode";
import { Incense } from "./Incense";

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
  const furniture = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const copy = source.clone();
  copy.traverse((part) => {
    if (part instanceof THREE.Mesh) {
      part.material = part.name === "Furniture" ? furniture : plaster;
    }
  });
  room.add(copy);
  return {
    room,
    tip: copy.getObjectByName("IncenseTip")?.position,
    dispose() {
      plaster.dispose();
      furniture.dispose();
    },
  };
}

// Composite the softly focused room at the far plane so the game can
// stay sharp at full resolution without rendering the room at Retina size.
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
  uniform vec2 radius;
  void main() {
    vec2 other = radius * vec2(1., -1.);
    vec3 rgb = texture2D(room, sampleUv + radius).rgb
             + texture2D(room, sampleUv - radius).rgb
             + texture2D(room, sampleUv + other).rgb
             + texture2D(room, sampleUv - other).rgb;
    gl_FragColor = vec4(.25 * rgb, 1.);
    #include <colorspace_fragment>
  }
`;

export function Teahouse({
  preview,
  animate,
}: {
  preview: boolean;
  animate: boolean;
}) {
  const { scene } = useLoader(GLTFLoader, model);
  const texture = useLoader(THREE.TextureLoader, atlas);
  const interior = useMemo(() => bakedRoom(scene, texture), [scene, texture]);
  const { width, height } = useThree((state) => state.size);
  const { target, lastView } = useMemo(() => {
    const scale = Math.min(
      1,
      (preview ? 280 : 960) / Math.max(width, height, 1),
    );
    const target = new THREE.WebGLRenderTarget(
      Math.max(1, Math.round(width * scale)),
      Math.max(1, Math.round(height * scale)),
      { colorSpace: THREE.SRGBColorSpace, samples: preview ? 0 : 4 },
    );
    return { target, lastView: new THREE.Matrix4() };
  }, [width, height, preview]);
  const uniforms = useMemo(
    () => ({
      room: { value: target.texture },
      radius: {
        value: new THREE.Vector2(0.58 / target.width, 0.58 / target.height),
      },
    }),
    [target],
  );
  const view = useMemo(() => new THREE.Matrix4(), []);
  useEffect(() => () => interior.dispose(), [interior]);
  useEffect(() => () => target.dispose(), [target]);

  useFrame(({ gl, camera }) => {
    camera.updateMatrixWorld();
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (view.equals(lastView)) return;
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
          fragmentShader={fragmentShader}
          uniforms={uniforms}
        />
      </mesh>
      {animate && !preview && interior.tip ? (
        <Incense tip={interior.tip} />
      ) : null}
    </>
  );
}
