import { atlasColumns, atlasRows } from "./tileInstances";
import * as THREE from "three";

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
  ambientIntensity: 0.36,
  fillIntensity: 0.67,
  keyIntensity: 5.55,
  keyX: -4.4,
  keyY: 5.25,
  keyZ: -5.6,
  cameraFillIntensity: 0.48,
  handFaceFillIntensity: 0.86,
  environment: true,
};

// Local coordinates anchor the material to the object. World coordinates
// project the same window onto the cloth, mouldings and moving pieces.
const coordinates = `
  varying vec3 vLocal;
  varying vec3 vRoom;
`;

const projectedSun = `
  vec2 pane = (vRoom.xz - vRoom.y * sunSlope) * .1 + .5;
  float windowLight = texture2D(daylight, pane).r;
  float windowRadiance = .154 + windowLight * 1.14;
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

type Finish = "ivory" | "baize" | "maple" | "terrazzo";

export function morningMaterial(
  finish: Finish,
  settings: DaylightSettings,
  sun: THREE.Texture,
  surface: THREE.Texture,
  {
    seal = null,
    polished = true,
  }: {
    seal?: THREE.Texture | null;
    polished?: boolean;
  } = {},
) {
  const material = new THREE.MeshStandardMaterial({
    roughness: {
      ivory: polished ? 0.175 : 0.59,
      maple: 0.35,
      baize: 0.96,
      terrazzo: 0.96,
    }[finish],
    envMapIntensity: finish === "ivory" ? settings.handFaceFillIntensity : 0.2,
  });
  const tile = finish === "ivory";
  material.customProgramCacheKey = () => `taipei-${finish}-${polished}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.daylight = { value: sun };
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
        ${tile ? "attribute vec2 faceCell; varying vec2 vCell;" : ""}`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vLocal = position;
        vRoom = cameraPosition + (mvPosition.xyz * mat3(viewMatrix));
        ${tile ? "vCell = faceCell;" : ""}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        ${coordinates}
        uniform sampler2D daylight;
        uniform sampler2D surfaceMap;
        uniform sampler2D sealMap;
        uniform vec2 sunSlope;
        ${tile ? "varying vec2 vCell;" : ""}`,
      )
      .replace("#include <map_fragment>", projectedSun + surfaces[finish])
      .replace("#include <lights_fragment_begin>", daylightLights)
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>\n${roughness[finish]}`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        tile && polished ? engraving : "",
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
  };
  return material;
}

const surfaces = {
  ivory: `
    // Moulded amber cap below the narrow recessed glue line.
    float back = 1.0 - smoothstep(-.0316,-.0305,vLocal.y);
    float edge = max(abs(vLocal.x)/.1095,abs(vLocal.z)/.1495);
    float rim = smoothstep(.71,1.,edge);
    float border = smoothstep(.055,.075,abs(vLocal.y));
    float joint = 1. - smoothstep(.0006,.0026,abs(vLocal.y+.031));
    vec3 resin = mix(vec3(.99,.857,.626), vec3(.78,.501,.263), rim * .36);
    vec3 honey = mix(vec3(.59,.141,.005), vec3(.98,.358,.021), rim*.48+border*.18);
    vec3 shell = mix(resin,honey,back) * (1. - .26*joint);

    // Glyphs are recessed in the solid surface, with one padded atlas cell
    // per face. The last cell is blank for a concealed draw.
    vec2 faceUv = vec2(vLocal.x/.219,vLocal.z/.299) + .5;
    vec4 paint = texture2D(surfaceMap,(vCell + faceUv) / vec2(${atlasColumns}.,${atlasRows}.));
    float ink = smoothstep(.064,.073,vLocal.y)*min(1.,paint.a*1.27);
    vec3 pigment = paint.rgb * vec3(1.18,1.03,1.02) + vec3(.004,.005,.004);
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
    vec3 wool = vec3(.106,.208,.193);
    // The original Huang mark is a muted impression in the nap.
    vec2 stamp = (p-vec2(0.,.58))*vec2(1.,-1.)/.33;
    float glyph = texture2D(sealMap,clamp(stamp+.5,0.,1.)).a*4.55;
    float box = max(abs(stamp.x),abs(stamp.y));
    float line = 1.-smoothstep(.007,.026,abs(box-.398));
    float mark = max(line,glyph)*(.59+grain);
    diffuseColor.rgb = mix(wool,vec3(.45,.058,.017),mark)*mottling*edgeShade;
    if (vLocal.y < -.012) diffuseColor.rgb = vec3(.23,.078,.032)*mottling;
  `,
  maple: `
    vec2 p = abs(vLocal.xz);
    float width = max(p.x,p.y)-3.24;
    vec2 uvWood = vec2(min(p.x,p.y)*.36, width*.95-vLocal.y*.7);
    float rings = texture2D(surfaceMap,uvWood).r;
    float tone = smoothstep(.17,.89,rings);
    vec3 maple = mix(vec3(.29,.084,.021),vec3(.77,.335,.099),tone);
    float accent = 1.-smoothstep(.004,.007,abs(width-.049));
    float mitre = 1.-smoothstep(.002,.006,abs(p.x-p.y));
    diffuseColor.rgb = mix(maple,vec3(.42,.029,.008),accent) * (1.-.41*mitre);
    diffuseColor.rgb *= .62+.38*smoothstep(-.2,.095,vLocal.y);
  `,
  terrazzo: `
    vec2 p = vRoom.xz;
    vec3 stone = texture2D(surfaceMap,p*.113).rgb;
    stone = mix(stone,vec3(.38,.29,.20),.26);
    float under = smoothstep(3.,6.,max(abs(p.x),abs(p.y)));
    diffuseColor.rgb = stone * (.17+.44*under);
    windowRadiance = .075 + .42*windowLight;
  `,
};

const roughness = {
  ivory: "roughnessFactor += .43*ink + .052*back;",
  baize: "",
  maple: "roughnessFactor += .18*(.5-rings);",
  terrazzo: "",
};

// A screen-space height derivative keeps the engraved lip aligned to each
// turning tile. No separate alpha plane or fixed-step parallax march.
const engraving = `
  vec3 dx = dFdx(-vViewPosition);
  vec3 dy = dFdy(-vViewPosition);
  vec3 across = cross(dy,normal);
  vec3 along = cross(normal,dx);
  float det = dot(dx,across);
  vec3 grad = dFdx(ink)*across+dFdy(ink)*along;
  normal = normalize(normal + .00094 * grad * sign(det)/max(abs(det),1e-8));
`;

const finishing = {
  ivory: `
    // Short-path scattering at the bevel and warm bounce just above the cloth.
    // The matte paint in the recess reflects far less than the polished
    // shoulder. Keep window glints on the moving rim, away from the glyphs.
    float dry = smoothstep(.0,.62,ink);
    float gloss = mix(.09,1.52,rim*border) * (1.-.94*dry);
    outgoingLight -= totalSpecular*(1.-gloss);
    float foot = smoothstep(.0,.10,vRoom.y);
    vec3 n = inverseTransformDirection(normal,viewMatrix);
    float lip = 1.-smoothstep(.006,.037,.075-abs(vLocal.y));
    float seamOcclusion = 1.-.37*rim*lip*(1.-abs(n.y));
    float cheek = smoothstep(.78,1.,abs(vLocal.x)/.1095);
    float soften = 1.-.18*cheek*(1.-abs(n.y));
    // The dark inner wall of the cap is visible behind its clear edge.
    float cap = smoothstep(.07,.075,-vLocal.y);
    float meniscus = smoothstep(.63,.92,edge)*(1.-smoothstep(.89,1.,edge));
    outgoingLight *= mix(1.,1.-.19*meniscus,cap);
    outgoingLight *= seamOcclusion*soften;
    // The lower shoulder of a second-story tile sits in the shade of its neighbour.
    float onStack = smoothstep(.14,.19,vRoom.y)*(1.-smoothstep(.21,.24,vRoom.y));
    outgoingLight *= 1.-.33*onStack*smoothstep(.03,.069,vLocal.y)*rim;
    float side = rim*(1.-border);
    outgoingLight += side*(1.-back)*vec3(.075,.04,.012)*(1.-foot);
    outgoingLight *= 1.-.34*rim*(1.-smoothstep(-.075,-.042,vLocal.y))*(1.-cap);
    outgoingLight += vec3(.14,.05,.002)*rim*cap*(.61+windowLight);
    outgoingLight += vec3(.075,.036,.013)*(1.-back)*(1.-ink)*max(0.,n.y);
    outgoingLight *= 1.-ink*.09;
    float gleam = smoothstep(.48,.95,rim)*border;
    // A broad window reflection travelling along the rounded bevel.
    vec3 r = reflect(normalize(vRoom-cameraPosition), n);
    float sky = smoothstep(.90,.997, dot(r,normalize(vec3(-.83,.54,-.22))));
    float sill = smoothstep(.875,.99,dot(r,normalize(vec3(.43,.48,-.78))));
    outgoingLight += gleam*(1.-ink)*(vec3(.077,.048,.022)*(.18+windowLight) +
        vec3(1.05,1.01,.94)*(sky+.63*sill)*(.68+windowLight));
    outgoingLight += (1.-ink)*back*vec3(.051,.015,.001)*(.4+windowLight);
    float wrap = (.014+.07*windowLight) * (.18 + .82*rim);
    outgoingLight += wrap * mix(vec3(.97,.51,.15),vec3(1.,.29,.009),back) * (1.-ink);
    outgoingLight *= mix(vec3(.51,.37,.29),vec3(1.),foot);
  `,
  baize: `
    // Long warm light catches the tips of the wool fibres.
    outgoingLight += (.004 + .026*windowLight)*vec3(.72,.87,.86)*mottling*edgeShade;
    outgoingLight += reflectedLight.directDiffuse * windowLight * vec3(1.42,.49,-.02) * (1.+grain+lint);
    outgoingLight *= 1.-.16*smoothstep(2.48,3.32,max(abs(p.x),abs(p.y)));
  `,
  maple: "",
  terrazzo: "",
};
