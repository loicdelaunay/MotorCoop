/**
 * Nuanceurs du monde. Le relief est de la vraie 3D peu profonde : chaque sommet porte un z en mètres
 * (négatif vers la caméra) et converge vers un point de fuite placé AU-DESSUS de l'écran, ce qui montre
 * toujours le dessus des plateformes. Le plan de jeu z = 0 n'est jamais déformé : le dessin colle à la simulation.
 */
export const MAX_LIGHTS = 8;
export const MAX_BLOBS = 6;

const EYE = /* glsl */ `
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
uniform vec4 uEye; // point de fuite x, y, distance, temps
vec4 eye(vec3 p) {
  float k = uEye.z / (uEye.z + p.z);
  vec3 c = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix * vec3(uEye.xy + (p.xy - uEye.xy) * k, 1.0);
  return vec4(c.xy, clamp((p.z + 6.0) / 80.0, 0.0, 1.0) * 2.0 - 1.0, 1.0);
}
`;

export const SOLID_VERT = /* glsl */ `#version 300 es
in vec3 aPosition;
in vec3 aNormal;
in vec2 aUV;
in vec4 aColor;
in vec3 aAux;
uniform vec4 uModel; // x, y, cos, sin
uniform vec4 uPin; // altitude du pied, 1 = épinglé
out vec3 vP;
out vec3 vN;
out vec2 vUV;
out vec4 vC;
out vec3 vA;
${EYE}
void main() {
  mat2 r = mat2(uModel.z, uModel.w, -uModel.w, uModel.z);
  vP = vec3(r * aPosition.xy + uModel.xy, aPosition.z);
  vN = vec3(r * aNormal.xy, aNormal.z);
  vUV = aUV;
  vC = aColor;
  vA = aAux;
  gl_Position = eye(vP);
  if (uPin.y > 0.5) {
    // décor géant et lointain : il rapetisse avec la distance mais son pied reste posé au fond de la piste
    float k = uEye.z / (uEye.z + vP.z);
    vec2 q = vec2(uEye.x + (vP.x - uEye.x) * k, uEye.y + (uPin.x - uEye.y) * uEye.z / (uEye.z + 1.5) + (vP.y - uPin.x) * k);
    gl_Position.xy = (uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix * vec3(q, 1.0)).xy;
  }
}
`;

/**
 * aAux = (profondeur sous l'arête du dessus, occlusion 0..1, genre)
 * genre : 0 = face avant, 1 = flanc ou dessus, 2 = liseré, 3 = panneau découpé (décor), 4 = lumineux, 5 = neutre, 6 = image éclairée de l'intérieur
 */
export const SOLID_FRAG = /* glsl */ `#version 300 es
in vec3 vP;
in vec3 vN;
in vec2 vUV;
in vec4 vC;
in vec3 vA;
out vec4 finalColor;
uniform sampler2D uTex;
uniform sampler2D uNoise;
uniform vec4 uTint;
uniform vec4 uGlow;
uniform vec4 uMat; // brillance, relief, bande de roulement, braise
uniform vec4 uMat2; // ligne de rive, z avant, brume propre, clarté de la texture
uniform vec4 uEye;
uniform vec4 uAmbTop;
uniform vec4 uAmbBot;
uniform vec4 uKeyDir;
uniform vec4 uKeyCol;
uniform vec4 uFog;
uniform vec4 uSky;
uniform vec4 uMisc; // nombre de lampes, pluie, éclair, détail 0..1
uniform vec4 uLP[${MAX_LIGHTS}];
uniform vec4 uLC[${MAX_LIGHTS}];
uniform vec4 uLD[${MAX_LIGHTS}];
uniform vec4 uBlob[${MAX_BLOBS}]; // x, y du dessous, demi-longueur, force
uniform vec4 uBlobS[${MAX_BLOBS}]; // pente suivie, demi-profondeur

void main() {
  float kind = floor(vA.z + 0.5);
  vec4 t = texture(uTex, vUV);
  if (kind == 3.0 && t.a * uTint.a < 0.02) discard;
  vec3 N = normalize(vN);
  vec3 alb = t.rgb * vC.rgb * uTint.rgb * uMat2.w;
  float top = kind == 1.0 ? smoothstep(0.25, 0.6, N.y) : 0.0;
  vec2 nz = texture(uNoise, vec2(vP.x + vP.z * 0.35, vP.y + vP.z) * 0.061).rg;
  float gloss = uMat.x;

  if (uMat.y > 0.0 && uMisc.w > 0.5) {
    float h = dot(t.rgb, vec3(0.36));
    float h2 = dot(texture(uTex, vUV + vec2(-0.0045, -0.0055)).rgb, vec3(0.36));
    alb *= clamp(1.0 + (h - h2) * 1.6 * uMat.y, 0.55, 1.5);
  }
  // grandes taches lentes : casse la répétition des textures
  alb *= 0.8 + 0.42 * nz.r;

  float ao = vA.y;
  if (top > 0.0) {
    alb *= mix(1.0, uMat.z, top);
    // deux traces de gomme là où l'on roule
    float w = vP.z + (nz.g - 0.5) * 0.25;
    float rub = smoothstep(0.3, 0.06, abs(w)) * smoothstep(0.25, 0.65, nz.g + 0.15);
    alb *= 1.0 - 0.3 * rub * top;
    float ln = smoothstep(0.075, 0.05, abs(vP.z - uMat2.y - 0.2)) * smoothstep(0.34, 0.5, texture(uNoise, vP.xz * vec2(0.9, 1.4)).g);
    alb = mix(alb, vec3(0.86, 0.83, 0.72), ln * 0.62 * uMat2.x * top);
    ao *= mix(1.0, smoothstep(1.9, 0.2, vP.z), 0.35);
  }

  vec3 L = mix(uAmbBot.rgb, uAmbTop.rgb, N.y * 0.5 + 0.5) * ao * 0.62;
  L += uKeyCol.rgb * max(dot(N, uKeyDir.xyz), 0.0) * mix(0.45, 1.0, ao) * 0.72;
  vec3 spec = vec3(0.0);
  float rain = uMisc.y * top;
  float wetness = clamp(max(gloss, rain * 0.62) + rain * smoothstep(0.5, 0.75, nz.r) * 0.3, 0.0, 1.0);
  int n = int(uMisc.x);
  // Cône des projecteurs : on le découpe là où le relief APPARAÎT à l'écran, pas là où il est. Sur un mur du fond, que la
  // perspective décale vers le point de fuite, le faisceau partirait sinon d'un point du vide, à un mètre du phare.
  vec2 seen = (vP.xy - uEye.xy) * uEye.z / (uEye.z + vP.z);
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= n) break;
    vec3 d = uLP[i].xyz - vP;
    float q = dot(d, d);
    float r = uLP[i].w;
    float w = clamp(1.0 - q / (r * r), 0.0, 1.0);
    w *= w;
    vec3 u = d / sqrt(q + 0.02);
    float s = 1.0;
    if (uLD[i].w > 0.5) {
      vec2 e = seen - (uLP[i].xy - uEye.xy) * uEye.z / (uEye.z + uLP[i].z);
      s = smoothstep(uLD[i].z - 0.08, uLD[i].z + 0.2, dot(normalize(e + vec2(0.0001)), uLD[i].xy)) * smoothstep(0.1, 9.0, dot(e, e));
    }
    float nl = max(dot(N, u), 0.0) * 0.82 + 0.18;
    L += uLC[i].rgb * w * nl * s * mix(0.5, 1.0, ao);
    // traînée verticale de la lampe sur le sol mouillé
    float dx = d.x + (nz.g - 0.5) * 0.7;
    spec += uLC[i].rgb * w * s * (top * exp(-dx * dx * 1.1) * wetness * 0.9 + (1.0 - top) * gloss * pow(max(dot(N, normalize(u + vec3(0.0, 0.0, -1.0))), 0.0), 18.0) * 0.6);
  }
  // reflet du ciel : fort sur le mouillé, simple éclat sur l'acier
  float ripple = 0.75 + 0.5 * texture(uNoise, vP.xz * vec2(0.22, 0.6) + vec2(uEye.w * 0.012 * uMisc.y, 0.0)).r;
  spec += uSky.rgb * wetness * top * 0.34 * ripple * (0.6 + 0.4 * smoothstep(-0.8, 1.2, vP.z));
  spec += uKeyCol.rgb * gloss * (1.0 - top) * pow(max(dot(N, normalize(uKeyDir.xyz + vec3(0.0, 0.0, -1.0))), 0.0), 26.0) * 0.5;

  // ombres de contact des motos et des objets : visibles sur les dessus, juste sous eux
  if (top > 0.0) {
    float sh = 1.0;
    for (int i = 0; i < ${MAX_BLOBS}; i++) {
      vec4 b = uBlob[i];
      if (b.z <= 0.0) continue;
      float ox = vP.x - b.x;
      float below = max(b.y + clamp(ox, -b.z, b.z) * uBlobS[i].x - vP.y, -0.4);
      if (below < -0.35) continue;
      below = max(below, 0.0);
      float dx = ox / (b.z + below * 0.12);
      float dz = (vP.z - 0.06) / (uBlobS[i].y + below * 0.1);
      sh *= 1.0 - b.w * exp(-dx * dx * dx * dx - dz * dz) * exp(-below * 0.42);
    }
    L *= mix(1.0, sh, top);
    spec *= mix(1.0, sh, 0.7);
  }

  if (kind == 0.0) {
    // face avant : claire juste sous l'arête, elle s'éteint vers le bas
    L *= mix(1.0, 0.2, smoothstep(0.1, 4.6, vA.x)) + 0.2 * exp(-vA.x * 5.0);
  } else if (kind == 3.0) {
    // les panneaux de décor restent un ton sous la piste : l'œil va d'abord là où l'on roule
    L *= 0.8;
  } else if (kind == 2.0) {
    L = L * 1.35 + 0.12;
  }
  // sous un projecteur, la matière s'éclaire sans blanchir
  L /= 1.0 + max(L - 0.85, 0.0) * 0.55;
  vec3 c = alb * L + spec * mix(1.0, 0.75, top);
  if (uMat.w > 0.0) {
    float em = max(t.r - t.b * 1.5 - 0.16, 0.0) * 2.2;
    c += vec3(1.0, 0.36, 0.08) * em * uMat.w * (0.75 + 0.35 * sin(uEye.w * 1.3 + nz.r * 14.0));
  }
  c += alb * uSky.rgb * uMisc.z * (0.4 + 0.9 * max(N.y, 0.0));
  // les textures sont prémultipliées : tout ce qu'on ajoute par-dessus doit suivre leur couverture
  float cov = kind == 3.0 || kind == 6.0 ? t.a : 1.0;
  if (kind == 4.0) c = vC.rgb * uTint.rgb;
  if (kind == 6.0) c = t.rgb * vC.rgb * 0.95 + c * 0.2;
  c += uGlow.rgb * uGlow.a * cov * (kind == 4.0 ? 1.0 : vC.a);

  // brume : au pied des murs hauts, et dans la profondeur
  float f = 0.0;
  if (kind == 0.0 || kind > 4.5) f = smoothstep(2.0, 13.0, vA.x) * uFog.a;
  f = max(f, clamp((vP.z - 1.2) * uMat2.z, 0.0, 0.92));
  c = mix(c, uFog.rgb * cov, f);
  // courbe douce : garde les hautes lumières colorées au lieu de les brûler
  c = 1.14 * c * (1.0 + c * 0.18) / (1.0 + c * 0.42);
  finalColor = vec4(c, cov) * uTint.a;
}
`;

/** Particules, câbles, halos : couleur prémultipliée ; alpha de sommet nul = additif, dans le même appel de dessin. */
export const FX_VERT = /* glsl */ `#version 300 es
in vec3 aPosition;
in vec2 aUV;
in vec4 aColor;
out vec2 vUV;
out vec4 vC;
${EYE}
void main() {
  vUV = aUV;
  vC = aColor;
  gl_Position = eye(aPosition);
}
`;
export const FX_FRAG = /* glsl */ `#version 300 es
in vec2 vUV;
in vec4 vC;
out vec4 finalColor;
uniform sampler2D uTex;
void main() {
  finalColor = texture(uTex, vUV) * vC;
}
`;

/** Jets (flammes, vapeur, coulée, arc électrique) : un seul rectangle animé par du bruit, sans particules. */
export const JET_VERT = /* glsl */ `#version 300 es
in vec3 aPosition;
in vec2 aUV;
out vec2 vUV;
${EYE}
void main() {
  vUV = aUV;
  gl_Position = eye(aPosition);
}
`;
export const JET_FRAG = /* glsl */ `#version 300 es
in vec2 vUV; // x en travers (-1..1), y le long du jet (0 = buse, 1 = bout)
out vec4 finalColor;
uniform sampler2D uNoise;
uniform vec4 uEye;
uniform vec4 uJet; // intensité 0..1, genre (0 feu, 1 vapeur, 2 coulée, 3 arc, 3.3 arc sans flashs, 4 bain), longueur (m), demi-largeur (m)
float n2(vec2 p) { return texture(uNoise, p).r; }
void main() {
  float t = uEye.w;
  float v = uJet.x;
  float y = vUV.y;
  float x = vUV.x;
  vec2 m = vec2(x * uJet.w, y * uJet.z);
  float reach = v * 1.05;
  vec4 o = vec4(0.0);
  if (uJet.y < 0.5) {
    float a = n2(m * vec2(0.16, 0.1) - vec2(0.0, t * 0.95));
    float b = n2(m * vec2(0.34, 0.2) - vec2(t * 0.07, t * 1.6) + 0.37);
    float turb = a * 0.62 + b * 0.38;
    float w = mix(0.3, 0.84, smoothstep(0.0, 0.45, y)) * (1.0 - 0.45 * smoothstep(0.6, 1.0, y));
    float e = 1.0 - abs(x + (b - 0.5) * 0.7 * y) / w;
    float d = clamp(e * 1.25 + (turb - 0.5) * 1.7 - smoothstep(reach * 0.55, reach + 0.05, y) * 1.5 - 0.02, 0.0, 1.0) * smoothstep(0.0, 0.12, v);
    vec3 c = mix(vec3(0.75, 0.1, 0.02), vec3(1.0, 0.42, 0.06), smoothstep(0.08, 0.42, d));
    c = mix(c, vec3(1.0, 0.86, 0.45), smoothstep(0.42, 0.85, d));
    c = mix(c, vec3(1.0, 0.98, 0.86), smoothstep(0.85, 1.0, d) * (1.0 - y));
    float al = smoothstep(0.02, 0.3, d) * smoothstep(1.0, 0.78, abs(x)) * smoothstep(1.0, 0.93, y);
    o = vec4(c * al * 1.12, al * 0.42);
  } else if (uJet.y < 1.5) {
    float a = n2(m * vec2(0.14, 0.09) - vec2(0.0, t * 0.62));
    float b = n2(m * vec2(0.3, 0.16) - vec2(-t * 0.05, t * 1.05) + 0.6);
    float w = mix(0.22, 1.0, smoothstep(0.0, 0.75, y));
    float e = 1.0 - abs(x + (a - 0.5) * 0.5 * y) / w;
    float d = clamp(e * 1.1 + (a * 0.55 + b * 0.45 - 0.5) * 1.5 - smoothstep(reach * 0.5, reach + 0.1, y) * 1.4, 0.0, 1.0) * smoothstep(0.0, 0.15, v);
    float al = smoothstep(0.05, 0.75, d) * mix(0.92, 0.55, y) * smoothstep(1.0, 0.8, abs(x));
    vec3 c = mix(vec3(0.62, 0.68, 0.72), vec3(0.97, 0.98, 1.0), smoothstep(0.2, 0.9, d * (0.7 + 0.5 * b)));
    o = vec4(c * al, al);
  } else if (uJet.y < 2.5) {
    float sway = (n2(vec2(0.2, m.y * 0.05 - t * 0.5)) - 0.5) * 0.3;
    float w = 0.46 + 0.16 * n2(vec2(0.7, m.y * 0.12 - t * 1.3));
    float e = 1.0 - abs(x + sway) / w;
    float gate = 1.0 - smoothstep(reach, reach + 0.04, y);
    float core = smoothstep(0.0, 0.35, e) * gate * step(0.01, v);
    float cr = n2(vec2(m.x * 0.5, m.y * 0.12 - t * 1.5));
    vec3 c = mix(vec3(1.0, 0.36, 0.05), vec3(1.0, 0.93, 0.62), smoothstep(0.1, 0.85, e) * (0.55 + 0.75 * cr));
    float halo = exp(-abs(x) * 2.6) * gate * 0.55 * step(0.01, v);
    o = vec4(c * core + vec3(1.0, 0.3, 0.05) * halo, core);
  } else if (uJet.y > 3.5) {
    // tranche d'un bain de métal : x en mètres, y du fond (0) à la surface (1)
    float a = n2(vec2(x * 0.06 + t * 0.012, y * 0.05 + t * 0.01));
    float b = n2(vec2(x * 0.16 - t * 0.02, y * 0.1 + 0.4));
    float h = clamp(y + (a - 0.5) * 0.7 + (b - 0.5) * 0.4, 0.0, 1.0);
    vec3 c = mix(vec3(0.42, 0.07, 0.015), vec3(1.0, 0.36, 0.05), smoothstep(0.05, 0.65, h));
    c = mix(c, vec3(1.0, 0.82, 0.38), smoothstep(0.72, 1.0, h));
    c += vec3(1.0, 0.7, 0.3) * smoothstep(0.93, 1.0, y) * 0.5;
    o = vec4(c, 1.0) * v;
  } else {
    // l'arc saute 22 fois par seconde ; au plus 3 pour qui a coupé les flashs
    float q = floor(t * (uJet.y > 3.1 ? 3.0 : 22.0));
    float s = 0.0;
    for (int i = 0; i < 3; i++) {
      float k = float(i);
      float off = (n2(vec2(q * 0.137 + k * 0.31, y * 0.16 * uJet.z + q * 0.071)) - 0.5) * 2.4 + (n2(vec2(q * 0.271 + k * 0.17, y * 0.5 * uJet.z)) - 0.5) * 0.7;
      off *= smoothstep(0.0, 0.1, y) * smoothstep(1.0, 0.9, y);
      float d = abs(x - off) * uJet.w;
      s += (0.02 / (d + 0.012) + exp(-d * 7.0) * 0.35) * (0.45 + 0.55 * step(0.3, n2(vec2(q * 0.37, k * 0.41))));
    }
    s *= v * smoothstep(1.0, 0.8, abs(x));
    vec3 c = mix(vec3(0.3, 0.55, 1.0), vec3(0.92, 0.97, 1.0), clamp(s * 0.5, 0.0, 1.0));
    o = vec4(c * min(s, 1.4), min(s, 1.0) * 0.25);
  }
  finalColor = o;
}
`;

/** Plan liquide au fond des trous : mer, acier en fusion, ou mer de nuages selon le monde. */
export const POOL_VERT = /* glsl */ `#version 300 es
in vec3 aPosition;
in vec2 aUV;
out vec2 vQ; // position projetée, en mètres
${EYE}
void main() {
  float k = uEye.z / (uEye.z + aPosition.z);
  vQ = uEye.xy + (aPosition.xy - uEye.xy) * k + aUV * 0.0;
  gl_Position = eye(aPosition);
}
`;
export const POOL_FRAG = /* glsl */ `#version 300 es
in vec2 vQ;
out vec4 finalColor;
uniform sampler2D uNoise;
uniform vec4 uEye;
uniform vec4 uPool; // genre, fondu lointain (m), altitude du plan, limite haute à l'écran (altitude projetée)
uniform vec4 uFog;
uniform vec4 uSky;
void main() {
  float t = uEye.w;
  // on retrouve la profondeur exacte au pixel : interpoler des coordonnées sur un si grand plan le tordrait
  float k = max((vQ.y - uEye.y) / (uPool.z - uEye.y), 0.05);
  vec2 p = vec2(uEye.x + (vQ.x - uEye.x) / k, uEye.z / k - uEye.z);
  vec2 q = uPool.x < 0.5 ? p * vec2(1.7, 2.9) : p;
  float a = texture(uNoise, q * vec2(0.05, 0.16) + vec2(t * 0.012, t * 0.02)).r;
  float b = texture(uNoise, q * vec2(0.11, 0.42) - vec2(t * 0.02, t * 0.013)).g;
  float fade = (1.0 - smoothstep(uPool.y * 0.45, uPool.y, p.y)) * smoothstep(uPool.w, uPool.w - 0.9, vQ.y);
  vec3 c;
  if (uPool.x < 0.5) {
    float w = a * 0.6 + b * 0.4;
    c = mix(vec3(0.012, 0.045, 0.065), vec3(0.06, 0.15, 0.18), w);
    // le couchant se casse sur les crêtes, en longues touches horizontales
    c += vec3(0.95, 0.58, 0.3) * smoothstep(0.55, 0.78, w) * (0.2 + 0.6 * smoothstep(1.0, 16.0, p.y));
  } else if (uPool.x < 1.5) {
    float w = a * 0.55 + b * 0.45;
    float crust = smoothstep(0.42, 0.56, w);
    c = mix(vec3(1.0, 0.5, 0.1), vec3(0.2, 0.05, 0.02), crust);
    c += vec3(1.0, 0.75, 0.3) * smoothstep(0.42, 0.3, w) * 0.6;
  } else {
    float w = a * 0.6 + b * 0.4;
    c = mix(uFog.rgb * 0.8, uFog.rgb * 1.9 + 0.05, smoothstep(0.3, 0.75, w));
    fade *= smoothstep(0.2, 0.6, w + 0.12);
  }
  finalColor = vec4(c * fade, fade);
}
`;
