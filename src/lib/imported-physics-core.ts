import type { MainModule, MjData, MjModel } from "@mujoco/mujoco";
import {
  createEnergyRuntimeState,
  decodeEnergyTopologyFromNumerics,
  estimateEnergyStepInputFromPhysics,
  readEnergySnapshot,
  resetEnergyRuntimeState,
  stepEnergyRuntime,
  type EnergyRuntimeState,
  type EnergyStepSnapshot,
} from "@contracts/energy-ports";
import {
  controlSequenceIssue,
  IMPORTED_PHYSICS_LIMITS,
  type ClosedLoopStabilizerConfig,
  type ImportedContactForce,
  type ImportedInitialPose,
  type ImportedLiveResetOptions,
  type ImportedLiveStepOptions,
  type ImportedModelInfo,
  type ImportedRange,
  type ImportedRunSettings,
  type ImportedSample,
  type ImportedVector,
} from "@contracts/imported-physics";
import {
  createPidRuntimeState,
  extractKinematicsObservation,
  resetPidRuntimeState,
  stepControlWiring,
  type LoopLiveTelemetry,
  type MountedSensorCapabilities,
  type SensorChannelCapability,
  type SensorMetric,
  type SensorObservation,
} from "@contracts/sensor-control";
import { importedGeometry, vector } from "./imported-physics-geometry";

function compiledName(mj: MainModule, model: MjModel, type: number, address: number, id: number, fallback: string) {
  return address >= 0 && model.names[address] ? mj.mj_id2name(model, type, id) : `${fallback} ${id}`;
}

function range(limited: ArrayLike<number>, values: ArrayLike<number>, id: number): ImportedRange {
  return limited[id] ? [values[2 * id], values[2 * id + 1]] : null;
}

function clampVal(v: number, bounds: ImportedRange): number {
  if (!bounds) return v;
  return Math.max(bounds[0], Math.min(bounds[1], v));
}

function jointInfo(mj: MainModule, m: MjModel) {
  const joints: ImportedModelInfo["joints"] = [], positions: ImportedModelInfo["positions"] = [], velocities: ImportedModelInfo["velocities"] = [];
  const kinds = ["free", "ball", "slide", "hinge"] as const;
  for (let i = 0; i < m.njnt; i++) {
    const kind = kinds[m.jnt_type[i] as number];
    const name = compiledName(mj, m, mj.mjtObj.mjOBJ_JOINT.value, m.name_jntadr[i], i, "关节");
    joints.push({ name, kind, range: range(m.jnt_limited, m.jnt_range, i) });
    const pos = m.jnt_qposadr[i], vel = m.jnt_dofadr[i];
    if (kind === "hinge" || kind === "slide") {
      positions[pos] = { name, unit: kind === "hinge" ? "rad" : "m" };
      velocities[vel] = { name, unit: kind === "hinge" ? "rad/s" : "m/s" };
    } else {
      const translation = kind === "free" ? 3 : 0;
      if (translation) ["X", "Y", "Z"].forEach((axis, j) => {
        positions[pos + j] = { name: `${name} · ${axis}`, unit: "m" };
        velocities[vel + j] = { name: `${name} · ${axis}`, unit: "m/s" };
      });
      ["w", "x", "y", "z"].forEach((axis, j) => { positions[pos + translation + j] = { name: `${name} · q${axis}`, unit: "1" }; });
      ["X", "Y", "Z"].forEach((axis, j) => { velocities[vel + translation + j] = { name: `${name} · ω${axis}`, unit: "rad/s" }; });
    }
  }
  return { joints, positions, velocities };
}

function controlUnit(mj: MainModule, m: MjModel, i: number): string {
  if (m.actuator_trntype[i] === mj.mjtTrn.mjTRN_SITE.value) return "N";
  const joint = m.actuator_trnid[2 * i];
  if (m.actuator_trntype[i] !== mj.mjtTrn.mjTRN_JOINT.value || joint < 0 || m.actuator_gear[6 * i] !== 1 ||
    m.actuator_gaintype[i] !== mj.mjtGain.mjGAIN_FIXED.value || m.actuator_biastype[i] !== mj.mjtBias.mjBIAS_AFFINE.value ||
    m.actuator_dyntype[i] !== mj.mjtDyn.mjDYN_NONE.value) return "原生 ctrl";
  const kind = m.jnt_type[joint];
  if (kind !== mj.mjtJoint.mjJNT_HINGE.value && kind !== mj.mjtJoint.mjJNT_SLIDE.value) return "原生 ctrl";
  const length = kind === mj.mjtJoint.mjJNT_HINGE.value ? "rad" : "m";
  const k = m.actuator_gainprm[10 * i], bias = m.actuator_biasprm;
  if (k <= 0 || bias[10 * i] !== 0) return "原生 ctrl";
  if (bias[10 * i + 1] === -k && bias[10 * i + 2] <= 0) return length;
  if (bias[10 * i + 1] === 0 && bias[10 * i + 2] === -k) return length + "/s";
  return "原生 ctrl";
}

function observe(d: MjData, point: { kind: "body" | "site"; index: number }) {
  return vector(point.kind === "body" ? d.xpos : d.site_xpos, 3 * point.index);
}

interface MotorCouplingBinding {
  readonly kindCode: number;
  readonly siteId: number;
  readonly bodyId: number;
  readonly jointId: number;
  readonly dofAdr: number;
  readonly maxForceN: number;
  readonly ratedOmega: number;
  readonly dragArmM: number;
}

interface TankBodyBinding {
  readonly bodyId: number;
  readonly initialMassKg: number;
  readonly dryMassKg: number;
  readonly propellantMassKg: number;
  readonly propellantShare: number;
  readonly initialInertia: readonly [number, number, number];
}

function buildDecodedSensorCapabilities(
  hasImu: boolean,
  hasAltimeter: boolean,
  hasEncoder: boolean,
): MountedSensorCapabilities {
  const mkChan = (
    kind: "imu" | "altimeter" | "encoder",
    online: boolean,
    name: string,
    recBlock: "sensor_imu_6dof" | "sensor_altimeter_lidar" | "sensor_rotary_encoder",
  ): SensorChannelCapability => ({
    kind,
    online,
    hasPhysicalHardware: online,
    source: online ? "mounted_block" : "missing",
    statusLabel: online ? "已装实体传感器" : "未装传感器（盲飞离线）",
    badgeText: online ? `${name} 在线` : `${name}离线 — 请在自由拼装加装传感器`,
    providerNodeIds: [],
    recommendedBlockId: recBlock,
  });
  const availableMetrics: SensorMetric[] = [
    ...(hasImu ? (["pitch_deg", "roll_deg", "yaw_rate_dps"] as const) : []),
    ...(hasAltimeter ? (["altitude_m", "vertical_speed_ms"] as const) : []),
    ...(hasEncoder ? (["forward_speed_ms"] as const) : []),
  ];
  const anyOnline = hasImu || hasAltimeter || hasEncoder;
  return {
    hasImu,
    hasAltimeter,
    hasEncoder,
    virtualBenchSensor: false,
    summaryStatusLabel: anyOnline ? "已装实体传感器" : "未装传感器（盲飞离线）",
    imu: mkChan("imu", hasImu, "IMU", "sensor_imu_6dof"),
    altimeter: mkChan("altimeter", hasAltimeter, "高度计", "sensor_altimeter_lidar"),
    encoder: mkChan("encoder", hasEncoder, "编码器", "sensor_rotary_encoder"),
    availableMetrics,
    mountedSensorNodeIds: [],
  };
}

// 调用方拥有 model，每次批处理运行使用独立的 mjData，实时交互会话按需惰性持有 liveData。
export function createImportedPhysics(mj: MainModule, model: MjModel) {
  const warnings: string[] = [];
  const { geometry, ids } = importedGeometry(mj, model, warnings);
  const { joints, positions, velocities } = jointInfo(mj, model);
  const options = model.opt;
  const dt = options.timestep, gravity = vector(options.gravity, 0);
  options.delete();
  if (!Number.isFinite(dt) || dt <= 0 || dt > IMPORTED_PHYSICS_LIMITS.maxDurationS) throw new Error("模型积分步长超出本地仿真的时间范围。");

  const gMag = Math.hypot(gravity[0], gravity[1], gravity[2]) || 9.81;

  // Identify primary machine root body (first non-arena child of world body 0) and its total subtree mass
  let primaryRootBodyId = model.nbody > 1 ? 1 : 0;
  for (let b = 1; b < model.nbody; b++) {
    if (model.body_parentid[b] === 0) {
      const bName = compiledName(mj, model, mj.mjtObj.mjOBJ_BODY.value, model.name_bodyadr[b], b, "");
      if (!bName.startsWith("payload_") && !bName.startsWith("push_")) {
        primaryRootBodyId = b;
        break;
      }
    }
  }
  const machineBodySet = new Set<number>([primaryRootBodyId]);
  let vehicleMassKg = 0;
  for (let b = 1; b < model.nbody; b++) {
    if (b === primaryRootBodyId || machineBodySet.has(model.body_parentid[b])) {
      machineBodySet.add(b);
      vehicleMassKg += Number(model.body_mass[b] ?? 0);
    }
  }
  if (!(vehicleMassKg > 0)) vehicleMassKg = 1.0;

  const motorCouplings: MotorCouplingBinding[] = [];
  const numericEntries: { name: string; data: number[] }[] = [];
  let decodedCapFlags: [boolean, boolean, boolean] = [false, false, false];

  for (let i = 0; i < model.nnumeric; i++) {
    const adrName = model.name_numericadr[i];
    if (adrName < 0 || !model.names[adrName]) continue;
    const rawName = mj.mj_id2name(model, mj.mjtObj.mjOBJ_NUMERIC.value, i);
    const sz = model.numeric_size[i] ?? 0;
    const dAdr = model.numeric_adr[i] ?? 0;
    const numArr: number[] = [];
    for (let k = 0; k < sz; k++) numArr.push(Number(model.numeric_data[dAdr + k] ?? 0));
    numericEntries.push({ name: rawName, data: numArr });

    if (rawName === "gy_sc_caps" && sz >= 3) {
      decodedCapFlags = [
        Number(numArr[0] ?? 0) >= 0.5,
        Number(numArr[1] ?? 0) >= 0.5,
        Number(numArr[2] ?? 0) >= 0.5,
      ];
      continue;
    }

    if (!rawName.startsWith("gy_mc__")) continue;
    const parts = rawName.split("__");
    if (parts.length !== 4 || sz < 4) continue;
    const siteId = mj.mj_name2id(model, mj.mjtObj.mjOBJ_SITE.value, parts[1]!);
    const bodyId = mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, parts[2]!);
    const jointId = mj.mj_name2id(model, mj.mjtObj.mjOBJ_JOINT.value, parts[3]!);
    if (siteId < 0 || bodyId < 0 || jointId < 0) continue;
    const dofAdr = model.jnt_dofadr[jointId];
    const kindCode = model.numeric_data[dAdr];
    const maxForceN = model.numeric_data[dAdr + 1];
    const ratedOmega = model.numeric_data[dAdr + 2];
    const dragArmM = model.numeric_data[dAdr + 3];
    if (Number.isFinite(maxForceN) && Number.isFinite(ratedOmega) && ratedOmega > 0 && dofAdr >= 0) {
      motorCouplings.push({ kindCode, siteId, bodyId, jointId, dofAdr, maxForceN, ratedOmega, dragArmM });
    }
  }
  const coupledBodyIds = [...new Set(motorCouplings.map((c) => c.bodyId))];

  const decodedEnergyTopology = decodeEnergyTopologyFromNumerics(numericEntries);
  const defaultSensorCapabilities = buildDecodedSensorCapabilities(
    decodedCapFlags[0],
    decodedCapFlags[1],
    decodedCapFlags[2],
  );

  let rootFreeJointId = -1;
  for (let j = 0; j < model.njnt; j++) {
    if (model.jnt_type[j] === mj.mjtJoint.mjJNT_FREE.value && model.jnt_bodyid[j] === primaryRootBodyId) {
      rootFreeJointId = j;
      break;
    }
  }

  const actuatorDofAdrs: number[] = Array.from({ length: model.nu }, (_, i) => {
    if (model.actuator_trntype[i] !== mj.mjtTrn.mjTRN_JOINT.value) return -1;
    const jId = model.actuator_trnid[2 * i] ?? -1;
    return jId >= 0 ? (model.jnt_dofadr[jId] ?? -1) : -1;
  });

  // Snapshot initial wet body_mass & body_inertia for propellant tanks so resets never leak burned mass across runs
  const tankBindings: TankBodyBinding[] = [];
  if (decodedEnergyTopology && decodedEnergyTopology.tankNodes.length > 0) {
    for (const tank of decodedEnergyTopology.tankNodes) {
      const bId = mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, tank.sanitizedBodyName);
      if (bId <= 0) continue;
      const initM = Number(model.body_mass[bId] ?? tank.wetMassKg);
      const initI: [number, number, number] = [
        Number(model.body_inertia[3 * bId] ?? 1e-4),
        Number(model.body_inertia[3 * bId + 1] ?? 1e-4),
        Number(model.body_inertia[3 * bId + 2] ?? 1e-4),
      ];
      const safeDry = Math.min(initM * 0.95, Math.max(0.02, tank.dryMassKg));
      tankBindings.push({
        bodyId: bId,
        initialMassKg: initM,
        dryMassKg: safeDry,
        propellantMassKg: Math.max(0, initM - safeDry),
        propellantShare: tank.propellantShare,
        initialInertia: initI,
      });
    }
  }

  let constScratchData: MjData | null = null;
  function getConstScratch(): MjData {
    if (!constScratchData) constScratchData = new mj.MjData(model);
    return constScratchData;
  }

  function restoreTankWetMasses() {
    if (tankBindings.length === 0) return;
    let changed = false;
    for (const tb of tankBindings) {
      if (Math.abs(Number(model.body_mass[tb.bodyId]) - tb.initialMassKg) > 1e-7) {
        model.body_mass[tb.bodyId] = tb.initialMassKg;
        model.body_inertia[3 * tb.bodyId] = tb.initialInertia[0];
        model.body_inertia[3 * tb.bodyId + 1] = tb.initialInertia[1];
        model.body_inertia[3 * tb.bodyId + 2] = tb.initialInertia[2];
        changed = true;
      }
    }
    if (changed) {
      mj.mj_setConst(model, getConstScratch());
    }
  }

  function updateTankDynamicMasses(propellantRemainingKg: number) {
    if (!decodedEnergyTopology || tankBindings.length === 0) return;
    const burnedTotalKg = Math.max(
      0,
      decodedEnergyTopology.initialPropellantMassKg - propellantRemainingKg,
    );
    let changed = false;
    for (const tb of tankBindings) {
      const targetMass = Math.max(tb.dryMassKg, tb.initialMassKg - burnedTotalKg * tb.propellantShare);
      if (Math.abs(Number(model.body_mass[tb.bodyId]) - targetMass) > 1e-5) {
        const scale = targetMass / Math.max(1e-4, tb.initialMassKg);
        model.body_mass[tb.bodyId] = targetMass;
        model.body_inertia[3 * tb.bodyId] = tb.initialInertia[0] * scale;
        model.body_inertia[3 * tb.bodyId + 1] = tb.initialInertia[1] * scale;
        model.body_inertia[3 * tb.bodyId + 2] = tb.initialInertia[2] * scale;
        changed = true;
      }
    }
    if (changed) {
      mj.mj_setConst(model, getConstScratch());
    }
  }

  const keyframes = new Map<string, number>();
  for (let id = 0; id < model.nkey; id++) {
    const address = model.name_keyadr[id];
    if (address >= 0 && model.names[address]) keyframes.set(mj.mj_id2name(model, mj.mjtObj.mjOBJ_KEY.value, id), id);
  }

  function resetData(data: MjData, keyframe?: string) {
    restoreTankWetMasses();
    if (keyframe === undefined) {
      mj.mj_resetData(model, data);
      return;
    }
    const id = keyframes.get(keyframe);
    if (id === undefined) throw new Error(`模型中找不到初始关键帧“${keyframe}”。`);
    mj.mj_resetDataKeyframe(model, data, id);
    data.time = 0;
  }

  const targets: { id: string; name: string; kind: "body" | "site"; index: number }[] = [];
  for (let i = 0; i < model.nsite; i++) targets.push({ id: `site:${i}`, kind: "site", index: i,
    name: compiledName(mj, model, mj.mjtObj.mjOBJ_SITE.value, model.name_siteadr[i], i, "标记点") });
  for (let k = 1; k <= model.nbody; k++) {
    const i = k % model.nbody;
    targets.push({ id: `body:${i}`, kind: "body", index: i,
      name: compiledName(mj, model, mj.mjtObj.mjOBJ_BODY.value, model.name_bodyadr[i], i, "刚体") });
  }

  const isPyramidal = mj.mj_isPyramidal(model) !== 0;

  function extractContacts(d: MjData): ImportedContactForce[] {
    const count = Math.min(d.ncon ?? 0, 24);
    if (count <= 0) return [];
    const efcForce: Float64Array = d.efc_force;
    const list: ImportedContactForce[] = [];
    for (let i = 0; i < count; i++) {
      const con = d.contact.get(i);
      if (!con) continue;
      try {
        const adr = con.efc_address;
        const dim = con.dim;
        if (adr < 0) continue;

        const fric = con.friction as Float64Array;
        const mu1 = Math.max(0.05, Number(fric[0] ?? con.mu ?? 0.8));
        const mu2 = Math.max(0.05, Number(fric[1] ?? con.mu ?? 0.8));

        let fn = 0;
        let ft1 = 0;
        let ft2 = 0;
        if (dim === 1 || !isPyramidal) {
          fn = Number(efcForce[adr] ?? 0);
          ft1 = dim >= 3 ? Number(efcForce[adr + 1] ?? 0) : 0;
          ft2 = dim >= 3 ? Number(efcForce[adr + 2] ?? 0) : 0;
        } else {
          const edges = 2 * (dim - 1);
          for (let e = 0; e < edges; e++) {
            fn += Number(efcForce[adr + e] ?? 0);
          }
          if (dim >= 3) {
            ft1 = mu1 * (Number(efcForce[adr] ?? 0) - Number(efcForce[adr + 1] ?? 0));
            ft2 = mu2 * (Number(efcForce[adr + 2] ?? 0) - Number(efcForce[adr + 3] ?? 0));
          }
        }

        const normalAbs = Math.abs(fn);
        const tangentMag = Math.hypot(ft1, ft2);
        if (normalAbs + tangentMag < 0.02) continue;

        const fr = con.frame as Float64Array;
        const pos = con.pos as Float64Array;
        const fx = fn * fr[0]! + ft1 * fr[3]! + ft2 * fr[6]!;
        const fy = fn * fr[1]! + ft1 * fr[4]! + ft2 * fr[7]!;
        const fz = fn * fr[2]! + ft1 * fr[5]! + ft2 * fr[8]!;
        const frictionRatio = Math.min(1.5, tangentMag / Math.max(1e-5, mu1 * normalAbs));

        list.push({
          posM: [pos[0]!, pos[1]!, pos[2]!],
          forceWorldN: [fx, fy, fz],
          normalForceN: normalAbs,
          tangentForceN: tangentMag,
          frictionRatio: Number(frictionRatio.toFixed(3)),
          slipping: frictionRatio >= 0.92 && tangentMag > 0.08,
        });
      } finally {
        con.delete();
      }
    }
    return list;
  }

  function readRootZ(d: MjData): number {
    if (rootFreeJointId >= 0) {
      const pAdr = model.jnt_qposadr[rootFreeJointId] ?? 0;
      return Number((d.qpos as Float64Array)[pAdr + 2] ?? 0);
    }
    if (primaryRootBodyId > 0) {
      return Number((d.xpos as Float64Array)[3 * primaryRootBodyId + 2] ?? 0);
    }
    return 0;
  }

  function computeObservation(d: MjData, baseAltM: number): SensorObservation {
    if (rootFreeJointId >= 0) {
      const pAdr = model.jnt_qposadr[rootFreeJointId] ?? 0;
      const vAdr = model.jnt_dofadr[rootFreeJointId] ?? 0;
      const qpos = d.qpos as Float64Array;
      const qvel = d.qvel as Float64Array;
      return extractKinematicsObservation(
        [qpos[pAdr + 3] ?? 1, qpos[pAdr + 4] ?? 0, qpos[pAdr + 5] ?? 0, qpos[pAdr + 6] ?? 0],
        [qpos[pAdr] ?? 0, qpos[pAdr + 1] ?? 0, qpos[pAdr + 2] ?? 0],
        [qvel[vAdr] ?? 0, qvel[vAdr + 1] ?? 0, qvel[vAdr + 2] ?? 0],
        [qvel[vAdr + 3] ?? 0, qvel[vAdr + 4] ?? 0, qvel[vAdr + 5] ?? 0],
        baseAltM,
      );
    }
    const b = primaryRootBodyId;
    const xpos = d.xpos as Float64Array;
    const xquat = d.xquat as Float64Array;
    return extractKinematicsObservation(
      [xquat[4 * b] ?? 1, xquat[4 * b + 1] ?? 0, xquat[4 * b + 2] ?? 0, xquat[4 * b + 3] ?? 0],
      [xpos[3 * b] ?? 0, xpos[3 * b + 1] ?? 0, xpos[3 * b + 2] ?? 0],
      [0, 0, 0],
      [0, 0, 0],
      baseAltM,
    );
  }

  function readSample(
    d: MjData,
    point: typeof targets[number],
    reference?: typeof targets[number],
    withContacts = false,
    extra?: {
      energy?: EnergyStepSnapshot;
      baseAltM?: number;
      controlTelemetry?: readonly LoopLiveTelemetry[];
    },
  ): ImportedSample {
    mj.mj_kinematics(model, d);
    const p: Float64Array = d.geom_xpos, q: Float64Array = d.geom_xquat, poses = new Float32Array(7 * ids.length);
    ids.forEach((id, i) => {
      const a = 3 * id, b = 4 * id, off = 7 * i;
      poses.set([p[a], p[a + 1], p[a + 2], q[b + 1], q[b + 2], q[b + 3], q[b]], off);
    });
    const qpos = Array.from(d.qpos as Float64Array), qvel = Array.from(d.qvel as Float64Array), pointM = observe(d, point);
    if (!qpos.every(Number.isFinite) || !qvel.every(Number.isFinite) || !pointM.every(Number.isFinite) || !poses.every(Number.isFinite)) {
      throw new Error("积分产生了超出数值范围的反馈。");
    }
    const actuatorForces = model.nu > 0 ? Array.from(d.actuator_force as Float64Array) : undefined;
    const sensorObservation = computeObservation(d, extra?.baseAltM ?? defaultInitialRootZ);
    const sample: ImportedSample = {
      timeS: d.time,
      qpos,
      qvel,
      pointM,
      geomPoses: poses,
      ...(actuatorForces && { actuatorForces }),
      ...(withContacts && { contacts: extractContacts(d) }),
      ...(extra?.energy ? { energy: extra.energy } : {}),
      ...(extra?.controlTelemetry ? { controlTelemetry: extra.controlTelemetry } : {}),
      sensorObservation,
    };
    if (reference) {
      sample.referenceM = observe(d, reference);
      if (!sample.referenceM.every(Number.isFinite)) throw new Error("参考点坐标超出数值范围。");
    }
    return sample;
  }

  let defaultInitialRootZ = 0;
  let info: ImportedModelInfo;
  const start = new mj.MjData(model);
  try {
    resetData(start);
    mj.mj_forward(model, start);
    defaultInitialRootZ = readRootZ(start);
    const initEnergy = decodedEnergyTopology
      ? readEnergySnapshot(createEnergyRuntimeState(decodedEnergyTopology))
      : undefined;
    const initial = readSample(start, targets[0], undefined, true, {
      energy: initEnergy,
      baseAltM: defaultInitialRootZ,
    });
    const actuators = Array.from({ length: model.nu }, (_, i) => {
      const limits = range(model.actuator_ctrllimited, model.actuator_ctrlrange, i), initialCtrl: number = start.ctrl[i];
      return {
        name: compiledName(mj, model, mj.mjtObj.mjOBJ_ACTUATOR.value, model.name_actuatoradr[i], i, "执行器"),
        range: limits, initial: limits ? Math.max(limits[0], Math.min(limits[1], initialCtrl)) : initialCtrl, unit: controlUnit(mj, model, i),
      };
    });
    info = { timestepS: dt, gravity, joints, actuators, positions, velocities, geometry, warnings, initial, keyframes: [...keyframes.keys()],
      points: targets.map(({ id, name, kind, index }) => ({ id, name, kind, initialM: observe(start, { kind, index }) })) };
  } finally { start.delete(); }

  const actuatorUnits = info.actuators.map((a) => a.unit);
  const actuatorRanges = info.actuators.map((a) => a.range);

  function applyEnergyControlScales(data: MjData, snap: EnergyStepSnapshot | undefined) {
    if (!snap) return;
    const thrustScale = snap.effectiveThrustScale;
    const torqueScale = snap.effectiveTorqueScale;
    if (thrustScale === 1 && torqueScale === 1) return;
    const ctrl = data.ctrl as Float64Array;
    for (let i = 0; i < ctrl.length; i++) {
      ctrl[i] = (ctrl[i] ?? 0) * (actuatorUnits[i] === "N" ? thrustScale : torqueScale);
    }
  }

  function advanceEnergyFromData(
    data: MjData,
    energyState: EnergyRuntimeState | null,
    coupledPumpThrustN: number,
    coupledAeroThrustN: number,
  ): EnergyStepSnapshot | undefined {
    if (!energyState) return undefined;
    const actForces = model.nu > 0 ? Array.from(data.actuator_force as Float64Array) : [];
    const qvel = data.qvel as Float64Array;
    const actVels = actuatorDofAdrs.map((adr) => (adr >= 0 ? Number(qvel[adr] ?? 0) : 0));
    let peakConstraintN = 0;
    if ((data.ncon ?? 0) > 0) {
      const efc = data.efc_force as Float64Array;
      const scanLen = Math.min(24, efc.length);
      for (let i = 0; i < scanLen; i++) {
        const f = Math.abs(Number(efc[i] ?? 0));
        if (f > peakConstraintN) peakConstraintN = f;
      }
    }
    const stepInput = estimateEnergyStepInputFromPhysics({
      dtS: dt,
      actuatorForces: actForces,
      actuatorVelocities: actVels,
      actuatorUnits,
      coupledPumpThrustN,
      coupledAeroThrustN,
      peakContactForceN: peakConstraintN,
    });
    const snap = stepEnergyRuntime(energyState, stepInput);
    updateTankDynamicMasses(snap.propellantRemainingKg);
    return snap;
  }

  function applyMotorCouplingsAndPerturb(
    data: MjData,
    perturbForceWorldN?: ImportedVector,
    thrustScale = 1,
    torqueScale = 1,
  ): { coupledPumpThrustN: number; coupledAeroThrustN: number } {
    const hasCouplings = motorCouplings.length > 0;
    const hasPerturb = Boolean(
      perturbForceWorldN &&
        (Math.abs(perturbForceWorldN[0]) > 1e-6 ||
          Math.abs(perturbForceWorldN[1]) > 1e-6 ||
          Math.abs(perturbForceWorldN[2]) > 1e-6),
    );
    let freeSpeedMS = 0;
    let freeVx = 0;
    let freeVy = 0;
    let freeVz = 0;
    let freeAngSpeed = 0;
    if (rootFreeJointId >= 0) {
      const vAdr = model.jnt_dofadr[rootFreeJointId] ?? 0;
      const qvel = data.qvel as Float64Array;
      freeVx = Number(qvel[vAdr] ?? 0);
      freeVy = Number(qvel[vAdr + 1] ?? 0);
      freeVz = Number(qvel[vAdr + 2] ?? 0);
      freeSpeedMS = Math.hypot(freeVx, freeVy, freeVz);
      freeAngSpeed = Math.hypot(
        Number(qvel[vAdr + 3] ?? 0),
        Number(qvel[vAdr + 4] ?? 0),
        Number(qvel[vAdr + 5] ?? 0),
      );
    }
    const hasHighSpeedAeroDrag = freeSpeedMS > 10 || freeAngSpeed > 18;
    if (!hasCouplings && !hasPerturb && !hasHighSpeedAeroDrag) {
      return { coupledPumpThrustN: 0, coupledAeroThrustN: 0 };
    }

    mj.mj_kinematics(model, data);
    mj.mj_comPos(model, data);
    mj.mj_comVel(model, data);
    const xfrc: Float64Array = data.xfrc_applied;

    for (const bId of coupledBodyIds) {
      const off = 6 * bId;
      xfrc[off] = 0; xfrc[off + 1] = 0; xfrc[off + 2] = 0;
      xfrc[off + 3] = 0; xfrc[off + 4] = 0; xfrc[off + 5] = 0;
    }
    if (primaryRootBodyId > 0) {
      const rOff = 6 * primaryRootBodyId;
      if (!coupledBodyIds.includes(primaryRootBodyId)) {
        xfrc[rOff] = 0; xfrc[rOff + 1] = 0; xfrc[rOff + 2] = 0;
        xfrc[rOff + 3] = 0; xfrc[rOff + 4] = 0; xfrc[rOff + 5] = 0;
      }
      if (hasPerturb && perturbForceWorldN) {
        const [pfx, pfy, pfz] = perturbForceWorldN;
        xfrc[rOff] += pfx;
        xfrc[rOff + 1] += pfy;
        xfrc[rOff + 2] += pfz;
        // Aerodynamic center of pressure sits ~0.10 m above root COM: r × F = (0, 0, 0.10) × (pfx, pfy, pfz)
        xfrc[rOff + 3] += -0.10 * pfy;
        xfrc[rOff + 4] += 0.10 * pfx;
      }
      if (hasHighSpeedAeroDrag) {
        if (freeSpeedMS > 10) {
          const excess = freeSpeedMS - 10;
          const dragMag = Math.min(240, 0.14 * excess * excess);
          const invV = 1 / freeSpeedMS;
          xfrc[rOff] -= dragMag * freeVx * invV;
          xfrc[rOff + 1] -= dragMag * freeVy * invV;
          xfrc[rOff + 2] -= dragMag * freeVz * invV;
        }
        if (freeAngSpeed > 18) {
          const cvel = data.cvel as Float64Array;
          const wxW = Number(cvel[rOff] ?? 0);
          const wyW = Number(cvel[rOff + 1] ?? 0);
          const wzW = Number(cvel[rOff + 2] ?? 0);
          const wMag = Math.hypot(wxW, wyW, wzW);
          if (wMag > 1e-4) {
            const dampTorque = Math.min(8, 0.03 * (freeAngSpeed - 18));
            xfrc[rOff + 3] -= dampTorque * (wxW / wMag);
            xfrc[rOff + 4] -= dampTorque * (wyW / wMag);
            xfrc[rOff + 5] -= dampTorque * (wzW / wMag);
          }
        }
      }
    }

    if (!hasCouplings) return { coupledPumpThrustN: 0, coupledAeroThrustN: 0 };

    const siteXmat: Float64Array = data.site_xmat;
    const siteXpos: Float64Array = data.site_xpos;
    const xipos: Float64Array = data.xipos;
    const cvel: Float64Array = data.cvel;
    const qvel: Float64Array = data.qvel;

    let coupledPumpThrustN = 0;
    let coupledAeroThrustN = 0;

    for (const mc of motorCouplings) {
      const mOff = 9 * mc.siteId;
      const dx = siteXmat[mOff + 2]!;
      const dy = siteXmat[mOff + 5]!;
      const dz = siteXmat[mOff + 8]!;
      const cOff = 6 * mc.bodyId;
      const omega =
        mc.kindCode === 2
          ? cvel[cOff]! * dx + cvel[cOff + 1]! * dy + cvel[cOff + 2]! * dz
          : (qvel[mc.dofAdr] ?? 0);
      const ratio = Math.abs(omega) / mc.ratedOmega;
      const scale = mc.kindCode === 2 ? Math.min(1.25, ratio * ratio) : Math.min(1.25, ratio);
      const energyGate = mc.kindCode === 2 ? torqueScale : thrustScale;
      const thrustN = mc.maxForceN * scale * Math.max(0, energyGate);
      if (mc.kindCode === 2) coupledAeroThrustN += thrustN;
      else coupledPumpThrustN += thrustN;
      if (thrustN <= 1e-6) continue;
      const fx = thrustN * dx;
      const fy = thrustN * dy;
      const fz = thrustN * dz;
      const sOff = 3 * mc.siteId;
      const bComOff = 3 * mc.bodyId;
      const rx = siteXpos[sOff]! - xipos[bComOff]!;
      const ry = siteXpos[sOff + 1]! - xipos[bComOff + 1]!;
      const rz = siteXpos[sOff + 2]! - xipos[bComOff + 2]!;
      const dragSign = Math.abs(omega) > 1e-5 ? -Math.sign(omega) : 0;
      const dragMag = dragSign * mc.dragArmM * thrustN;
      const fOff = 6 * mc.bodyId;
      xfrc[fOff] += fx;
      xfrc[fOff + 1] += fy;
      xfrc[fOff + 2] += fz;
      xfrc[fOff + 3] += ry * fz - rz * fy + dragMag * dx;
      xfrc[fOff + 4] += rz * fx - rx * fz + dragMag * dy;
      xfrc[fOff + 5] += rx * fy - ry * fx + dragMag * dz;
    }

    return { coupledPumpThrustN, coupledAeroThrustN };
  }

  /**
   * Coordinate-free IMU Attitude + Altitude Hold & Rover Speed Cruise Closed-Loop Controller.
   * Projects 3D restoring attitude torque onto any TVC gimbal hinge axis automatically.
   */
  function applyClosedLoopStabilizer(
    data: MjData,
    baseControls: readonly number[],
    stabilizer: ClosedLoopStabilizerConfig | undefined,
    state: { altIntegral: number; speedIntegral: number },
    massDeltaKg = 0,
  ) {
    const ctrl: Float64Array = data.ctrl;
    if (!stabilizer || stabilizer.mode === "off" || primaryRootBodyId <= 0) {
      for (let i = 0; i < ctrl.length; i++) {
        ctrl[i] = clampVal(baseControls[i] ?? 0, info.actuators[i]?.range ?? null);
      }
      return;
    }

    mj.mj_kinematics(model, data);
    mj.mj_comPos(model, data);
    mj.mj_comVel(model, data);

    if (stabilizer.mode === "cruise_speed") {
      const targetV = stabilizer.targetSpeedMS ?? 0.35;
      const cvel: Float64Array = data.cvel;
      const rOff = 6 * primaryRootBodyId;
      // cvel = [wx, wy, wz, vx, vy, vz] in world frame
      const vx = cvel[rOff + 3]!;
      const errV = targetV - vx;
      state.speedIntegral = Math.max(-4, Math.min(4, state.speedIntegral + errV * dt));
      const wheelOmegaCmd = 7.5 * targetV + 14.0 * errV + 6.0 * state.speedIntegral;

      for (let i = 0; i < ctrl.length; i++) {
        const act = info.actuators[i]!;
        if (act.unit === "rad/s") {
          ctrl[i] = clampVal(wheelOmegaCmd, act.range);
        } else {
          ctrl[i] = clampVal(baseControls[i] ?? 0, act.range);
        }
      }
      return;
    }

    // Mode: "attitude_hover" (IMU Quaternion/Gyro PD + Altitude Hold PID)
    const xmat: Float64Array = data.xmat;
    const mOff = 9 * primaryRootBodyId;
    // Root body local +Z axis in world frame
    const ux = xmat[mOff + 2]!;
    const uy = xmat[mOff + 5]!;
    const uz = xmat[mOff + 8]!;

    const subtreeCom: Float64Array = data.subtree_com;
    const comX = subtreeCom[3 * primaryRootBodyId]!;
    const comY = subtreeCom[3 * primaryRootBodyId + 1]!;
    const comZ = subtreeCom[3 * primaryRootBodyId + 2]!;

    const cvel: Float64Array = data.cvel;
    const rOff = 6 * primaryRootBodyId;
    const wx = cvel[rOff]!;
    const wy = cvel[rOff + 1]!;
    const vz = cvel[rOff + 5]!;

    // Pure vertical attitude stabilization (u_desired = world +Z)
    const dux = 0;
    const duy = 0;
    const duz = 1;

    // Restoring rotation error e_rot = u_body × u_desired
    const ex = uy * duz - uz * duy;
    const ey = uz * dux - ux * duz;
    const ez = ux * duy - uy * dux;

    // Desired angular restoring command
    const kpAtt = 3.2;
    const kdAtt = 0.92;
    const tauDesX = kpAtt * ex - kdAtt * wx;
    const tauDesY = kpAtt * ey - kdAtt * wy;
    const tauDesZ = kpAtt * ez;

    // Altitude hold PID -> total vertical thrust requirement (conditional anti-windup near hover band)
    const targetZ = stabilizer.targetAltitudeM ?? 1.0;
    const errZ = targetZ - comZ;
    if (Math.abs(errZ) < 0.35) {
      state.altIntegral = Math.max(-2.0, Math.min(2.0, state.altIntegral + errZ * dt));
    }
    const azCmd = Math.max(-0.65 * gMag, Math.min(1.05 * gMag, 7.5 * errZ - 5.6 * vz + 1.5 * state.altIntegral));
    const cosTilt = Math.max(0.55, uz);
    const effectiveMassKg = Math.max(0.08, vehicleMassKg + massDeltaKg);
    const totalDesiredThrustN = Math.max(0, (effectiveMassKg * (gMag + azCmd)) / cosTilt);

    // Count thrust sources (direct site motors + coupled pump/rotor motors)
    const directThrustActIndices: number[] = [];
    for (let i = 0; i < ctrl.length; i++) {
      if (info.actuators[i]?.unit === "N") directThrustActIndices.push(i);
    }
    const activeCouplingByJoint = new Map<number, MotorCouplingBinding>();
    for (const mc of motorCouplings) {
      activeCouplingByJoint.set(mc.jointId, mc);
    }

    const totalThrustContributors = Math.max(1, directThrustActIndices.length + motorCouplings.length);
    const shareThrustN = totalDesiredThrustN / totalThrustContributors;

    const xpos: Float64Array = data.xpos;
    const xaxis: Float64Array = data.xaxis;

    for (let i = 0; i < ctrl.length; i++) {
      const act = info.actuators[i]!;
      if (act.unit === "N") {
        ctrl[i] = clampVal(shareThrustN, act.range);
        continue;
      }

      const trnJoint = model.actuator_trnid[2 * i]!;
      const mc = trnJoint >= 0 ? activeCouplingByJoint.get(trnJoint) : undefined;
      if (mc && act.unit === "rad/s") {
        const sign = (baseControls[i] ?? 1) < 0 ? -1 : 1;
        const frac = Math.max(0, Math.min(1.2, shareThrustN / Math.max(1e-6, mc.maxForceN)));
        const mag = mc.kindCode === 2 ? mc.ratedOmega * Math.sqrt(frac) : mc.ratedOmega * frac;
        ctrl[i] = clampVal(sign * mag, act.range);
        continue;
      }

      // Position-controlled gimbal hinge (e.g. TVC gimbal servo in rad)
      if (act.unit === "rad" && trnJoint >= 0 && model.jnt_type[trnJoint] === mj.mjtJoint.mjJNT_HINGE.value) {
        const jBody = model.jnt_bodyid[trnJoint]!;
        const rx = xpos[3 * jBody]! - comX;
        const ry = xpos[3 * jBody + 1]! - comY;
        const rz = xpos[3 * jBody + 2]! - comZ;
        const leverArm = Math.hypot(rx, ry, rz);
        if (leverArm > 0.015) {
          const ax = xaxis[3 * trnJoint]!;
          const ay = xaxis[3 * trnJoint + 1]!;
          const az = xaxis[3 * trnJoint + 2]!;
          // dF/d(delta) = a × u_body
          const dfx = ay * uz - az * uy;
          const dfy = az * ux - ax * uz;
          const dfz = ax * uy - ay * ux;
          // Torque effectiveness direction m = r × (a × u_body)
          const mx = ry * dfz - rz * dfy;
          const my = rz * dfx - rx * dfz;
          const mz = rx * dfy - ry * dfx;
          const mNorm = Math.hypot(mx, my, mz);
          if (mNorm > 1e-4) {
            const gimAngle = (tauDesX * mx + tauDesY * my + tauDesZ * mz) / mNorm;
            ctrl[i] = clampVal(gimAngle, act.range);
            continue;
          }
        }
      }

      ctrl[i] = clampVal(baseControls[i] ?? 0, act.range);
    }
  }

  function previewKeyframe(name: string): ImportedInitialPose {
    const data = new mj.MjData(model);
    try {
      resetData(data, name);
      mj.mj_forward(model, data);
      const baseAltM = readRootZ(data);
      const initEnergy = decodedEnergyTopology
        ? readEnergySnapshot(createEnergyRuntimeState(decodedEnergyTopology))
        : undefined;
      const initial = readSample(data, targets[0], undefined, true, {
        energy: initEnergy,
        baseAltM,
      });
      const controls = Array.from(data.ctrl as Float64Array);
      if (!controls.every(Number.isFinite)) throw new Error(`初始关键帧“${name}”包含非有限控制值。`);
      return { initial, controls, pointsM: targets.map((point) => observe(data, point)) };
    } finally { data.delete(); }
  }

  function run({
    durationS,
    controls,
    pointId,
    referencePointId,
    keyframe,
    sequence,
    controlWiring,
    sensorCapabilities,
  }: ImportedRunSettings): ImportedSample[] {
    const point = targets.find((p) => p.id === pointId);
    if (!point) throw new Error("模型中找不到指定的观测点。");
    const reference = referencePointId === undefined ? undefined : targets.find((p) => p.id === referencePointId);
    if (referencePointId !== undefined && !reference) throw new Error("模型中找不到指定的参考点。");
    if (!Number.isFinite(durationS) || durationS <= 0 || durationS > IMPORTED_PHYSICS_LIMITS.maxDurationS) throw new Error("仿真时长须大于零且最多 20 秒。");
    const steps = Math.max(1, Math.ceil(durationS / dt - 1e-10));
    if (steps > IMPORTED_PHYSICS_LIMITS.maxSteps) throw new Error("本次运行超过 20000 个物理步，请缩短时长。");
    if (!Array.isArray(controls) || controls.length !== info.actuators.length) throw new Error("控制值数量与模型执行器不一致。");
    info.actuators.forEach((actuator, i) => {
      const value = controls[i], bounds = actuator.range;
      if (!Number.isFinite(value) || (bounds && (value < bounds[0] || value > bounds[1]))) throw new Error(`执行器「${actuator.name}」的控制值无效或超出范围。`);
    });
    const issue = controlSequenceIssue({ durationS, controls, sequence }, info.actuators);
    if (issue) throw new Error(issue);
    const width = 7 * ids.length + model.nq + model.nv + 4 + (reference ? 3 : 0);
    const intervals = Math.min(500, Math.max(1, Math.floor(1_000_000 / width) - 1));
    const stride = Math.max(1, Math.round(0.02 / dt), Math.ceil(steps / intervals));
    const data = new mj.MjData(model);
    const runEnergy = decodedEnergyTopology ? createEnergyRuntimeState(decodedEnergyTopology) : null;
    const runWiringPid = createPidRuntimeState();
    const hasWiring = Boolean(controlWiring && controlWiring.enabled && controlWiring.loops.length > 0);
    const effectiveCaps = sensorCapabilities ?? defaultSensorCapabilities;
    let latestTelemetry: readonly LoopLiveTelemetry[] | undefined;

    try {
      resetData(data, keyframe);
      (data.ctrl as Float64Array).set(controls);
      mj.mj_forward(model, data);
      const runInitialRootZ = readRootZ(data);
      const samples = [
        readSample(data, point, reference, true, {
          energy: runEnergy ? readEnergySnapshot(runEnergy) : undefined,
          baseAltM: runInitialRootZ,
        }),
      ];
      let stage = 0;
      const baseStepControls = new Array<number>(controls.length).fill(0);

      for (let step = 1; step <= steps; step++) {
        const stepCtrl: Float64Array = data.ctrl;
        if (sequence?.length) {
          const time = (step - 1) * dt;
          while (stage < sequence.length && sequence[stage].timeS <= time) stage++;
          const previous = sequence[stage - 1], next = sequence[stage];
          const from = previous?.controls ?? controls;
          if (next) {
            const startT = previous?.timeS ?? 0, u = (time - startT) / (next.timeS - startT);
            const blend = u * u * (3 - 2 * u);
            for (let i = 0; i < stepCtrl.length; i++) {
              baseStepControls[i] = (1 - blend) * from[i] + blend * next.controls[i];
            }
          } else {
            for (let i = 0; i < stepCtrl.length; i++) baseStepControls[i] = from[i] ?? 0;
          }
        } else {
          for (let i = 0; i < stepCtrl.length; i++) baseStepControls[i] = controls[i] ?? 0;
        }

        if (hasWiring && controlWiring) {
          const obs = computeObservation(data, runInitialRootZ);
          const stepped = stepControlWiring(
            runWiringPid,
            controlWiring,
            obs,
            effectiveCaps,
            baseStepControls,
            actuatorRanges,
            dt,
          );
          stepCtrl.set(stepped.controls);
          latestTelemetry = stepped.telemetry;
        } else {
          stepCtrl.set(baseStepControls);
        }

        const preSnap = runEnergy ? readEnergySnapshot(runEnergy) : undefined;
        applyEnergyControlScales(data, preSnap);
        const { coupledPumpThrustN, coupledAeroThrustN } = applyMotorCouplingsAndPerturb(
          data,
          undefined,
          preSnap ? preSnap.effectiveThrustScale : 1,
          preSnap ? preSnap.effectiveTorqueScale : 1,
        );
        mj.mj_step(model, data);
        const postSnap = advanceEnergyFromData(data, runEnergy, coupledPumpThrustN, coupledAeroThrustN);

        if (step % stride === 0 || step === steps) {
          if (Math.abs(data.time - step * dt) > 1e-7) throw new Error("MuJoCo 因数值异常复位，请检查模型或控制输入。");
          samples.push(
            readSample(data, point, reference, true, {
              energy: postSnap,
              baseAltM: runInitialRootZ,
              controlTelemetry: latestTelemetry,
            }),
          );
        }
      }
      return samples;
    } finally {
      restoreTankWetMasses();
      data.delete();
    }
  }

  // Persistent interactive in-the-loop state
  let liveData: MjData | null = null;
  let liveInitialRootZ = defaultInitialRootZ;
  const pidState = { altIntegral: 0, speedIntegral: 0 };
  const liveWiringPid = createPidRuntimeState();
  const liveEnergy: EnergyRuntimeState | null = decodedEnergyTopology
    ? createEnergyRuntimeState(decodedEnergyTopology)
    : null;
  let liveControlTelemetry: readonly LoopLiveTelemetry[] | undefined;

  function liveReset({ pointId, referencePointId, keyframe }: ImportedLiveResetOptions): ImportedSample {
    const point = targets.find((p) => p.id === pointId) ?? targets[0]!;
    const reference = referencePointId === undefined ? undefined : targets.find((p) => p.id === referencePointId);
    if (!liveData) liveData = new mj.MjData(model);
    resetData(liveData, keyframe);
    mj.mj_forward(model, liveData);
    liveInitialRootZ = readRootZ(liveData);
    pidState.altIntegral = 0;
    pidState.speedIntegral = 0;
    resetPidRuntimeState(liveWiringPid);
    liveControlTelemetry = undefined;
    const freshEnergy = liveEnergy ? resetEnergyRuntimeState(liveEnergy) : undefined;
    return readSample(liveData, point, reference, true, {
      energy: freshEnergy,
      baseAltM: liveInitialRootZ,
    });
  }

  function liveStep({
    steps,
    controls,
    pointId,
    referencePointId,
    perturbForceWorldN,
    stabilizer,
    controlWiring,
    sensorCapabilities,
  }: ImportedLiveStepOptions): ImportedSample {
    const point = targets.find((p) => p.id === pointId) ?? targets[0]!;
    const reference = referencePointId === undefined ? undefined : targets.find((p) => p.id === referencePointId);
    if (!liveData) {
      liveData = new mj.MjData(model);
      resetData(liveData);
      mj.mj_forward(model, liveData);
      liveInitialRootZ = readRootZ(liveData);
      if (liveEnergy) resetEnergyRuntimeState(liveEnergy);
      resetPidRuntimeState(liveWiringPid);
    }
    const nSteps = Math.max(1, Math.min(200, Math.round(steps)));
    const hasWiring = Boolean(controlWiring && controlWiring.loops.length > 0);
    const effectiveCaps = sensorCapabilities ?? defaultSensorCapabilities;
    let latestEnergy = liveEnergy ? readEnergySnapshot(liveEnergy) : undefined;

    for (let s = 0; s < nSteps; s++) {
      if (hasWiring && controlWiring) {
        if (controlWiring.enabled) {
          const obs = computeObservation(liveData, liveInitialRootZ);
          const stepped = stepControlWiring(
            liveWiringPid,
            controlWiring,
            obs,
            effectiveCaps,
            controls,
            actuatorRanges,
            dt,
          );
          (liveData.ctrl as Float64Array).set(stepped.controls);
          liveControlTelemetry = stepped.telemetry;
        } else {
          // Wiring loops exist in workbench but master switch is disabled: compute disabled telemetry & fall back to stabilizer/manual
          const obs = computeObservation(liveData, liveInitialRootZ);
          const stepped = stepControlWiring(
            liveWiringPid,
            controlWiring,
            obs,
            effectiveCaps,
            controls,
            actuatorRanges,
            dt,
          );
          liveControlTelemetry = stepped.telemetry;
          applyClosedLoopStabilizer(
            liveData,
            controls,
            stabilizer,
            pidState,
            latestEnergy?.currentTotalMassDeltaKg ?? 0,
          );
        }
      } else {
        liveControlTelemetry = undefined;
        applyClosedLoopStabilizer(
          liveData,
          controls,
          stabilizer,
          pidState,
          latestEnergy?.currentTotalMassDeltaKg ?? 0,
        );
      }

      applyEnergyControlScales(liveData, latestEnergy);
      const { coupledPumpThrustN, coupledAeroThrustN } = applyMotorCouplingsAndPerturb(
        liveData,
        perturbForceWorldN,
        latestEnergy ? latestEnergy.effectiveThrustScale : 1,
        latestEnergy ? latestEnergy.effectiveTorqueScale : 1,
      );
      mj.mj_step(model, liveData);
      latestEnergy = advanceEnergyFromData(liveData, liveEnergy, coupledPumpThrustN, coupledAeroThrustN);
    }
    return readSample(liveData, point, reference, true, {
      energy: latestEnergy,
      baseAltM: liveInitialRootZ,
      controlTelemetry: liveControlTelemetry,
    });
  }

  function dispose() {
    restoreTankWetMasses();
    if (liveData) {
      liveData.delete();
      liveData = null;
    }
    if (constScratchData) {
      constScratchData.delete();
      constScratchData = null;
    }
  }

  return { info, previewKeyframe, run, liveReset, liveStep, dispose };
}
