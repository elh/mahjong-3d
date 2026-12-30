import * as THREE from "three";
import { createSeededRng } from "../../sim/rng";

const size = 256;

// One 64 KiB tile shared by every surface. Averaging two samples makes
// small variations more common than large ones, with no bias towards light.
export function createFilmGrain() {
  const random = createSeededRng("morning-film");
  const data = new Uint8Array(size * size);
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.round((random.next() + random.next()) * 127.5);
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  const offset = new THREE.Vector2();
  let frame = 0;
  return {
    uniforms: {
      filmNoise: { value: texture },
      filmOffset: { value: offset },
    },
    update(seconds: number) {
      // Cap the grain cadence on high-refresh displays. Only move the
      // sample origin, never regenerate or upload pixels during playback.
      const next = Math.floor(seconds * 30);
      if (frame === next) return;
      frame = next;
      offset.set(
        Math.floor(random.next() * size),
        Math.floor(random.next() * size),
      );
    },
    dispose: () => texture.dispose(),
  };
}

export type FilmGrain = ReturnType<typeof createFilmGrain>;

// Apply in display space after tone mapping. A shared screen coordinate
// keeps the grain continuous across the cached room, table and moving tiles.
export function withFilmGrain(source: string) {
  const uniforms = "uniform sampler2D filmNoise; uniform vec2 filmOffset;\n";
  return (
    uniforms +
    source.replace(
      "#include <colorspace_fragment>",
      `#include <colorspace_fragment>
    float filmLuma = dot(gl_FragColor.rgb, vec3(.2126, .7152, .0722));
    float filmStrength = smoothstep(0., .12, filmLuma) * (1. - smoothstep(.2, .92, filmLuma));
    float filmSample = texture2D(filmNoise, (gl_FragCoord.xy + filmOffset) / ${size}.0).r;
    gl_FragColor.rgb += (filmSample - .5) * (10. / 255.) * filmStrength;`,
    )
  );
}
