import { atlasColumns, atlasRows } from "./tileInstances";
import * as THREE from "three";
import { type FilmGrain, withFilmGrain } from "./filmGrain";

export type DaylightSettings = {
  ambientIntensity: number;
  fillIntensity: number;
  keyIntensity: number;
  keyX: number;
  keyY: number;
  keyZ: number;
  cameraFillIntensity: number;
  handFaceFillIntensity: number;
  environment: boolean;
};

export const morningLight: DaylightSettings = {
  ambientIntensity: 0.155,
  fillIntensity: 0.5,
  keyIntensity: 6.2,
  keyX: -4.4,
  keyY: 5.25,
  keyZ: -5.6,
  cameraFillIntensity: 0.35,
  handFaceFillIntensity: 0.67,
  environment: true,
};

// Local coordinates anchor the material to the object. World coordinates
// project the same window onto the cloth, mouldings and moving pieces.
const coordinates = `
  varying vec3 vLocal;
  varying vec3 vRoom;
`;

const tileVaryings = `
  varying vec3 vCell;
  varying vec3 vRight;
  varying vec3 vDown;
  varying vec4 vNeighbours;
`;

const tileFrame = `
  vCell = faceCell;
  vNeighbours = neighbours;
  vRight = mat3(modelViewMatrix) * instanceMatrix[0].xyz;
  vDown = mat3(modelViewMatrix) * instanceMatrix[2].xyz;
`;

// Sample once per frame for the entire room. The gust bends the nearer
// branches first, while the distant ones drift more slowly. Thin cloud
// occasionally softens the direct light without changing the ambient fill.
export function sampleBreeze(t: number, out: THREE.Vector4) {
  const gust = 0.62 + 0.23 * Math.sin(t * 0.49) + 0.15 * Math.sin(t * 0.83);
  const sway = Math.sin(t * 1.17) + 0.32 * Math.sin(t * 2.93);
  const flutter = Math.sin(t * 2.12) + 0.33 * Math.sin(t * 4.52);
  const cloud = Math.max(
    0,
    Math.sin(t * 0.17) * 0.7 + Math.sin(t * 0.31) * 0.3,
  );
  out.set(
    0.014 * gust * sway,
    0.008 * gust * flutter,
    0.016 * Math.sin(t * 0.79) + 0.006 * gust * Math.sin(t * 1.93),
    1 - 0.17 * cloud * cloud,
  );
}

const projectedSun = `
  vec2 pane = (vRoom.xz - vRoom.y * sunSlope) * .1 + .5;
  // Project through the fixed window and two independently moving trees.
  vec2 bend = (pane.yx - .5) * breeze.z * vec2(1.5,-1.);
  vec2 nearUv = pane + breeze.xy + bend;
  vec2 farUv = pane + vec2(breeze.z, breeze.x) * vec2(.51,.31) - .42*bend;
  float glass = texture2D(daylight, pane).r;
  float leaves = texture2D(daylight, nearUv).g;
  float canopy = texture2D(daylight, farUv).b;
  float transmission = max(.04, 1.-1.1*leaves) * (1.-canopy);
  float windowLight = glass * transmission * breeze.w;
  float windowRadiance = .066 + windowLight * 1.19;
`;

// Keep Three's standard BRDF, image-based lighting, PCF and tone mapping.
// Only the shadow-casting light (first directional light) passes through glass.
const daylightLights = THREE.ShaderChunk.lights_fragment_begin.replace(
  "getDirectionalLightInfo( directionalLight, directLight );",
  `getDirectionalLightInfo( directionalLight, directLight );
   #if UNROLLED_LOOP_INDEX == 0
     directLight.color *= windowRadiance;
   #endif`,
);

type Finish = "ivory" | "baize" | "maple";

export function morningMaterial(
  finish: Finish,
  settings: DaylightSettings,
  sun: THREE.Texture,
  breeze: THREE.Vector4,
  surface: THREE.Texture,
  {
    seal = null,
    polished = true,
    film,
  }: {
    seal?: THREE.Texture | null;
    polished?: boolean;
    film?: FilmGrain;
  } = {},
) {
  const material = new THREE.MeshStandardMaterial({
    roughness: {
      ivory: polished ? 0.26 : 0.59,
      maple: 0.35,
      baize: 0.96,
    }[finish],
    envMapIntensity: finish === "ivory" ? settings.handFaceFillIntensity : 0.2,
  });
  const tile = finish === "ivory";
  material.customProgramCacheKey = () =>
    `taipei-${finish}-${polished}-${!!film}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.daylight = { value: sun };
    shader.uniforms.breeze = { value: breeze };
    shader.uniforms.sunSlope = {
      value: new THREE.Vector2(
        settings.keyX / settings.keyY,
        settings.keyZ / settings.keyY,
      ),
    };
    shader.uniforms.surfaceMap = { value: surface };
    shader.uniforms.sealMap = { value: seal };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        ${coordinates}
        ${tile ? `attribute vec3 faceCell; attribute vec4 neighbours;${tileVaryings}` : ""}`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vLocal = position;
        vRoom = cameraPosition + (mvPosition.xyz * mat3(viewMatrix));
        ${tile ? tileFrame : ""}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        ${coordinates}
        uniform sampler2D daylight;
        uniform vec4 breeze;
        uniform sampler2D surfaceMap;
        uniform sampler2D sealMap;
        uniform vec2 sunSlope;
        ${tile ? tileVaryings : ""}`,
      )
      .replace(
        "#include <map_fragment>",
        projectedSun + surfaces[finish] + (tile && polished ? engraving : ""),
      )
      .replace("#include <lights_fragment_begin>", daylightLights)
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>\n${roughness[finish]}`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        tile && polished ? "normal = normalize(normal + bevel);" : "",
      )
      .replace(
        "#include <lights_fragment_maps>",
        THREE.ShaderChunk.lights_fragment_maps.replace(
          "iblIrradiance += getIBLIrradiance",
          "iblIrradiance += .055 * getIBLIrradiance",
        ),
      )
      .replace(
        "#include <opaque_fragment>",
        `${finishing[finish]}
        #include <opaque_fragment>`,
      );
    if (film) {
      Object.assign(shader.uniforms, film.uniforms);
      shader.fragmentShader = withFilmGrain(shader.fragmentShader);
    }
  };
  return material;
}

const surfaces = {
  ivory: `
    // Same 18% green layer as the original tile. The seam in the mould
    // runs through the centre of this colour transition.
    float back = 1. - smoothstep(-.0485,-.0475,vLocal.y);
    float edge = max(abs(vLocal.x)/.1095,abs(vLocal.z)/.1495);
    float rim = smoothstep(.78,1.,edge);
    float border = smoothstep(.055,.075,abs(vLocal.y));
    vec3 ivory = vec3(.94,.903,.824);
    vec3 jade = mix(vec3(.003,.198,.072),vec3(.011,.258,.112),rim*.6);
    vec3 shell = mix(ivory,jade,back);
    vec2 faceUv = vec2(vLocal.x/.219,vLocal.z/.299) + .5;
    const vec2 grid = vec2(${atlasColumns}.,${atlasRows}.);
    vec2 uvFace = (vCell.xy + faceUv) / grid;
    vec4 paint = texture2D(surfaceMap,uvFace);
    float ink = smoothstep(.069,.074,vLocal.y) * min(1.,paint.a*1.15);
    vec3 pigment = min(vec3(1.), paint.rgb / max(.03, paint.a));
    diffuseColor.rgb = mix(shell,pigment,ink);
  `,
  baize: `
    vec2 p = vLocal.xz;
    float lint = texture2D(surfaceMap,p*.48).r - .5;
    float grain = texture2D(surfaceMap,p*1.23 + .3).r - .5;
    float nap = texture2D(surfaceMap,p*.16).r - .5;
    float mottling = max(.25,1.+lint*1.17+grain*1.09+nap*.48);
    float toRail = 3.24-max(abs(p.x),abs(p.y));
    float edgeShade = 1.-.52*exp(-max(toRail,0.)*16.);
    vec3 wool = vec3(.085,.2,.163);
    // White pigment follows the wool nap and receives the tile shadows.
    vec2 stamp = p * vec2(1.,-1.) / 1.64;
    float mark = texture2D(sealMap,clamp(stamp+.5,0.,1.)).a;
    vec3 thread = mix(wool,vec3(.95,.95,.92),mark);
    diffuseColor.rgb = thread * mottling * edgeShade;
    if (vLocal.y < -.012) diffuseColor.rgb = vec3(.068,.022,.011)*mottling;
  `,
  maple: `
    vec2 p = abs(vLocal.xz);
    float width = max(p.x,p.y)-3.24;
    vec2 uvWood = vec2(min(p.x,p.y)*.36, width*.95-vLocal.y*.7);
    float rings = texture2D(surfaceMap,uvWood).r;
    float tone = smoothstep(.17,.89,rings);
    // Dark walnut stain on the maple rail, with warm grain in direct light.
    vec3 maple = mix(vec3(.057,.016,.008),vec3(.262,.096,.042),tone);
    float accent = 1.-smoothstep(.004,.007,abs(width-.049));
    float mitre = 1.-smoothstep(.002,.006,abs(p.x-p.y));
    diffuseColor.rgb = mix(maple,vec3(.20,.016,.007),accent) * (1.-.41*mitre);
    diffuseColor.rgb *= .62+.38*smoothstep(-.2,.095,vLocal.y);
  `,
};

const roughness = {
  ivory: "roughnessFactor += .43*ink + .115*back;",
  baize: "",
  maple: "roughnessFactor += .18*(.5-rings);",
};

// Trace the original artwork into the face, using atlas alpha for depth.
// Evaluate gradients before branching so mip levels stay stable under motion.
// Only visible ink needs a ray. The table, backs and ivory bypass the trace.
const engraving = `
  vec3 bevel = vec3(0.);
  vec2 du = dFdx(uvFace), dv = dFdy(uvFace);
  if (ink > .02 && vCell.z > 0.) {
    vec3 eye = normalize(vViewPosition);
    vec2 slope = vec2(dot(eye,vRight),dot(eye,vDown)) /
      max(.32, dot(eye,cross(vDown,vRight)));
    vec2 ray = -clamp(slope,vec2(-2.4),vec2(2.4))*vCell.z*vec2(.82,.86);
    vec2 stepUv = ray / (grid * 6.);
    vec2 hit = uvFace;
    vec4 floorPaint = paint;
    float layer = 0.;
    for (int i=0; i<6; ++i) {
      if (layer >= floorPaint.a) break;
      hit += stepUv;
      layer += 1./6.;
      floorPaint = textureGrad(surfaceMap,hit,du,dv);
    }

    // A wider engraved wall becomes visible as a tile tips away.
    float wall = (1.-smoothstep(.05,.58,floorPaint.a)) *
        smoothstep(.0,.75,1.-layer);
    vec3 enamel = floorPaint.rgb / max(.03,floorPaint.a);
    vec3 well = mix(pigment,enamel,.55*smoothstep(.2,.8,floorPaint.a));
    well = mix(well,pigment*.32 + .006,wall);

    vec3 radius = vec3(vec2(2.) / vec2(textureSize(surfaceMap,0)),0.);
    float left  = textureGrad(surfaceMap,uvFace-radius.xz,du,dv).a;
    float right = textureGrad(surfaceMap,uvFace+radius.xz,du,dv).a;
    float up    = textureGrad(surfaceMap,uvFace-radius.zy,du,dv).a;
    float down  = textureGrad(surfaceMap,uvFace+radius.zy,du,dv).a;
    vec2 grad = vec2(right-left,down-up);
    float inner = max(0.,paint.a-min(min(left,right),min(up,down)));
    bevel = (vRight*grad.x + vDown*grad.y) * (vCell.z * 26.) * ink;
    well *= 1.-.24*inner-.12*length(grad);
    diffuseColor.rgb = mix(shell,well,ink);
  }
`;

const finishing = {
  ivory: `
    // The enamel stays matte. The lacquer picks up the bright edge of the
    // window as the player or the camera moves past the tile.
    float gloss = mix(.17,mix(1.14,.48,back),rim*border) * (1.-.90*ink);
    outgoingLight -= totalSpecular*(1.-gloss);
    vec3 n = inverseTransformDirection(normal,viewMatrix);
    vec3 r = reflect(normalize(vRoom-cameraPosition), n);
    float sky = smoothstep(.90,.997, dot(r,normalize(vec3(-.83,.54,-.22))));
    float sill = smoothstep(.875,.99,dot(r,normalize(vec3(.43,.48,-.78))));
    float gleam = smoothstep(.48,.95,rim)*border*(1.-.58*back);
    outgoingLight += gleam*(1.-ink)*vec3(.91,.92,.91)*(sky+.63*sill)*(.62+windowLight);

    // Soft bounce from the felt at the base of each moulding. Attenuate
    // the shoulders facing the adjacent tiles, leaving the face clear.
    float shoulder = smoothstep(.041,.075,abs(vLocal.y));
    float side = 1.-abs(n.y);
    float corner = smoothstep(.77,1.,min(abs(vLocal.x)/.1095,abs(vLocal.z)/.1495));
    float above = smoothstep(0.,.085,vRoom.y);
    outgoingLight += (1.-ink)*mix(vec3(.054,.066,.08),vec3(.001,.017,.007),back);
    outgoingLight *= 1.-rim*side*(.33*shoulder+.24*corner);
    outgoingLight *= 1.-.26*side*(1.-above);
    outgoingLight += gleam * mix(vec3(.054,.051,.047),vec3(.004,.051,.029),back);

    // The rounded edges lose soft fill only where a neighbour blocks it.
    // Preserve the direct sun along the exposed lip of the green backing.
    vec4 gaps = vec4(.1095+vLocal.x,.1095-vLocal.x,.075+vLocal.y,.075-vLocal.y);
    vec4 shade = 1.-smoothstep(vec4(0.),vec4(.032,.032,.044,.044),gaps);
    float occlusion = min(1.,dot(shade,vNeighbours));
    outgoingLight *= 1.-occlusion*(.3-.09*windowLight);
  `,
  baize: `
    // Long warm light catches the tips of the wool fibres.
    outgoingLight += (.004 + .026*windowLight)*vec3(.72,.87,.86)*mottling*edgeShade;
    outgoingLight += reflectedLight.directDiffuse * windowLight * vec3(1.42,.49,-.02) * (1.+grain+lint) * (1.-mark);
    outgoingLight *= 1.-.16*smoothstep(2.48,3.32,max(abs(p.x),abs(p.y)));
  `,
  maple: "",
};
