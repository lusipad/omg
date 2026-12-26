import { Matrix4, Quaternion, Vector3 } from "three";
import { frameToMatrixMm, solveArticulatedAssembly } from "./articulated-kinematics";
import type { MechanicalAssembly } from "./mechanical-assembly";
import { machinedInertia } from "./machined-inertia";
import { classifyMotorAtomRole } from "./motor-from-zero";
import { estimatePackagePhysicsMassKg } from "./mujoco-compiler";
import { primitiveBoundingBoxMm, type PrimitivePartSpec } from "./primitive-parts";
import { packageKey, type DevicePackage } from "./twin-device";
import type { TwinWorkspace } from "./twin-simulation";

const G_ACCEL = 9.81;
const CONTACT_TOLERANCE_MM = 1.6;

const VENDOR_MOTOR_CATALOG = [
  { id: "motor-panasonic-400w", manufacturer: "Panasonic", model: "MSMF042L1V2M", rotorInertiaKgM2: 0.000014, ratedTorqueNm: 1.27 },
  { id: "motor-delta-400w", manufacturer: "Delta 台达", model: "ECMA-C10604RS", rotorInertiaKgM2: 0.0000254, ratedTorqueNm: 1.27 },
  { id: "motor-inovance-400w", manufacturer: "汇川技术", model: "MS1H1-40B30CB-A331Z", rotorInertiaKgM2: 0.000026, ratedTorqueNm: 1.27 },
] as const;

export interface JointSizingRecommendation {
  readonly presetId: string;
  readonly modelLabel: string;
  readonly recommendedGearRatio: number;
  readonly rotorInertiaKgM2: number;
  readonly effectiveInertiaRatio: number;
  readonly ratedTorqueNm: number;
  readonly torqueSafetyFactor: number;
  readonly status: "optimal" | "acceptable" | "undersized";
  readonly summary: string;
}

export interface JointEnvelopeReport {
  readonly nodeId: string;
  readonly label: string;
  readonly jointType: "slide" | "hinge";
  readonly jointMode: "actuated" | "velocity" | "passive";
  readonly worldAxis: readonly [number, number, number];
  readonly worldOriginMm: readonly [number, number, number];
  readonly range: readonly [number, number];
  readonly unit: "mm" | "deg";
  readonly carriedNodeIds: readonly string[];
  readonly carriedMassKg: number;
  readonly coupledScrewNodeId: string | null;
  readonly screwLeadMmPerRev: number | null;
  readonly minReflectedInertiaKgM2: number;
  readonly maxReflectedInertiaKgM2: number;
  readonly maxGravityForceN: number;
  readonly maxGravityTorqueNm: number;
  readonly requiresHoldingBrake: boolean;
  readonly currentMotorNodeId: string | null;
  readonly currentMotorLabel: string | null;
  readonly currentInertiaRatio: number | null;
  readonly recommendation: JointSizingRecommendation;
}

export interface InterferencePair {
  readonly nodeA: string;
  readonly labelA: string;
  readonly nodeB: string;
  readonly labelB: string;
  readonly penetrationMm: number;
}

export interface AssemblyCaliperMeasurement {
  readonly nodeA: string;
  readonly labelA: string;
  readonly mountA: string | null;
  readonly pointAMm: readonly [number, number, number];
  readonly nodeB: string;
  readonly labelB: string;
  readonly mountB: string | null;
  readonly pointBMm: readonly [number, number, number];
  readonly distanceMm: number;
  readonly deltaMm: readonly [number, number, number];
  readonly normalAngleDeg: number;
}

export interface AssemblyEngineeringAnalysis {
  readonly totalMassKg: number;
  readonly comMm: readonly [number, number, number];
  readonly machinedNodePaths?: readonly string[];
  readonly joints: readonly JointEnvelopeReport[];
  readonly interferences: readonly InterferencePair[];
}

/**
 * Principal rotational inertia (kg*m^2) of a primitive part about a unit axis `uLocal`
 * expressed in the part's local center frame.
 */
function primitiveLocalRotationalInertiaKgM2(
  spec: PrimitivePartSpec | undefined,
  massKg: number,
  uLocal: Vector3,
  tensor?: ReturnType<typeof machinedInertia>["inertiaKgM2"],
): number {
  if (tensor) {
    const [xx, yy, zz, xy, xz, yz] = tensor;
    const { x, y, z } = uLocal;
    return xx * x * x + yy * y * y + zz * z * z + 2 * (xy * x * y + xz * x * z + yz * y * z);
  }
  if (!spec) {
    // Equivalent 40 mm cube fallback
    return (massKg * 2 * 0.04 * 0.04) / 12;
  }
  const [wxMm, wyMm, wzMm] = primitiveBoundingBoxMm(spec);
  const wx = wxMm * 0.001;
  const wy = wyMm * 0.001;
  const wz = wzMm * 0.001;

  let ix = (massKg * (wy * wy + wz * wz)) / 12;
  let iy = (massKg * (wx * wx + wz * wz)) / 12;
  let iz = (massKg * (wx * wx + wy * wy)) / 12;

  if (spec.shape === "sphere") {
    const r = spec.radiusMm * 0.001;
    ix = iy = iz = 0.4 * massKg * r * r;
  } else if (spec.shape === "cylinder") {
    const r = spec.radiusMm * 0.001;
    const l = spec.lengthMm * 0.001;
    const iAxial = 0.5 * massKg * r * r;
    const iTrans = (massKg * (3 * r * r + l * l)) / 12;
    if (spec.axis === "x") {
      ix = iAxial;
      iy = iz = iTrans;
    } else if (spec.axis === "y") {
      iy = iAxial;
      ix = iz = iTrans;
    } else {
      iz = iAxial;
      ix = iy = iTrans;
    }
  } else if (spec.shape === "tube") {
    const ro = spec.outerRadiusMm * 0.001;
    const ri = spec.innerRadiusMm * 0.001;
    const l = spec.lengthMm * 0.001;
    const r2Sum = ro * ro + ri * ri;
    const iAxial = 0.5 * massKg * r2Sum;
    const iTrans = (massKg * (3 * r2Sum + l * l)) / 12;
    if (spec.axis === "x") {
      ix = iAxial;
      iy = iz = iTrans;
    } else if (spec.axis === "y") {
      iy = iAxial;
      ix = iz = iTrans;
    } else {
      iz = iAxial;
      ix = iy = iTrans;
    }
  }

  return ix * uLocal.x * uLocal.x + iy * uLocal.y * uLocal.y + iz * uLocal.z * uLocal.z;
}

function extractRotorSpecs(pkg: DevicePackage | undefined): {
  rotorInertiaKgM2: number;
  ratedTorqueNm: number;
  label: string;
} | null {
  if (!pkg) return null;
  const pInertia = pkg.parameters?.rotorInertiaKgM2;
  const pTorque = pkg.parameters?.ratedTorqueNm;
  if (
    pInertia &&
    pInertia.status !== "pending" &&
    typeof pInertia.value === "number" &&
    pInertia.value > 0 &&
    pTorque &&
    pTorque.status !== "pending" &&
    typeof pTorque.value === "number" &&
    pTorque.value > 0
  ) {
    return {
      rotorInertiaKgM2: pInertia.value,
      ratedTorqueNm: pTorque.value,
      label: `${pkg.manufacturer} ${pkg.model}`,
    };
  }
  return null;
}

function selectOptimalMotorRecommendation(
  jointType: "slide" | "hinge",
  maxLoadInertiaKgM2: number,
  requiredContTorqueNm: number,
): JointSizingRecommendation {
  const candidateGearRatios = jointType === "slide" ? [1, 2, 5] : [1, 5, 10, 30, 50, 100];

  let bestChoice: JointSizingRecommendation | null = null;

  for (const gear of candidateGearRatios) {
    for (const preset of VENDOR_MOTOR_CATALOG) {
      const jRotor = preset.rotorInertiaKgM2;
      const tRated = preset.ratedTorqueNm;
      const effRatio = maxLoadInertiaKgM2 / Math.max(1e-12, jRotor * gear * gear);
      const outputRatedTorque = tRated * gear * (gear > 1 ? 0.9 : 1.0);
      const safety = outputRatedTorque / Math.max(0.02, requiredContTorqueNm);

      const status: JointSizingRecommendation["status"] =
        effRatio <= 5 && safety >= 1.5
          ? "optimal"
          : effRatio <= 15 && safety >= 1.1
            ? "acceptable"
            : "undersized";

      const candidate: JointSizingRecommendation = {
        presetId: preset.id,
        modelLabel: `${preset.manufacturer} ${preset.model}`,
        recommendedGearRatio: gear,
        rotorInertiaKgM2: jRotor,
        effectiveInertiaRatio: Number(effRatio.toFixed(2)),
        ratedTorqueNm: tRated,
        torqueSafetyFactor: Number(Math.min(99, safety).toFixed(2)),
        status,
        summary:
          gear === 1
            ? `直驱 (1:1) · 惯量比 λ=${effRatio.toFixed(2)} · 扭矩裕度 ${Math.min(99, safety).toFixed(1)}×`
            : `配 ${gear}:1 减速机 · 折算 λ=${effRatio.toFixed(2)} · 扭矩裕度 ${Math.min(99, safety).toFixed(1)}×`,
      };

      if (status === "optimal") return candidate;
      if (!bestChoice || (status === "acceptable" && bestChoice.status === "undersized")) {
        bestChoice = candidate;
      } else if (status === bestChoice.status && safety > bestChoice.torqueSafetyFactor) {
        bestChoice = candidate;
      }
    }
  }

  return (
    bestChoice ?? {
      presetId: "motor-inovance-400w",
      modelLabel: "汇川 MS1H1-40B30CB",
      recommendedGearRatio: 1,
      rotorInertiaKgM2: 0.000026,
      effectiveInertiaRatio: Number((maxLoadInertiaKgM2 / 0.000026).toFixed(2)),
      ratedTorqueNm: 1.27,
      torqueSafetyFactor: 1.0,
      status: "undersized",
      summary: "负载超出标准 400W 档位，建议选用 750W+ 中惯量电机或增大减速比",
    }
  );
}

interface Obb3D {
  readonly nodeId: string;
  readonly label: string;
  readonly center: Vector3;
  readonly axes: readonly [Vector3, Vector3, Vector3];
  readonly halfExtents: readonly [number, number, number];
  readonly isRoundRadial: boolean;
  readonly hollowBore: { readonly axis: Vector3; readonly innerRadiusMm: number } | null;
}

function axisIndex(dir: "x" | "y" | "z"): 0 | 1 | 2 {
  return dir === "x" ? 0 : dir === "y" ? 1 : 2;
}

/**
 * Checks whether body `inner` lies concentrically within the open cylindrical bore of `outer`
 * (e.g., rotor/stator/shaft inside a `tube` housing, or shaft/screw inside a `bearing_pillow` / ball nut).
 */
function fitsInsideHollowBore(outer: Obb3D, inner: Obb3D): boolean {
  const bore = outer.hollowBore;
  if (!bore) return false;
  const u = bore.axis;
  const d = inner.center.clone().sub(outer.center);
  const dPerp = d.clone().addScaledVector(u, -d.dot(u));
  const radialOffsetMm = dPerp.length();

  let maxRadialReachMm = 0;
  if (inner.isRoundRadial) {
    // For round primitives (cylinder, tube, lead_screw, cone, sphere), perpendicular cross-section is circular
    let maxPerpHalf = 0;
    for (let k = 0; k < 3; k++) {
      const e = inner.axes[k]!;
      const sinTheta = Math.sqrt(Math.max(0, 1 - Math.min(1, e.dot(u) ** 2)));
      maxPerpHalf = Math.max(maxPerpHalf, inner.halfExtents[k]! * sinTheta);
    }
    maxRadialReachMm = radialOffsetMm + maxPerpHalf;
  } else {
    // Exact 8-vertex Euclidean distance from outer bore axis u for oriented boxes/plates
    const [h0, h1, h2] = inner.halfExtents;
    const [e0, e1, e2] = inner.axes;
    for (const s0 of [-1, 1] as const) {
      for (const s1 of [-1, 1] as const) {
        for (const s2 of [-1, 1] as const) {
          const cornerRel = d
            .clone()
            .addScaledVector(e0, s0 * h0)
            .addScaledVector(e1, s1 * h1)
            .addScaledVector(e2, s2 * h2);
          const cornerPerp = cornerRel.addScaledVector(u, -cornerRel.dot(u));
          maxRadialReachMm = Math.max(maxRadialReachMm, cornerPerp.length());
        }
      }
    }
  }

  return maxRadialReachMm <= bore.innerRadiusMm + CONTACT_TOLERANCE_MM;
}

/**
 * 15-axis Separating Axis Theorem (SAT) test between two 3D Oriented Bounding Boxes.
 * Returns penetration depth in mm (> 0 when overlapping beyond `CONTACT_TOLERANCE_MM`), or 0.
 */
function obbPenetrationDepthMm(a: Obb3D, b: Obb3D): number {
  const hxA = Math.max(0.5, a.halfExtents[0] - CONTACT_TOLERANCE_MM);
  const hyA = Math.max(0.5, a.halfExtents[1] - CONTACT_TOLERANCE_MM);
  const hzA = Math.max(0.5, a.halfExtents[2] - CONTACT_TOLERANCE_MM);

  const hxB = Math.max(0.5, b.halfExtents[0] - CONTACT_TOLERANCE_MM);
  const hyB = Math.max(0.5, b.halfExtents[1] - CONTACT_TOLERANCE_MM);
  const hzB = Math.max(0.5, b.halfExtents[2] - CONTACT_TOLERANCE_MM);

  const extA = [hxA, hyA, hzA] as const;
  const extB = [hxB, hyB, hzB] as const;
  const tVec = b.center.clone().sub(a.center);

  const testAxes: Vector3[] = [...a.axes, ...b.axes];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const cross = new Vector3().crossVectors(a.axes[i]!, b.axes[j]!);
      if (cross.lengthSq() > 1e-6) {
        testAxes.push(cross.normalize());
      }
    }
  }

  let minOverlap = Infinity;
  for (const axis of testAxes) {
    const rA =
      extA[0] * Math.abs(axis.dot(a.axes[0])) +
      extA[1] * Math.abs(axis.dot(a.axes[1])) +
      extA[2] * Math.abs(axis.dot(a.axes[2]));
    const rB =
      extB[0] * Math.abs(axis.dot(b.axes[0])) +
      extB[1] * Math.abs(axis.dot(b.axes[1])) +
      extB[2] * Math.abs(axis.dot(b.axes[2]));
    const dist = Math.abs(tVec.dot(axis));
    const overlap = rA + rB - dist;
    if (overlap <= 0) return 0;
    if (overlap < minOverlap) minOverlap = overlap;
  }

  return Number.isFinite(minOverlap) ? Number(minOverlap.toFixed(2)) : 0;
}

/**
 * Detects 3D geometric collisions / interferences across non-adjacent bodies in the assembly.
 * Direct parent-child mounted pairs, sibling fasteners/guides mounted on the same parent, and
 * closed-loop pin endpoints are excluded from false-positive contact reporting.
 */
export function detectAssemblyInterferences(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  commands?: Record<string, number>,
): InterferencePair[] {
  if (assembly.nodes.length < 2) return [];
  const solved = solveArticulatedAssembly(ws, assembly, { commandOverrides: commands });
  const pkgByKey = new Map(ws.packages.map((p) => [packageKey(p), p]));
  const rawById = new Map(assembly.nodes.map((n) => [n.id, n]));
  const solvedByPath = new Map(solved.nodes.map((n) => [n.path, n]));

  // Identify coaxial motor-atom cluster root for each motor atom so concentric motor parts don't false-positive
  const motorClusterRootByPath = new Map<string, string>();
  for (const sNode of solved.nodes) {
    const sPkg = sNode.pkg ?? pkgByKey.get(sNode.packageKey);
    if (!classifyMotorAtomRole(sNode.id, sNode.label, sPkg)) continue;
    let clusterRoot = sNode.path;
    let ptr = sNode.parentPath ? solvedByPath.get(sNode.parentPath) : undefined;
    while (ptr) {
      const pPkg = ptr.pkg ?? pkgByKey.get(ptr.packageKey);
      if (!classifyMotorAtomRole(ptr.id, ptr.label, pPkg)) break;
      clusterRoot = ptr.path;
      ptr = ptr.parentPath ? solvedByPath.get(ptr.parentPath) : undefined;
    }
    motorClusterRootByPath.set(sNode.path, clusterRoot);
  }

  // Identify coaxial `pump_bay` turbopump subtrees so recessed turbopumps/impellers don't false-positive against yoke or parent tank
  const pumpBayHousingIdsByPath = new Map<string, ReadonlySet<string>>();
  const pumpBaySeedRoots = new Map<string, ReadonlySet<string>>();
  for (const n of assembly.nodes) {
    if (n.parent?.mount === "pump_bay") {
      const yokeId = n.parent.node;
      const tankId = rawById.get(yokeId)?.parent?.node;
      const housings = new Set<string>([yokeId, ...(tankId ? [tankId] : [])]);
      pumpBaySeedRoots.set(n.id, housings);
    }
  }
  if (pumpBaySeedRoots.size > 0) {
    for (const sNode of solved.nodes) {
      let cur: string | null = sNode.path;
      while (cur) {
        const topSeg = cur.split("/")[0]!;
        const hit = pumpBaySeedRoots.get(cur) ?? pumpBaySeedRoots.get(topSeg);
        if (hit) {
          pumpBayHousingIdsByPath.set(sNode.path, hit);
          break;
        }
        cur = solvedByPath.get(cur)?.parentPath ?? null;
      }
    }
  }

  const closurePairs = new Set<string>();
  for (const cl of assembly.closures ?? []) {
    closurePairs.add(`${cl.nodeA}::${cl.nodeB}`);
    closurePairs.add(`${cl.nodeB}::${cl.nodeA}`);
  }

  const obbs: Obb3D[] = [];
  for (const sNode of solved.nodes) {
    const pkg = sNode.pkg ?? pkgByKey.get(sNode.packageKey);
    const spec = pkg?.primitive;
    const bounds = spec ? primitiveBoundingBoxMm(spec) : ([40, 40, 30] as const);
    const rot = new Quaternion().setFromRotationMatrix(sNode.assembledMatrix);
    const center = new Vector3().setFromMatrixPosition(sNode.assembledMatrix);
    const ax0 = new Vector3(1, 0, 0).applyQuaternion(rot).normalize();
    const ax1 = new Vector3(0, 1, 0).applyQuaternion(rot).normalize();
    const ax2 = new Vector3(0, 0, 1).applyQuaternion(rot).normalize();
    const axes: readonly [Vector3, Vector3, Vector3] = [ax0, ax1, ax2];

    let hollowBore: Obb3D["hollowBore"] = null;
    if (spec?.shape === "tube") {
      hollowBore = { axis: axes[axisIndex(spec.axis)], innerRadiusMm: spec.innerRadiusMm };
    } else if (spec?.shape === "bearing_pillow") {
      hollowBore = { axis: axes[axisIndex(spec.axis)], innerRadiusMm: spec.boreDiameterMm * 0.5 };
    }

    const isRoundRadial = Boolean(
      spec &&
        (spec.shape === "cylinder" ||
          spec.shape === "tube" ||
          spec.shape === "lead_screw" ||
          spec.shape === "cone" ||
          spec.shape === "sphere"),
    );

    obbs.push({
      nodeId: sNode.path,
      label: sNode.label,
      center,
      axes,
      halfExtents: [bounds[0] / 2, bounds[1] / 2, bounds[2] / 2],
      isRoundRadial,
      hollowBore,
    });
  }

  const pairs: InterferencePair[] = [];
  for (let i = 0; i < obbs.length; i++) {
    for (let j = i + 1; j < obbs.length; j++) {
      const a = obbs[i]!;
      const b = obbs[j]!;
      const rawA = rawById.get(a.nodeId);
      const rawB = rawById.get(b.nodeId);
      const sA = solvedByPath.get(a.nodeId);
      const sB = solvedByPath.get(b.nodeId);
      // Exclude direct parent-child mated joints (both top-level and flattened subassemblies)
      if (
        rawA?.parent?.node === b.nodeId ||
        rawB?.parent?.node === a.nodeId ||
        sA?.parentPath === b.nodeId ||
        sB?.parentPath === a.nodeId
      ) {
        continue;
      }
      // Exclude concentric electromagnetic motor atoms belonging to the same motor cluster
      const mClusterA = motorClusterRootByPath.get(a.nodeId);
      if (mClusterA && mClusterA === motorClusterRootByPath.get(b.nodeId)) continue;
      // Exclude coaxial turbopump / impeller subtrees recessed inside gimbal_yoke::pump_bay relative to yoke & parent tank
      if (
        pumpBayHousingIdsByPath.get(a.nodeId)?.has(b.nodeId) ||
        pumpBayHousingIdsByPath.get(b.nodeId)?.has(a.nodeId)
      ) {
        continue;
      }
      // Exclude coupled transmission pairs (e.g. ball_screw coupled to slide carriage on same rail)
      if (rawA?.coupledTo?.path === b.nodeId || rawB?.coupledTo?.path === a.nodeId) continue;
      // Exclude explicit closed-loop / tendon pairs
      if (closurePairs.has(`${a.nodeId}::${b.nodeId}`)) continue;
      // Exclude concentric parts sitting inside a hollow tube housing / bearing bore
      if (fitsInsideHollowBore(a, b) || fitsInsideHollowBore(b, a)) continue;
      // Exclude grandparent-grandchild coaxial stacks where intermediate joint has < 15 mm thickness
      if (
        (rawA?.parent?.node && rawById.get(rawA.parent.node)?.parent?.node === b.nodeId) ||
        (rawB?.parent?.node && rawById.get(rawB.parent.node)?.parent?.node === a.nodeId)
      ) {
        const midId = rawA?.parent?.node && rawById.get(rawA.parent.node)?.parent?.node === b.nodeId
          ? rawA.parent.node
          : rawB?.parent?.node;
        const midPkg = midId ? pkgByKey.get(rawById.get(midId)?.packageKey ?? "") : undefined;
        if (midPkg?.primitive) {
          const mb = primitiveBoundingBoxMm(midPkg.primitive);
          if (Math.min(...mb) <= 26) continue;
        }
      }

      const depth = obbPenetrationDepthMm(a, b);
      if (depth >= 2.0) {
        pairs.push({
          nodeA: a.nodeId,
          labelA: a.label,
          nodeB: b.nodeId,
          labelB: b.label,
          penetrationMm: depth,
        });
      }
    }
  }

  return pairs.sort((x, y) => y.penetrationMm - x.penetrationMm);
}

/**
 * Point-to-point 3D engineering caliper between any two nodes (and optional mount frames).
 */
export function measureAssemblyCaliper(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  nodeAId: string,
  nodeBId: string,
  options?: {
    mountA?: string;
    mountB?: string;
    commands?: Record<string, number>;
  },
): AssemblyCaliperMeasurement | null {
  if (!nodeAId || !nodeBId || nodeAId === nodeBId) return null;
  const solved = solveArticulatedAssembly(ws, assembly, { commandOverrides: options?.commands });
  const pkgByKey = new Map(ws.packages.map((p) => [packageKey(p), p]));
  const sA = solved.nodes.find((n) => n.path === nodeAId || n.id === nodeAId);
  const sB = solved.nodes.find((n) => n.path === nodeBId || n.id === nodeBId);
  if (!sA || !sB) return null;

  const resolveFrameWorld = (node: typeof sA, mountId?: string): Matrix4 => {
    if (!mountId) return node.assembledMatrix.clone();
    const pkg = node.pkg ?? pkgByKey.get(node.packageKey);
    const out = pkg?.mechanics?.kind === "part"
      ? pkg.mechanics.outputs.find((o) => o.id === mountId)
      : undefined;
    if (!out) return node.assembledMatrix.clone();
    return node.assembledMatrix.clone().multiply(frameToMatrixMm(out));
  };

  const matA = resolveFrameWorld(sA, options?.mountA);
  const matB = resolveFrameWorld(sB, options?.mountB);

  const posA = new Vector3().setFromMatrixPosition(matA);
  const posB = new Vector3().setFromMatrixPosition(matB);
  const delta = posB.clone().sub(posA);

  const zA = new Vector3(0, 0, 1).applyQuaternion(new Quaternion().setFromRotationMatrix(matA)).normalize();
  const zB = new Vector3(0, 0, 1).applyQuaternion(new Quaternion().setFromRotationMatrix(matB)).normalize();
  const cosAngle = Math.max(-1, Math.min(1, zA.dot(zB)));
  const normalAngleDeg = (Math.acos(cosAngle) * 180) / Math.PI;

  return {
    nodeA: sA.path,
    labelA: sA.label,
    mountA: options?.mountA ?? null,
    pointAMm: [Number(posA.x.toFixed(2)), Number(posA.y.toFixed(2)), Number(posA.z.toFixed(2))],
    nodeB: sB.path,
    labelB: sB.label,
    mountB: options?.mountB ?? null,
    pointBMm: [Number(posB.x.toFixed(2)), Number(posB.y.toFixed(2)), Number(posB.z.toFixed(2))],
    distanceMm: Number(delta.length().toFixed(2)),
    deltaMm: [Number(delta.x.toFixed(2)), Number(delta.y.toFixed(2)), Number(delta.z.toFixed(2))],
    normalAngleDeg: Number(normalAngleDeg.toFixed(1)),
  };
}

/**
 * Full 3D assembly kinematic & dynamic envelope analysis:
 * - Collects exact carried subtrees per active joint,
 * - Sweeps child configurations across joint limits to compute [J_min, J_max] Steiner envelopes
 *   and worst-case gravity force / gravity torque,
 * - Evaluates holding brake requirements, inertia ratios, and vendor motor recommendations,
 * - Runs 3D OBB interference detection.
 */
export function analyzeAssemblyEngineering(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  commands?: Record<string, number>,
): AssemblyEngineeringAnalysis {
  if (assembly.nodes.length === 0) {
    return { totalMassKg: 0, comMm: [0, 0, 0], joints: [], interferences: [] };
  }

  const solvedNominal = solveArticulatedAssembly(ws, assembly, { commandOverrides: commands });
  const pkgByKey = new Map(ws.packages.map((p) => [packageKey(p), p]));
  const rawById = new Map(assembly.nodes.map((n) => [n.id, n]));

  const childrenByPath = new Map<string, string[]>();
  for (const sNode of solvedNominal.nodes) {
    if (!sNode.parentPath) continue;
    const list = childrenByPath.get(sNode.parentPath) ?? [];
    list.push(sNode.path);
    childrenByPath.set(sNode.parentPath, list);
  }

  const collectSubtreePaths = (rootPath: string): string[] => {
    const visited: string[] = [rootPath];
    for (let i = 0; i < visited.length; i++) {
      const cur = visited[i]!;
      for (const ch of childrenByPath.get(cur) ?? []) {
        visited.push(ch);
      }
    }
    return visited;
  };

  let totalMassKg = 0;
  let comX = 0;
  let comY = 0;
  let comZ = 0;
  const massByPath = new Map<string, number>();
  const cuts = new Map<string, ReturnType<typeof machinedInertia>>();

  for (const sNode of solvedNominal.nodes) {
    const pkg = sNode.pkg ?? pkgByKey.get(sNode.packageKey);
    const cut = pkg?.machined && machinedInertia(pkg.machined);
    if (cut) cuts.set(sNode.path, cut);
    const m = cut?.massKg ?? estimatePackagePhysicsMassKg(pkg);
    const pos = cut ? new Vector3(...cut.centerMm).applyMatrix4(sNode.assembledMatrix).toArray() : sNode.assembledPosMm;
    massByPath.set(sNode.path, m);
    totalMassKg += m;
    comX += m * pos[0];
    comY += m * pos[1];
    comZ += m * pos[2];
  }

  const safeTotalMass = cuts.size ? totalMassKg : Math.max(0.001, totalMassKg);
  const comMm: [number, number, number] = cuts.size ? [comX / safeTotalMass, comY / safeTotalMass, comZ / safeTotalMass] : [
    Number((comX / safeTotalMass).toFixed(2)),
    Number((comY / safeTotalMass).toFixed(2)),
    Number((comZ / safeTotalMass).toFixed(2)),
  ];

  const gravityVecM = new Vector3(0, 0, -G_ACCEL);
  const joints: JointEnvelopeReport[] = [];

  for (const sNode of solvedNominal.nodes) {
    if (sNode.joint.type === "fixed") continue;
    const raw = rawById.get(sNode.id);
    // Skip purely coupled follower visual nodes (e.g. coupled ball screw rotating with slide)
    if (raw?.coupledTo) continue;

    const jointMode = raw?.jointMode ?? "actuated";
    if (jointMode === "passive") continue;

    const subtreePaths = collectSubtreePaths(sNode.path);
    const subtreeSet = new Set(subtreePaths);

    let carriedMassKg = 0;
    for (const p of subtreePaths) {
      carriedMassKg += massByPath.get(p) ?? 0;
    }
    const reportedMassKg = subtreePaths.some(path => cuts.has(path)) ? carriedMassKg : Number(carriedMassKg.toFixed(3));

    // Find coupled screw (if any) or parent/sibling motor associated with this joint
    let coupledScrewNodeId: string | null = null;
    let screwLeadMmPerRev: number | null = null;
    for (const other of assembly.nodes) {
      if (other.coupledTo?.path === sNode.id || other.coupledTo?.path === sNode.path) {
        const otherPkg = pkgByKey.get(other.packageKey);
        if (otherPkg?.primitive?.shape === "lead_screw") {
          coupledScrewNodeId = other.id;
          screwLeadMmPerRev = otherPkg.primitive.leadMm;
          break;
        }
        const pLead = otherPkg?.parameters?.leadMmPerRev;
        if (pLead && pLead.status !== "pending" && typeof pLead.value === "number") {
          coupledScrewNodeId = other.id;
          screwLeadMmPerRev = pLead.value;
          break;
        }
      }
    }
    if (sNode.joint.type === "slide" && screwLeadMmPerRev === null) {
      screwLeadMmPerRev = 8; // Standard 8 mm/rev lead assumption when uncoupled
    }

    // Find associated motor node: either the node itself (e.g. rotary motor), its parent, or a sibling motor on same parent
    let motorNodeId: string | null = null;
    let motorSpecs = extractRotorSpecs(sNode.pkg ?? pkgByKey.get(sNode.packageKey));
    if (motorSpecs) {
      motorNodeId = sNode.id;
    } else if (raw?.parent?.node) {
      const parentRaw = rawById.get(raw.parent.node);
      const parentSpecs = extractRotorSpecs(parentRaw ? pkgByKey.get(parentRaw.packageKey) : undefined);
      if (parentSpecs && parentRaw) {
        motorSpecs = parentSpecs;
        motorNodeId = parentRaw.id;
      } else {
        for (const sib of assembly.nodes) {
          if (sib.id !== sNode.id && sib.parent?.node === raw.parent.node) {
            const sibSpecs = extractRotorSpecs(pkgByKey.get(sib.packageKey));
            if (sibSpecs) {
              motorSpecs = sibSpecs;
              motorNodeId = sib.id;
              break;
            }
          }
        }
      }
    }

    // Build representative configuration sweep across active joints to capture retracted vs outstretched arm poses
    const childActiveControls = solvedNominal.activeControls.filter(
      (c) => c.path !== sNode.path && subtreeSet.has(c.path),
    );
    const selfRange = sNode.joint.range;
    const sweepOverrides: Array<Record<string, number>> = [
      { ...(commands ?? {}), [sNode.path]: 0 },
      { ...(commands ?? {}), [sNode.path]: selfRange[0] },
      { ...(commands ?? {}), [sNode.path]: selfRange[1] },
    ];
    if (childActiveControls.length > 0) {
      const allZero: Record<string, number> = { ...(commands ?? {}), [sNode.path]: 0 };
      const allMin: Record<string, number> = { ...(commands ?? {}), [sNode.path]: 0 };
      const allMax: Record<string, number> = { ...(commands ?? {}), [sNode.path]: 0 };
      const midSpan: Record<string, number> = { ...(commands ?? {}), [sNode.path]: (selfRange[0] + selfRange[1]) * 0.5 };
      for (const ch of childActiveControls) {
        allZero[ch.path] = 0;
        allMin[ch.path] = ch.joint.range[0];
        allMax[ch.path] = ch.joint.range[1];
        midSpan[ch.path] = (ch.joint.range[0] + ch.joint.range[1]) * 0.5;
      }
      sweepOverrides.push(allZero, allMin, allMax, midSpan);
    }

    const nominalRot = new Quaternion().setFromRotationMatrix(sNode.assembledMatrix);
    const localAxis = new Vector3(sNode.joint.axis[0], sNode.joint.axis[1], sNode.joint.axis[2]).normalize();
    const worldAxisVec = localAxis.clone().applyQuaternion(nominalRot).normalize();
    const worldOriginMm: [number, number, number] = [
      Number(sNode.assembledPosMm[0].toFixed(2)),
      Number(sNode.assembledPosMm[1].toFixed(2)),
      Number(sNode.assembledPosMm[2].toFixed(2)),
    ];

    if (sNode.joint.type === "slide") {
      const leadM = (screwLeadMmPerRev ?? 8) * 0.001;
      const mPerRad = leadM / (2 * Math.PI);
      const reflectedJ = carriedMassKg * mPerRad * mPerRad;
      // Axial gravity component F_g = m * |g · axis_world|
      const axialGravityN = Math.abs(carriedMassKg * gravityVecM.dot(worldAxisVec));
      const gravityTorqueNm = axialGravityN * mPerRad;
      const verticalAlignment = Math.abs(worldAxisVec.z);
      const requiresHoldingBrake = verticalAlignment > 0.35 && carriedMassKg >= 0.4;
      // Peak accel sizing basis: 1.5 m/s^2 + axial gravity
      const sizingForceN = axialGravityN + carriedMassKg * 1.5;
      const sizingTorqueNm = sizingForceN * mPerRad;

      const currentInertiaRatio = motorSpecs
        ? Number((reflectedJ / Math.max(1e-12, motorSpecs.rotorInertiaKgM2)).toFixed(2))
        : null;

      joints.push({
        nodeId: sNode.path,
        label: sNode.label,
        jointType: "slide",
        jointMode,
        worldAxis: [
          Number(worldAxisVec.x.toFixed(4)),
          Number(worldAxisVec.y.toFixed(4)),
          Number(worldAxisVec.z.toFixed(4)),
        ],
        worldOriginMm,
        range: sNode.joint.range,
        unit: "mm",
        carriedNodeIds: subtreePaths,
        carriedMassKg: reportedMassKg,
        coupledScrewNodeId,
        screwLeadMmPerRev,
        minReflectedInertiaKgM2: reflectedJ,
        maxReflectedInertiaKgM2: reflectedJ,
        maxGravityForceN: Number(axialGravityN.toFixed(2)),
        maxGravityTorqueNm: Number(gravityTorqueNm.toFixed(4)),
        requiresHoldingBrake,
        currentMotorNodeId: motorNodeId,
        currentMotorLabel: motorSpecs?.label ?? null,
        currentInertiaRatio,
        recommendation: selectOptimalMotorRecommendation("slide", reflectedJ, sizingTorqueNm),
      });
    } else {
      let minJ = Infinity;
      let maxJ = 0;
      let maxGravTorqueNm = 0;

      for (const ov of sweepOverrides) {
        const sampleSolve = solveArticulatedAssembly(ws, assembly, { commandOverrides: ov });
        const byPath = new Map(sampleSolve.nodes.map((n) => [n.path, n]));
        const jointPose = byPath.get(sNode.path);
        if (!jointPose) continue;

        const jRot = new Quaternion().setFromRotationMatrix(jointPose.assembledMatrix);
        const jAxisWorld = localAxis.clone().applyQuaternion(jRot).normalize();
        const jOriginM = new Vector3().setFromMatrixPosition(jointPose.assembledMatrix).multiplyScalar(0.001);

        let configJ = 0;
        const totalGravityMoment = new Vector3();

        for (const subPath of subtreePaths) {
          const subNode = byPath.get(subPath);
          if (!subNode) continue;
          const m = massByPath.get(subPath) ?? 0;
          const subPkg = subNode.pkg ?? pkgByKey.get(subNode.packageKey);
          const cut = cuts.get(subPath);
          const subPosM = new Vector3().fromArray(cut?.centerMm ?? [0, 0, 0]).applyMatrix4(subNode.assembledMatrix).multiplyScalar(0.001);
          const subRot = new Quaternion().setFromRotationMatrix(subNode.assembledMatrix);

          // Vector from joint axis origin to body COM in meters
          const rVec = subPosM.clone().sub(jOriginM);
          // Perpendicular distance squared to joint axis: |r - (r·a)a|^2
          const proj = rVec.dot(jAxisWorld);
          const perpSq = Math.max(0, rVec.lengthSq() - proj * proj);

          // Intrinsic rotational inertia about joint axis expressed in body-local coordinates
          const axisInBodyLocal = jAxisWorld.clone().applyQuaternion(subRot.clone().invert()).normalize();
          const iIntrinsic = primitiveLocalRotationalInertiaKgM2(subPkg?.primitive, m, axisInBodyLocal, cut?.inertiaKgM2);

          configJ += iIntrinsic + m * perpSq;

          // Gravity torque contribution: r × (m * g)
          const fGrav = gravityVecM.clone().multiplyScalar(m);
          totalGravityMoment.add(new Vector3().crossVectors(rVec, fGrav));
        }

        const axisGravTorque = Math.abs(totalGravityMoment.dot(jAxisWorld));
        if (configJ < minJ) minJ = configJ;
        if (configJ > maxJ) maxJ = configJ;
        if (axisGravTorque > maxGravTorqueNm) maxGravTorqueNm = axisGravTorque;
      }

      if (!Number.isFinite(minJ)) minJ = maxJ;
      // Sizing torque: worst-case gravity torque + 6 rad/s^2 dynamic angular accel
      const sizingTorqueNm = maxGravTorqueNm + maxJ * 6.0;
      const requiresHoldingBrake = maxGravTorqueNm >= 0.08;
      const currentInertiaRatio = motorSpecs
        ? Number((maxJ / Math.max(1e-12, motorSpecs.rotorInertiaKgM2)).toFixed(2))
        : null;

      joints.push({
        nodeId: sNode.path,
        label: sNode.label,
        jointType: "hinge",
        jointMode,
        worldAxis: [
          Number(worldAxisVec.x.toFixed(4)),
          Number(worldAxisVec.y.toFixed(4)),
          Number(worldAxisVec.z.toFixed(4)),
        ],
        worldOriginMm,
        range: sNode.joint.range,
        unit: "deg",
        carriedNodeIds: subtreePaths,
        carriedMassKg: reportedMassKg,
        coupledScrewNodeId: null,
        screwLeadMmPerRev: null,
        minReflectedInertiaKgM2: minJ,
        maxReflectedInertiaKgM2: maxJ,
        maxGravityForceN: 0,
        maxGravityTorqueNm: Number(maxGravTorqueNm.toFixed(4)),
        requiresHoldingBrake,
        currentMotorNodeId: motorNodeId,
        currentMotorLabel: motorSpecs?.label ?? null,
        currentInertiaRatio,
        recommendation: selectOptimalMotorRecommendation("hinge", maxJ, sizingTorqueNm),
      });
    }
  }

  const interferences = detectAssemblyInterferences(ws, assembly, commands);
  return {
    totalMassKg: cuts.size ? totalMassKg : Number(totalMassKg.toFixed(3)),
    ...(cuts.size && { machinedNodePaths: [...cuts.keys()] }),
    comMm,
    joints,
    interferences,
  };
}

function sanitizeIdent(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]+/g, "_").replace(/^([0-9])/, "_$1");
  return cleaned || "machine";
}

/**
 * Exports a standalone C++20 kinematic & dynamic envelope header directly from a 3D
 * `MechanicalAssembly` for consumption by external C++ PLCopen Part 4 or 5-axis CNC RTCP kernels.
 */
export function formatAssemblyKinematicsCppHeader(
  assembly: MechanicalAssembly,
  analysis: AssemblyEngineeringAnalysis,
): string {
  const ns = `omg_kinematics_${sanitizeIdent(assembly.id).toLowerCase()}`;
  const entries = analysis.joints
    .map(
      (j, idx) => `    JointEnvelopeSpec{
        .joint_index = ${idx}u,
        .node_id = "${j.nodeId}",
        .is_prismatic = ${j.jointType === "slide" ? "true" : "false"},
        .world_origin_mm = {${j.worldOriginMm[0].toFixed(3)}, ${j.worldOriginMm[1].toFixed(3)}, ${j.worldOriginMm[2].toFixed(3)}},
        .world_axis = {${j.worldAxis[0].toFixed(5)}, ${j.worldAxis[1].toFixed(5)}, ${j.worldAxis[2].toFixed(5)}},
        .range_min = ${j.range[0].toFixed(3)},
        .range_max = ${j.range[1].toFixed(3)},
        .carried_mass_kg = ${j.carriedMassKg.toFixed(4)},
        .lead_mm_per_rev = ${(j.screwLeadMmPerRev ?? 0).toFixed(3)},
        .j_load_min_kg_m2 = ${j.minReflectedInertiaKgM2.toExponential(6)},
        .j_load_max_kg_m2 = ${j.maxReflectedInertiaKgM2.toExponential(6)},
        .max_gravity_torque_nm = ${j.maxGravityTorqueNm.toFixed(5)},
        .requires_holding_brake = ${j.requiresHoldingBrake ? "true" : "false"},
        .recommended_gear_ratio = ${j.recommendation.recommendedGearRatio}u,
    }`,
    )
    .join(",\n");

  return `// Auto-generated 3D Assembly Kinematics & Dynamic Load Envelope
// Machine: ${assembly.name} (${assembly.id}) · Total Mass: ${analysis.totalMassKg.toFixed(3)} kg
#pragma once

#include <array>
#include <cstdint>

namespace ${ns} {

struct JointEnvelopeSpec {
    uint16_t    joint_index;
    const char* node_id;
    bool        is_prismatic;
    double      world_origin_mm[3];
    double      world_axis[3];
    double      range_min;
    double      range_max;
    double      carried_mass_kg;
    double      lead_mm_per_rev;
    double      j_load_min_kg_m2;
    double      j_load_max_kg_m2;
    double      max_gravity_torque_nm;
    bool        requires_holding_brake;
    uint16_t    recommended_gear_ratio;
};

inline constexpr double   kTotalMachineMassKg = ${analysis.totalMassKg.toFixed(4)};
inline constexpr uint16_t kActiveJointCount = ${analysis.joints.length}u;

inline constexpr std::array<JointEnvelopeSpec, ${analysis.joints.length}> kJointEnvelopes = {{
${entries}
}};

} // namespace ${ns}
`;
}
