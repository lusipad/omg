export const roverModel = { massKg: 2.42, gravity: 9.81, torqueNm: 0.28, radiusM: 0.042 } as const;

export function calculateRoverIncline(angleDeg: number, driven: number, mu: number) {
  const { massKg, gravity, torqueNm, radiusM } = roverModel;
  const weightN = massKg * gravity;
  const angleRad = angleDeg * Math.PI / 180;
  const loadN = weightN * Math.sin(angleRad);
  const frictionN = mu * weightN * Math.cos(angleRad) * driven / 4;
  const motorN = driven * torqueNm / radiusM;
  const availableN = Math.min(frictionN, motorN);
  const gripLimitRad = Math.atan(mu * driven / 4);
  const motorLimitRad = Math.asin(Math.min(1, motorN / weightN));
  const criticalDeg = driven === 0 ? null : Math.min(gripLimitRad, motorLimitRad) * 180 / Math.PI;
  return { loadN, frictionN, motorN, availableN, reserveN: availableN - loadN, criticalDeg };
}
