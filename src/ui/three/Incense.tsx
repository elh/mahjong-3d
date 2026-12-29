import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";

// A narrow ribbon rises in world space. Spread it along camera-right so
// it stays soft from every seat, even as the camera passes its edge.
const vertexShader = `
  uniform float seconds;
  varying vec2 plume;
  varying float curl;
  void main() {
    float h = uv.y * 3.05 - 0.1;
    float rise = max(0., h);
    float phase = 4.8 * rise - 1.7 * seconds;
    float drift = sin(phase + 0.6 * sin(1.6 * rise - seconds));
    curl = sin(phase * 1.6 - 0.72 * seconds + drift);
    vec3 center = vec3(
      rise * (-0.125 + 0.12 * drift + 0.038 * curl),
      h,
      rise * (0.09 + 0.10 * cos(phase * 0.81 + 0.73 * curl))
    );
    vec4 eye = modelViewMatrix * vec4(center, 1.);
    float width = 0.18 + rise * 0.37;
    plume = vec2((uv.x - 0.5) * width, h);
    eye.x += plume.x;
    gl_Position = projectionMatrix * eye;
  }
`;

const fragmentShader = `
  uniform float opacity;
  varying vec2 plume;
  varying float curl;
  void main() {
    float h = max(0., plume.y);
    float width = 0.023 + (0.055 + 0.025 * curl) * h;
    float x = plume.x / width;
    float edge = x - 1.45 * curl;
    float density = 0.18 * exp(-x*x) + 0.07 * exp(-0.22*x*x);
    density += smoothstep(0.12, 0.7, h) * 0.095 * exp(-2.0*edge*edge);
    density *= smoothstep(-0.01, 0.05, plume.y) * (1. - smoothstep(0.18, 2.88, h));
    density *= 1. - smoothstep(2.25, 3.0, abs(x));
    float r2 = dot(plume, plume);
    float ember = 0.75 * exp(-1900. * r2) + 0.2 * exp(-340. * r2);
    vec3 color = mix(vec3(0.83, 0.86, 0.79), vec3(1., 0.23, 0.048), smoothstep(0., 0.10, ember));
    gl_FragColor = vec4(color, opacity * (density + ember));
    #include <colorspace_fragment>
  }
`;

// Keep smoke separate from the cached room. When the camera is stationary
// only this small patch needs to move. Fade before the burner is in front.
export function Incense({ tip }: { tip: THREE.Vector3 }) {
  const mesh =
    useRef<THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>>(null);
  const initialUniforms = useMemo(
    () => ({ seconds: { value: 0 }, opacity: { value: 1 } }),
    [],
  );
  useFrame(({ camera }, delta) => {
    if (!mesh.current) return;
    // Fiber copies the initial uniform values onto the mounted material.
    const { uniforms } = mesh.current.material;
    uniforms.seconds.value += THREE.MathUtils.clamp(delta, 0, 0.1);
    const { x, z } = camera.position;
    const alignment =
      (x * tip.x + z * tip.z) / (Math.hypot(x, z) * Math.hypot(tip.x, tip.z));
    mesh.current.visible = alignment < 0.74;
    uniforms.opacity.value =
      1 - THREE.MathUtils.smoothstep(alignment, 0.46, 0.74);
  });
  return (
    <mesh ref={mesh} position={tip} frustumCulled={false}>
      <planeGeometry args={[1, 1, 1, 96]} />
      <shaderMaterial
        transparent
        side={THREE.DoubleSide}
        forceSinglePass
        depthWrite={false}
        toneMapped={false}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        uniforms={initialUniforms}
      />
    </mesh>
  );
}
