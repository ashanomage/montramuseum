// Materials for the baked architecture. Light comes from the Cycles lightmaps; surface comes from here:
// procedural book-matched marble (never repeats), world-space stone and plaster, brass and bronze lit by a captured
// environment. Lightmapped surfaces take reflections from the environment but not its diffuse light (that's baked).
import * as THREE from "three";

export const GLSL_NOISE = /* glsl */ `
float mHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float mNoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(mHash(i), mHash(i+vec2(1,0)), u.x), mix(mHash(i+vec2(0,1)), mHash(i+vec2(1,1)), u.x), u.y); }
float mFbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ v += a*mNoise(p); p = p*2.03 + vec2(1.7, 9.2); a *= 0.5; } return v; }
// returns x = vein strength, y = cloud
vec2 mMarble(vec2 p, float seed){
  float n = mFbm(p*0.55 + seed);
  float w = mFbm(p*1.9 + n*2.2 + seed*3.1);
  float v1 = 1.0 - abs(sin((p.x*0.55 + p.y*0.32)*2.2 + n*3.2 + w*1.1 + seed));
  float v2 = 1.0 - abs(sin((p.x*-0.38 + p.y*0.75)*3.6 + w*3.4 + n*1.5 + seed*2.0));
  float vein = pow(v1, 44.0) + 0.5*pow(v2, 90.0) + 0.12*pow(v1, 7.0)*w;
  return vec2(clamp(vein, 0.0, 1.0), mFbm(p*0.35 + 4.0 + seed));
}
`;

export type Kind = "floor" | "marbleBlack" | "marbleWhite" | "stone" | "plaster" | "ceiling" | "wood" | "leather" | "frame";

type Opts = { kind: Kind; lightMap?: THREE.Texture; lmScale?: number; tex?: Record<string, THREE.Texture>; reflect?: Reflect | null };

export type Reflect = { texture: THREE.Texture; matrix: THREE.Matrix4; strength: number };

const tri = /* glsl */ `
vec3 triW(sampler2D t, vec3 p, vec3 n, float s){
  vec3 b = pow(abs(n), vec3(6.0)); b /= (b.x + b.y + b.z);
  return texture2D(t, p.zy*s).rgb*b.x + texture2D(t, p.xz*s).rgb*b.y + texture2D(t, p.xy*s).rgb*b.z;
}`;

export function archMaterial(o: Opts): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0 });
  if (o.lightMap) {
    m.lightMap = o.lightMap;
    m.lightMapIntensity = (o.lmScale ?? 1) * Math.PI;
  }
  const u: Record<string, THREE.IUniform> = {
    uTex: { value: o.tex?.stone ?? null },
    uTex2: { value: o.tex?.rough ?? null },
    uRefl: { value: o.reflect?.texture ?? null },
    uReflMat: { value: o.reflect?.matrix ?? new THREE.Matrix4() },
    uReflStrength: { value: o.reflect ? o.reflect.strength : 0 },
  };
  const k = o.kind;
  const albedo: Record<Kind, string> = {
    floor: /* glsl */ `
      vec2 fp = vWPos.xz;
      vec2 tile = floor(fp / 1.2);
      vec2 tf = fract(fp / 1.2);
      float seed = mHash(tile) * 17.0;
      vec2 mm = mMarble(fp * 0.9 + vec2(seed * 3.0, seed * 1.7), seed);
      vec3 base = mix(vec3(0.012, 0.011, 0.010), vec3(0.03, 0.026, 0.021), mm.y);
      vec3 col = mix(base, vec3(0.30, 0.235, 0.14), mm.x * 0.75);
      float grout = 1.0 - smoothstep(0.0, 0.0035, min(min(tf.x, 1.0 - tf.x), min(tf.y, 1.0 - tf.y)));
      col = mix(col, vec3(0.006), grout * 0.9);
      diffuseColor.rgb *= col;
      vRough = mix(0.07, 0.22, mm.x) + grout * 0.5;
      vVein = mm.x;`,
    marbleBlack: /* glsl */ `
      vec3 mp = vWPos * 2.2;
      vec2 mm = mMarble(mp.xz + mp.y * 0.7 + mp.zx * 0.3, 2.0);
      vec3 col = mix(vec3(0.016, 0.014, 0.012), vec3(0.035, 0.03, 0.026), mm.y);
      col = mix(col, vec3(0.36, 0.30, 0.22), mm.x * 0.6);
      diffuseColor.rgb *= col; vRough = 0.16;`,
    marbleWhite: /* glsl */ `
      vec3 mp = vWPos * 1.4;
      vec2 mm = mMarble(mp.xz + mp.y * 0.8 + mp.zx * 0.2, 5.0);
      vec3 col = mix(vec3(0.80, 0.77, 0.71), vec3(0.88, 0.86, 0.81), mm.y);
      col = mix(col, vec3(0.40, 0.38, 0.36), mm.x * 0.55);
      diffuseColor.rgb *= col; vRough = 0.28;`,
    stone: /* glsl */ `
      vec3 st = triW(uTex, vWPos, vWNrm, 0.32);
      diffuseColor.rgb *= st * vec3(1.05, 0.98, 0.88) * 1.05; vRough = 0.75;`,
    plaster: /* glsl */ `
      vec3 st = triW(uTex, vWPos, vWNrm, 0.35);
      float l = dot(st, vec3(0.333));
      diffuseColor.rgb *= vec3(0.075, 0.062, 0.052) * (0.75 + 0.5 * l); vRough = 0.85;`,
    ceiling: /* glsl */ `
      vec3 st = triW(uTex, vWPos, vWNrm, 0.28);
      float l = dot(st, vec3(0.333));
      diffuseColor.rgb *= vec3(0.66, 0.61, 0.54) * (0.8 + 0.35 * l); vRough = 0.9;`,
    wood: /* glsl */ `
      vec3 st = triW(uTex, vWPos, vWNrm, 0.9);
      diffuseColor.rgb *= st * 0.9; vRough = 0.42;`,
    leather: /* glsl */ `
      vec3 st = triW(uTex, vWPos, vWNrm, 1.6);
      diffuseColor.rgb *= st * vec3(0.20, 0.13, 0.09); vRough = 0.55;`,
    frame: /* glsl */ `diffuseColor.rgb *= vec3(0.018, 0.016, 0.015); vRough = 0.4;`,
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal);");
    const lfm = THREE.ShaderChunk.lights_fragment_maps.replace("iblIrradiance += getIBLIrradiance( geometryNormal );", "");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm; uniform sampler2D uTex; uniform sampler2D uTex2; uniform sampler2D uRefl; uniform mat4 uReflMat; uniform float uReflStrength; float vRough = 0.5; float vVein = 0.0;\n" + GLSL_NOISE + tri)
      .replace("#include <map_fragment>", "#include <map_fragment>\n" + albedo[k])
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = vRough;")
      .replace("#include <lights_fragment_maps>", lfm)
      .replace(
        "#include <opaque_fragment>",
        k === "floor"
          ? /* glsl */ `
        if (uReflStrength > 0.0) {
          vec4 rp = uReflMat * vec4(vWPos, 1.0);
          vec2 ruv = rp.xy / rp.w;
          float n1 = mNoise(vWPos.xz * 7.0) - 0.5;
          ruv += vec2(n1) * 0.004;
          float lod = mix(0.6, 3.2, clamp(vRough * 4.0, 0.0, 1.0));
          vec3 rc = textureLod(uRefl, ruv, lod).rgb;
          vec3 V = normalize(cameraPosition - vWPos);
          float fres = 0.045 + 0.955 * pow(1.0 - max(V.y, 0.0), 5.0);
          outgoingLight += rc * fres * uReflStrength * (1.0 - vVein * 0.6);
        }
        #include <opaque_fragment>`
          : "#include <opaque_fragment>",
      );
  };
  m.customProgramCacheKey = () => "arch-" + k + (o.reflect ? "-r" : "");
  return m;
}

export function brass(rough = 0.3, tone = 1): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: new THREE.Color(0.86 * tone, 0.64 * tone, 0.32 * tone), metalness: 1, roughness: rough });
}
export function bronze(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: new THREE.Color(0.30, 0.19, 0.11), metalness: 1, roughness: 0.42 });
}
export function emissive(color: THREE.ColorRepresentation, strength: number): THREE.MeshBasicMaterial {
  const c = new THREE.Color(color).multiplyScalar(strength);
  return new THREE.MeshBasicMaterial({ color: c, toneMapped: true });
}
