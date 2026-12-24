/**
 * Maths déterministes. Math.sin/cos/atan2 peuvent différer d'un navigateur à l'autre,
 * ce qui casserait le rollback réseau et la vérification des chronos : tout le code de
 * simulation doit passer par ici (seuls + - * / et Math.sqrt sont garantis par IEEE-754).
 */
export const PI = 3.141592653589793;
export const TAU = 6.283185307179586;

export function wrapAngle(a: number): number {
  a = a - TAU * Math.floor((a + PI) / TAU);
  return a;
}

export function dsin(x: number): number {
  x = wrapAngle(x);
  if (x > PI / 2) x = PI - x;
  else if (x < -PI / 2) x = -PI - x;
  const x2 = x * x;
  return (
    x *
    (1 +
      x2 *
        (-1 / 6 +
          x2 * (1 / 120 + x2 * (-1 / 5040 + x2 * (1 / 362880 + x2 * (-1 / 39916800 + x2 / 6227020800))))))
  );
}

export function dcos(x: number): number {
  return dsin(x + PI / 2);
}

function atan01(z: number): number {
  // Réduction par demi-angle puis série : précision ~1e-12 sur [0, 1].
  const h = z / (1 + Math.sqrt(1 + z * z));
  const q = h / (1 + Math.sqrt(1 + h * h));
  const q2 = q * q;
  let s = 0;
  for (let k = 13; k >= 0; k--) s = 1 / (2 * k + 1) - q2 * s;
  return 4 * q * s;
}

export function datan2(y: number, x: number): number {
  if (x === 0 && y === 0) return 0;
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  let a = ax >= ay ? atan01(ay / ax) : PI / 2 - atan01(ax / ay);
  if (x < 0) a = PI - a;
  return y < 0 ? -a : a;
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (t: number): number => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
