import * as THREE from "three";

// The room has its own offscreen target. Never supersample small windows or
// scale this target by the device pixel ratio.
export function roomTargetSize(
  width: number,
  height: number,
  preview: boolean,
) {
  const scale = Math.min(
    1,
    (preview ? 280 : 1200) / Math.max(width, height, 1),
  );
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// scripts/modelTeahouse.py bakes the window wall into the first 768×384
// elevation below the floor. Follow its two-pixel inset and reuse each
// slat's own wood grain on the bevels and sides. Keep one shell draw.
export function slattedShell(source: THREE.BufferGeometry) {
  const positions = Array.from(source.attributes.position.array);
  const uvs = Array.from(source.attributes.uv.array);
  const indices = Array.from(source.getIndex()!.array);
  const roomCount = indices.length;
  const colors: number[] = [];
  const ambient = source.attributes.color;
  for (let i = 0; i < ambient.count; i++) {
    colors.push(ambient.getX(i), ambient.getY(i), ambient.getZ(i));
  }

  const wallZ = -8.1;
  const slatDepth = 0.143;
  // Offset from the slat centre in atlas pixels, depth, grain sample, light.
  const profile = [
    [-4.45, 0, -3.2, 0.32],
    [-4.45, 0.124, -2.7, 0.76],
    [-3.6, slatDepth, -3.3, 1.55],
    [3.6, slatDepth, 3.3, 0.87],
    [4.45, 0.124, 2.7, 0.52],
    [4.45, 0, 3.2, 0.25],
  ] as const;
  // Return to the wall at the sill and lower crossbar, leaving both intact.
  const sections = [
    [3, 233],
    [246, 277],
    [294, 365],
  ] as const;
  for (let i = 0; i < 26; i++) {
    const center = 384 + ((-1.7 + i * 0.373) * 768) / 16.2;
    for (const [top, bottom] of sections) {
      for (const row of [bottom, bottom - 1, top + 1, top]) {
        const start = positions.length / 3;
        const flush = row === top || row === bottom;
        for (const [offset, depth, grain, light] of profile) {
          positions.push(
            ((center + offset - 384) * 16.2) / 764,
            3.55 - ((row - 2) * 8.1) / 380,
            wallZ + (flush ? 0 : depth),
          );
          uvs.push((center + grain) / 1536, (1536 + row) / 2304);
          colors.push(light, light * 0.976, light * 0.92);
        }
        if (row === bottom) continue;
        for (let j = 0; j < profile.length - 1; j++) {
          const a = start + j - profile.length;
          const b = start + j;
          indices.push(a, a + 1, b + 1, a, b + 1, b);
        }
      }
    }
  }
  const shell = new THREE.BufferGeometry();
  shell.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  shell.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  shell.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  shell.setIndex(indices);
  const fullCount = indices.length;
  return {
    geometry: shell,
    updateSlatVisibility(cameraZ: number) {
      // The one-sided wall disappears from outside, but the slat sides
      // can still face the camera. Skip the appended triangles as soon
      // as the eye reaches the front of the wood, including inside it.
      shell.setDrawRange(
        0,
        cameraZ > wallZ + slatDepth ? fullCount : roomCount,
      );
    },
  };
}

// The baked furniture is one mesh in room coordinates. Classify its finishes
// once at load time, without splitting the mesh or changing the loader cache.
export function glazedFurniture(source: THREE.BufferGeometry) {
  const geometry = source.clone();
  geometry.computeVertexNormals();
  const { position, color } = geometry.attributes;
  const finish = new THREE.BufferAttribute(
    new Float32Array(position.count * 2),
    2,
  );
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const tray = Math.hypot(x - 6.16, z + 2.64);
    let gain = 0.84;
    finish.setXY(i, 0.004, 14);
    if (tray < 1.54 && y > -1.19) {
      if (y > -1.074 && tray < 1.15) {
        // Glazed cups and pot above the lacquer tray. Keep the contact
        // shadow at the foot of the pot and cool the celadon slightly.
        finish.setXY(i, 0.68, 52);
        gain =
          y < -0.918 && Math.hypot(x - 6.2, z + 2.875) < 0.46 ? 0.63 : 0.99;
        if (z < -2.4 || y > -0.774) {
          color.setXYZ(
            i,
            color.getX(i) * 0.89,
            color.getY(i) * 1.03,
            color.getZ(i) * 1.07,
          );
        }
      } else {
        finish.setXY(i, 0.047, 24);
        gain = 0.79;
      }
    } else if (Math.abs(x) > 3 && Math.abs(z) > 3 && x * z > 0 && y > -3.04) {
      // The two ferns occupy diagonally opposite corners.
      finish.setXY(i, 0.049, 13);
      gain = 1.17;
    } else if (y > -2 && y < -1.5) {
      finish.setXY(i, 0.021, 15);
      gain = 0.88;
    }
    color.setXYZ(
      i,
      color.getX(i) * gain,
      color.getY(i) * gain,
      color.getZ(i) * gain,
    );
  }
  geometry.setAttribute("finish", finish);
  return geometry;
}

// Add a broad window highlight per vertex over the baked illumination.
// The static room needs neither an environment lookup nor another light pass.
export function furnitureMaterial() {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: `
      attribute vec2 finish;
      varying vec3 radiance;
      void main() {
        vec3 eye = normalize(cameraPosition - position);
        vec3 light = normalize(vec3(-4.8, 3.15, -7.55) - position);
        float key = max(0., dot(normal, light));
        float sheen = pow(max(0., dot(normal, normalize(eye + light))), finish.y);
        float edge = pow(1. - clamp(abs(dot(eye, normal)), 0., 1.), 3.) * key;
        radiance = color.rgb * (.71 + .60 * key)
          + vec3(1., .86, .59) * finish.x * (.85 * sheen + .67 * edge);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      varying vec3 radiance;
      void main() {
        gl_FragColor = vec4(radiance, 1.);
        #include <colorspace_fragment>
      }
    `,
  });
}
