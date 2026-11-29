/**
 * L3 两级可回收液体运载火箭（LOX / RP-1）多物理场全任务剖面求解器
 *
 * 耦合机理：
 *  1. 1976 美国标准大气分层模型 (对流层 / 平流层 / 中间层 / 热层)，实时解算 T(h), P_a(h), rho(h), 声速 a(h)。
 *  2. 跨声速可压缩气动模型：马赫数相关阻力系数 C_D(Ma)（含 Ma ≈ 1.05 跨声速激波阻峰）、高空急流风切变 W_x(h)、
 *     动压 q = 0.5*rho*v_rel^2、气动弯矩载荷指标 Q*alpha、压心-质心偏移俯仰气动力矩 M_aero = N_alpha*q*S*alpha*(X_cp - X_cg)，
 *     以及自动「Max-Q 节流桶 (Throttle Bucket)」推力主动下调控制。
 *  3. 拉瓦尔喷管可压缩背压热力学：F(h, eta) = m_dot*v_e + (P_e(eta) - P_a(h))*A_e，海平面至真空比冲 Isp(h) 连续爬升，
 *     并内置 Summerfield 过膨胀激波流动分离判据 (P_e / P_a < 0.35)。
 *  4. 变质量推进剂消耗、质心 X_cg(t) / 俯仰转动惯量 I_yy(t) 时变漂移，以及二阶耦合「液氧贮箱推进剂晃动等效摆模型」
 *     (随轴向视加速度变化的固有频率 omega_s、环形防晃挡板阻尼比 zeta_baffle、侧向晃动反力与俯仰耦合力矩)。
 *  5. 双飞行器全剖面并行跟踪：一级上升 -> 重力转弯 -> Max-Q 节流 -> 一二级热/冷分离 (MECO) ->
 *     【二级真空发动机 MVac 入轨段 + 整流罩气动热流判据抛罩】 与 【一级助推器冷气调姿 -> 栅格翼再入 -> 三机再入点火 -> 单机 Hover-Slam 闭环软着陆】。
 */

export type RocketMissionPhase =
  | "liftoff"
  | "max_q_bucket"
  | "ascent_gravity_turn"
  | "stage_separation"
  | "upper_mvac_burn"
  | "orbital_insertion";

export type BoosterRecoveryPhase =
  | "attached"
  | "flip_and_coast"
  | "entry_burn"
  | "aero_glide"
  | "landing_hoverslam"
  | "landed"
  | "impacted";

export interface L3RocketParams {
  /** 一级推进剂装填质量 (kg)，标准 395,000 kg */
  readonly stage1PropellantKg: number;
  /** 一级回收预留推进剂比例 (0.04 ~ 0.16)，默认 0.085 */
  readonly recoveryReserveFraction: number;
  /** 二级推进剂装填质量 (kg)，标准 92,000 kg */
  readonly stage2PropellantKg: number;
  /** 有效载荷质量 (kg)，如 12,000 kg 低轨通信卫星星座 */
  readonly payloadMassKg: number;
  /** 是否启用跨声速 Max-Q 自动节流桶保护 */
  readonly enableMaxQThrottle: boolean;
  /** 贮箱环形防晃挡板阻尼比 zeta_baffle (无挡板光筒 ~0.004，标准挡板 ~0.048) */
  readonly baffleDampingRatio: number;
  /** 11~13 km 高空对流层顶急流风切变峰值风速 (m/s) */
  readonly jetStreamWindMS: number;
  /** 一级梅林级发动机喷管面积膨胀比 epsilon_1 = A_e / A_t (标准海平面喷管 16) */
  readonly stage1ExpansionRatio: number;
  /** 仿真总时长 (s)，默认 430 s 覆盖入轨加速与一级助推器着陆全程 */
  readonly durationS: number;
}

export interface L3RocketSample {
  readonly timeS: number;
  readonly phase: RocketMissionPhase;
  readonly boosterPhase: BoosterRecoveryPhase;
  /** 主任务器（分离前全箭 / 分离后二级）高度 (km) */
  readonly altitudeKm: number;
  /** 主任务器地面水平航程 (km) */
  readonly downrangeKm: number;
  /** 主任务器合成速度 (m/s) */
  readonly speedMS: number;
  /** 大气马赫数 Ma */
  readonly mach: number;
  /** 动压 q (kPa) */
  readonly dynamicPressureKPa: number;
  /** 气动弯矩指标 Q*alpha (kPa*deg) */
  readonly qAlphaKPaDeg: number;
  /** 当前有效真空/环境比冲 Isp (s) */
  readonly activeIspS: number;
  /** 当前主推力 (kN) */
  readonly thrustKN: number;
  /** 节流指令百分比 (%) */
  readonly throttlePct: number;
  /** 轴向过载加速度 (g) */
  readonly axialAccelG: number;
  /** 箭体总质量 (t, 吨) */
  readonly vehicleMassTon: number;
  /** 轴向质心距箭尾基准位置 X_cg (m) */
  readonly cgFromBaseM: number;
  /** TVC 矢量喷管偏转角 (deg) */
  readonly tvcGimbalDeg: number;
  /** 液氧贮箱推进剂横向晃动质心偏移 (mm) */
  readonly sloshDisplacementMm: number;
  /** 一级剩余推进剂百分比 (%) */
  readonly stage1PropPct: number;
  /** 二级剩余推进剂百分比 (%) */
  readonly stage2PropPct: number;
  /** 一级助推器高度 (km) */
  readonly boosterAltitudeKm: number;
  /** 一级助推器水平航程 (km) */
  readonly boosterDownrangeKm: number;
  /** 一级助推器速度大小 (m/s) */
  readonly boosterSpeedMS: number;
  /** 一级助推器推力 (kN) */
  readonly boosterThrustKN: number;
}

export interface L3RocketSummary {
  readonly maxDynamicPressureKPa: number;
  readonly maxQTimeS: number;
  readonly maxQAltitudeKm: number;
  readonly maxQAlphaKPaDeg: number;
  readonly seaLevelIspS: number;
  readonly stage1PeakIspS: number;
  readonly stage2VacIspS: number;
  readonly nozzleFlowSeparationRisk: boolean;
  readonly mecoTimeS: number;
  readonly mecoAltitudeKm: number;
  readonly mecoSpeedMS: number;
  readonly fairingJettisonTimeS: number | null;
  readonly finalStage2AltitudeKm: number;
  readonly finalStage2SpeedMS: number;
  readonly peakSloshAmplitudeMm: number;
  readonly peakTvcGimbalDeg: number;
  readonly boosterApogeeKm: number;
  readonly boosterLandingStatus: "soft_landed" | "hard_landing" | "in_flight";
  readonly boosterTouchdownSpeedMS: number;
  readonly boosterRemainingPropKg: number;
}

export interface L3RocketSimulationResult {
  readonly params: L3RocketParams;
  readonly samples: readonly L3RocketSample[];
  readonly summary: L3RocketSummary;
}

export const DEFAULT_L3_ROCKET_PARAMS: L3RocketParams = {
  stage1PropellantKg: 395_000,
  recoveryReserveFraction: 0.085,
  stage2PropellantKg: 92_000,
  payloadMassKg: 12_000,
  enableMaxQThrottle: true,
  baffleDampingRatio: 0.048,
  jetStreamWindMS: 32,
  stage1ExpansionRatio: 16,
  durationS: 540,
};

const G0 = 9.80665;
const R_EARTH_M = 6_371_000;
const R_AIR = 287.053;
const GAMMA_AIR = 1.4;

export interface AtmosphereState {
  readonly tempK: number;
  readonly pressurePa: number;
  readonly densityKgM3: number;
  readonly soundSpeedMS: number;
}

/** 1976 US Standard Atmosphere 分层精确解算 (0 ~ 250 km) */
export function evalStandardAtmosphere(altitudeM: number): AtmosphereState {
  const h = Math.max(0, altitudeM);
  let tempK: number;
  let pressurePa: number;

  if (h < 11_000) {
    // 对流层 (-6.5 K/km)
    tempK = 288.15 - 0.0065 * h;
    pressurePa = 101_325 * (tempK / 288.15) ** 5.25588;
  } else if (h < 25_000) {
    // 对流层顶与下平流层等温区
    tempK = 216.65;
    pressurePa = 22_632.1 * Math.exp(-0.00015769 * (h - 11_000));
  } else if (h < 47_000) {
    // 上平流层增温区 (+2.8 K/km)
    tempK = 216.65 + 0.0028 * (h - 25_000);
    const p25 = 22_632.1 * Math.exp(-0.00015769 * 14_000);
    pressurePa = p25 * (tempK / 216.65) ** -12.2011;
  } else if (h < 86_000) {
    // 中间层降温区
    tempK = Math.max(186.87, 278.25 - 0.0024 * (h - 47_000));
    const p47 = 110.91;
    pressurePa = p47 * Math.exp(-0.000138 * (h - 47_000));
  } else {
    // 热层与外大气层近真空指数衰减
    tempK = Math.min(900, 186.87 + 0.004 * (h - 86_000));
    const p86 = 0.3734;
    pressurePa = h > 220_000 ? 0 : p86 * Math.exp(-(h - 86_000) / 7_200);
  }

  const densityKgM3 = pressurePa > 0 ? pressurePa / (R_AIR * tempK) : 0;
  const soundSpeedMS = Math.sqrt(GAMMA_AIR * R_AIR * tempK);
  return { tempK, pressurePa, densityKgM3, soundSpeedMS };
}

/** 细长运载火箭跨声速马赫阻力曲线 C_D(Ma) */
function evalAscentDragCoeff(mach: number): number {
  if (mach < 0.72) return 0.25;
  if (mach < 1.06) {
    // 跨声速激波阻峰爬升
    const u = (mach - 0.72) / 0.34;
    return 0.25 + 0.41 * (u * u * (3 - 2 * u));
  }
  if (mach < 3.5) {
    // 超声速 Prandtl-Glauert 阻力回落
    return 0.22 + 0.44 / Math.sqrt(Math.max(1, mach * mach - 0.12));
  }
  return 0.20 + 0.16 / mach;
}

/** 高空对流层顶急流风速与垂直风切变波包剖面 W_x(h) (NASA 多周正弦风切变层叠加急流核，激励贮箱晃动共振) */
function evalWindProfileMS(altitudeM: number, peakWindMS: number): number {
  if (peakWindMS === 0 || altitudeM > 36_000) return 0;
  const z = (altitudeM - 11_500) / 3_800;
  const boundaryShear = Math.min(1, altitudeM / 800);
  // 垂直波长 430 m 在跨声速 ~1.8g 爬升段 (~290 m/s) 对应 omega ≈ 4.24 rad/s 交变气动激励，与液氧贮箱晃动基频共振
  const shearWave = Math.sin((2 * Math.PI * (altitudeM - 5_500)) / 430);
  return peakWindMS * boundaryShear * Math.exp(-0.5 * z * z) * (0.35 + 1.05 * shearWave);
}

/**
 * 拉瓦尔喷管可压缩推力与有效比冲解算
 * F = n_eng * [ m_dot * v_e + (P_e - P_a) * A_e ]
 */
function evalStage1Propulsion(
  ambientPressurePa: number,
  throttle: number,
  expansionRatio: number,
  activeEngines: number,
): {
  thrustN: number;
  massFlowKgS: number;
  ispS: number;
  flowSeparated: boolean;
} {
  if (throttle <= 0 || activeEngines <= 0) {
    return { thrustN: 0, massFlowKgS: 0, ispS: 0, flowSeparated: false };
  }
  const eps = Math.max(6, Math.min(80, expansionRatio));
  const throatAreaPerEngM2 = 0.0548; // 单台梅林级喉部截面积
  const exitAreaPerEngM2 = throatAreaPerEngM2 * eps;
  const pcNominalPa = 9.7e6; // 9.7 MPa 燃烧室压
  const pcPa = pcNominalPa * throttle;

  // 等熵膨胀近似 P_e / P_c 随膨胀比 eps 幂律下降 (gamma = 1.24, eps=16 -> Pe/Pc ≈ 0.0074 -> Pe ≈ 71.8 kPa)
  const peOverPcIdeal = 0.285 * eps ** -1.315;
  const pePaIdeal = pcPa * peOverPcIdeal;

  // Summerfield 分离判据：当理想出口静压低于环境背压 35% 时，激波侵入喷管内壁在 eps_sep 处提前分离
  const flowSeparated = ambientPressurePa > 5_000 && pePaIdeal / ambientPressurePa < 0.35;
  const effEps = flowSeparated
    ? Math.max(6, Math.min(eps, ((0.285 * pcPa) / (0.35 * ambientPressurePa)) ** (1 / 1.315)))
    : eps;
  const effPeOverPc = 0.285 * effEps ** -1.315;
  const effPePa = pcPa * effPeOverPc;
  const effExitAreaM2 = throatAreaPerEngM2 * effEps;

  // LOX/RP-1 等熵极限排气速度 v_max ≈ 3745 m/s (分离后射流停止膨胀，且未充满裙部承受低压回流区吸力阻力)
  const veMS = 3745 * Math.sqrt(Math.max(0.4, 1 - effPeOverPc ** (0.24 / 1.24)));
  const mDotPerEngKgS = 298.5 * throttle;

  const separatedSkirtDragN = flowSeparated
    ? -0.28 * ambientPressurePa * Math.max(0, exitAreaPerEngM2 - effExitAreaM2)
    : 0;
  const pressureTermN = (effPePa - ambientPressurePa) * effExitAreaM2 + separatedSkirtDragN;

  const singleThrustN = Math.max(0, mDotPerEngKgS * veMS + pressureTermN);
  const totalMassFlow = activeEngines * mDotPerEngKgS;
  const totalThrustN = activeEngines * singleThrustN;
  const ispS = totalMassFlow > 0 ? totalThrustN / (totalMassFlow * G0) : 0;

  return {
    thrustN: totalThrustN,
    massFlowKgS: totalMassFlow,
    ispS,
    flowSeparated,
  };
}

export function simulateL3RocketMission(rawParams?: Partial<L3RocketParams>): L3RocketSimulationResult {
  const p: L3RocketParams = { ...DEFAULT_L3_ROCKET_PARAMS, ...rawParams };
  const durationS = Math.max(120, Math.min(620, p.durationS));
  const dt = 0.05; // 50 ms 时间步 (满足晃动摆频与 TVC 姿态回路稳定性)
  const totalSteps = Math.round(durationS / dt);
  const sampleStride = Math.max(1, Math.round(totalSteps / 360));

  // 结构干质量设定 (猎鹰9级全尺寸运载器)
  const mDry1Kg = 25_600; // 一级干重（含八机裙框、着陆支腿、钛合金栅格翼）
  const mDry2Kg = 4_000; // 二级干重（含 MVac 铌合金喷管）
  const mFairingKg = 1_900; // 双半壳复合材料整流罩
  const refAreaM2 = Math.PI * 1.83 * 1.83; // 3.66 m 箭体直径横截面积 (10.52 m^2)
  const tankRadiusM = 1.83;

  let mProp1 = Math.max(80_000, p.stage1PropellantKg);
  const mProp1Initial = mProp1;
  const mProp1Reserve = mProp1Initial * Math.max(0.04, Math.min(0.18, p.recoveryReserveFraction));
  let mProp2 = Math.max(15_000, p.stage2PropellantKg);
  const mProp2Initial = mProp2;
  let hasFairing = true;
  let fairingJettisonTimeS: number | null = null;

  // 主飞行器平面运动与俯仰状态 (x: 水平航程, z: 海拔高度, vx, vz, theta: 相对垂直 +Z 顺时针倾角 rad, omega: 俯仰角速度)
  let xM = 0;
  let zM = 0;
  let vxMS = 0;
  let vzMS = 0;
  let thetaRad = 0; // 0 = 垂直向上, pi/2 = 水平向东 (+X)
  let omegaRadS = 0;
  let tvcDeg = 0;

  // 液氧贮箱推进剂二阶晃动等效摆状态 (横向位移 ySloshM, 横向速度 vSloshMS)
  let ySloshM = 0;
  let vSloshMS = 0;

  // 分离状态与一级助推器独立状态
  let separated = false;
  let sepTimerS = 0;
  let mecoTimeS = 0;
  let mecoAltitudeKm = 0;
  let mecoSpeedMS = 0;

  let bxM = 0;
  let bzM = 0;
  let bvxMS = 0;
  let bvzMS = 0;
  let mBoosterProp = 0;
  let boosterPhase: BoosterRecoveryPhase = "attached";
  let boosterApogeeM = 0;
  let boosterTouchdownSpeedMS = 0;
  let boosterEntryBurnDone = false;

  // 统计极值
  let maxQKPa = 0;
  let maxQTimeS = 0;
  let maxQAltitudeKm = 0;
  let maxQAlphaKPaDeg = 0;
  let stage1PeakIspS = 0;
  let nozzleFlowSeparationRisk = false;
  let peakSloshMm = 0;
  let peakTvcDeg = 0;

  const seaLevelCheck = evalStage1Propulsion(101_325, 1.0, p.stage1ExpansionRatio, 9);
  const seaLevelIspS = seaLevelCheck.ispS;
  if (seaLevelCheck.flowSeparated) nozzleFlowSeparationRisk = true;
  const stage2VacIspS = 348.0;

  const samples: L3RocketSample[] = [];

  for (let step = 0; step <= totalSteps; step++) {
    const t = step * dt;
    const atm = evalStandardAtmosphere(zM);
    const windX = evalWindProfileMS(zM, p.jetStreamWindMS);

    // 1. 计算当前连接构型的总质量、轴向质心 X_cg (自一级发动机喷口基准向上计) 与俯仰转动惯量 I_yy
    let totalMassKg: number;
    let cgFromBaseM: number;
    let iyyKgM2: number;

    if (!separated) {
      const m1Tot = mDry1Kg + mProp1;
      const cg1 = 14.5 + 8.0 * (mProp1 / mProp1Initial); // 推进剂消耗使一级质心下移/漂移
      const m2Tot = mDry2Kg + mProp2 + p.payloadMassKg + (hasFairing ? mFairingKg : 0);
      const cg2 = 51.5;
      totalMassKg = m1Tot + m2Tot;
      cgFromBaseM = (m1Tot * cg1 + m2Tot * cg2) / totalMassKg;
      iyyKgM2 = totalMassKg * 265.0; // 等效回转半径 ~16.3 m
    } else {
      totalMassKg = mDry2Kg + mProp2 + p.payloadMassKg + (hasFairing ? mFairingKg : 0);
      cgFromBaseM = 6.2 + 2.4 * (mProp2 / mProp2Initial);
      iyyKgM2 = totalMassKg * 18.5;
    }

    // 2. 相对风速、迎角 alpha、马赫数 Ma 与动压 q
    const vRelX = vxMS - windX;
    const vRelZ = vzMS;
    const vRelMag = Math.hypot(vRelX, vRelZ);
    const speedMag = Math.hypot(vxMS, vzMS);
    const mach = atm.soundSpeedMS > 0 ? vRelMag / atm.soundSpeedMS : 0;
    const qPa = 0.5 * atm.densityKgM3 * vRelMag * vRelMag;
    const qKPa = qPa * 0.001;

    // 箭体纵轴方向单位向量 u = [sin(theta), cos(theta)]
    const ux = Math.sin(thetaRad);
    const uz = Math.cos(thetaRad);
    const flowAngleRad = vRelMag > 5 ? Math.atan2(vRelX, vRelZ) : thetaRad;
    let alphaRad = thetaRad - flowAngleRad;
    while (alphaRad > Math.PI) alphaRad -= 2 * Math.PI;
    while (alphaRad < -Math.PI) alphaRad += 2 * Math.PI;
    const alphaDeg = (alphaRad * 180) / Math.PI;
    const qAlphaKPaDeg = qKPa * Math.abs(alphaDeg);

    if (qKPa > maxQKPa) {
      maxQKPa = qKPa;
      maxQTimeS = t;
      maxQAltitudeKm = zM * 0.001;
    }
    if (qAlphaKPaDeg > maxQAlphaKPaDeg) {
      maxQAlphaKPaDeg = qAlphaKPaDeg;
    }

    // 3. 飞行任务阶段状态机与主推进器解算
    let phase: RocketMissionPhase;
    let thrustN = 0;
    let mDotKgS = 0;
    let activeIspS = 0;
    let throttle = 0;

    if (!separated) {
      if (mProp1 <= mProp1Reserve) {
        // 触发 MECO 与一二级分离！
        separated = true;
        sepTimerS = 0;
        mecoTimeS = t;
        mecoAltitudeKm = zM * 0.001;
        mecoSpeedMS = speedMag;

        // 初始化一级助推器独立状态
        bxM = xM;
        bzM = zM;
        bvxMS = vxMS;
        bvzMS = vzMS;
        mBoosterProp = mProp1;
        boosterPhase = "flip_and_coast";
        boosterApogeeM = zM;
        phase = "stage_separation";
      } else {
        throttle = 1.0;
        if (t < 12) {
          phase = "liftoff";
        } else if (p.enableMaxQThrottle && mach > 0.80 && mach < 1.52 && zM < 18_500) {
          // 跨声速 Max-Q 自动节流桶 (节流至 68% 削减激波结构气动载荷)
          throttle = 0.68;
          phase = "max_q_bucket";
        } else {
          // 限制末端过载不超过 4.2 g
          const fullThrustCheck = evalStage1Propulsion(atm.pressurePa, 1.0, p.stage1ExpansionRatio, 9);
          const maxAllowedThrust = 4.2 * G0 * totalMassKg;
          throttle = Math.min(1.0, Math.max(0.45, maxAllowedThrust / Math.max(1, fullThrustCheck.thrustN)));
          phase = "ascent_gravity_turn";
        }

        const prop1 = evalStage1Propulsion(atm.pressurePa, throttle, p.stage1ExpansionRatio, 9);
        thrustN = prop1.thrustN;
        mDotKgS = prop1.massFlowKgS;
        activeIspS = prop1.ispS;
        stage1PeakIspS = Math.max(stage1PeakIspS, prop1.ispS);
        if (prop1.flowSeparated) nozzleFlowSeparationRisk = true;
      }
    } else {
      sepTimerS += dt;
      // 自由分子流气动热流判据抛整流罩: 0.5 * rho * v^3 < 1135 W/m^2 且高度 > 105 km
      const freeMolHeatFluxWM2 = 0.5 * atm.densityKgM3 * vRelMag ** 3;
      if (hasFairing && zM > 105_000 && freeMolHeatFluxWM2 < 1_135) {
        hasFairing = false;
        fairingJettisonTimeS = Number(t.toFixed(1));
      }

      if (sepTimerS < 3.5) {
        phase = "stage_separation";
        throttle = 0;
      } else if (mProp2 > 0 && speedMag < 7_820) {
        phase = "upper_mvac_burn";
        const fVac2 = 981_000; // MVac 981 kN 真空推力
        const maxThrust2 = 3.8 * G0 * totalMassKg;
        throttle = Math.min(1.0, Math.max(0.42, maxThrust2 / fVac2));
        const exitArea2M2 = 0.052 * 165; // epsilon_2 = 165
        mDotKgS = (fVac2 / (stage2VacIspS * G0)) * throttle;
        thrustN = Math.max(0, fVac2 * throttle - atm.pressurePa * exitArea2M2);
        activeIspS = mDotKgS > 0 ? thrustN / (mDotKgS * G0) : stage2VacIspS;
      } else {
        phase = "orbital_insertion";
        throttle = 0;
      }
    }

    // 4. 闭环高度制导俯仰程序角 theta_cmd(z) + TVC 推力矢量控制 (按高度表弯转，兼容节流工况且无阶跃折角)
    let thetaCmdRad: number;
    if (!separated) {
      if (zM <= 350) {
        thetaCmdRad = 0;
      } else {
        const uzNorm = Math.min(1, (zM - 350) / 66_000);
        const s = uzNorm * uzNorm * (3 - 2 * uzNorm);
        thetaCmdRad = 1.06 * Math.pow(s, 0.58);
      }
    } else {
      // 二级真空高空近水平入轨加速段 (61° -> 87.5°)
      const prog = Math.min(1, sepTimerS / 195);
      const sp = prog * prog * (3 - 2 * prog);
      thetaCmdRad = 1.06 + sp * (1.527 - 1.06);
    }

    const thetaErr = thetaCmdRad - thetaRad;
    const gimbalLimRad = (10.0 * Math.PI) / 180;
    const gimbalCmdRad =
      thrustN > 1_000
        ? Math.max(-gimbalLimRad, Math.min(gimbalLimRad, 1.85 * thetaErr - 2.4 * omegaRadS))
        : 0;
    tvcDeg = (gimbalCmdRad * 180) / Math.PI;
    peakTvcDeg = Math.max(peakTvcDeg, Math.abs(tvcDeg));

    // 5. 二阶耦合液氧贮箱推进剂晃动模型 (等效机械弹簧-质量-阻尼摆)
    const activePropForSlosh = !separated ? mProp1 * 0.68 : mProp2 * 0.68;
    const fillRatio = !separated ? mProp1 / mProp1Initial : mProp2 / mProp2Initial;
    const mSloshKg = 0.22 * activePropForSlosh;
    const axialSpecificForce = Math.max(0.4, thrustN / totalMassKg);
    const hFillM = Math.max(0.4, fillRatio * (!separated ? 22.0 : 6.5));
    const omegaSlosh = Math.sqrt(
      ((1.841 * axialSpecificForce) / tankRadiusM) * Math.tanh((1.841 * hFillM) / tankRadiusM),
    );
    const zetaSlosh = Math.max(0.002, p.baffleDampingRatio);
    const sloshArmM = !separated ? 7.2 : 1.6; // 液氧液面晃动作用点高于总质心

    const fSloshLateralN =
      mSloshKg * (2 * zetaSlosh * omegaSlosh * vSloshMS + omegaSlosh * omegaSlosh * ySloshM);
    const mSloshPitchNm = fSloshLateralN * sloshArmM;

    // 6. 气动阻力、法向升力与压心偏移俯仰力矩
    const cd = evalAscentDragCoeff(mach);
    const dragMagN = qPa * refAreaM2 * cd;
    const dragX = vRelMag > 0.1 ? -dragMagN * (vRelX / vRelMag) : 0;
    const dragZ = vRelMag > 0.1 ? -dragMagN * (vRelZ / vRelMag) : 0;

    // 细长箭体法向力斜率 C_N_alpha ≈ 2.1 /rad；alpha > 0 时相对来流从左侧吹向右侧 (+n)，压心超前质心产生静不稳定顺时针力矩
    const cnAlpha = 2.1;
    const normalAeroN = !separated ? qPa * refAreaM2 * cnAlpha * alphaRad : 0;
    const cpFromBaseM = 27.5 - Math.min(4.2, mach * 1.1);
    const mAeroPitchNm = !separated ? normalAeroN * (cpFromBaseM - cgFromBaseM) : 0;

    // TVC 侧向控制力与控制力矩：欲产生顺时针抬头/低头正力矩 (+mTvcPitchNm)，箭尾反作用侧向力指向 -n
    const thrustAxialN = thrustN * Math.cos(gimbalCmdRad);
    const thrustLateralN = -thrustN * Math.sin(gimbalCmdRad);
    const mTvcPitchNm = thrustN * Math.sin(gimbalCmdRad) * cgFromBaseM;

    // 地球曲率离心项 v_x^2 / (R_E + z) 与万有引力衰减 g(z)
    const rCenter = R_EARTH_M + Math.max(0, zM);
    const gLocal = G0 * (R_EARTH_M / rCenter) ** 2;
    const centrifugalUp = (vxMS * vxMS) / rCenter;

    // 车体法向方向 n = [cos(theta), -sin(theta)]
    const nx = uz;
    const nz = -ux;

    const fxTotal = thrustAxialN * ux + (thrustLateralN + normalAeroN + fSloshLateralN) * nx + dragX;
    const fzTotal = thrustAxialN * uz + (thrustLateralN + normalAeroN + fSloshLateralN) * nz + dragZ;

    const axMS2 = fxTotal / totalMassKg;
    const azMS2 = fzTotal / totalMassKg - gLocal + centrifugalUp;
    const angularAccelRadS2 = (mTvcPitchNm + mAeroPitchNm + mSloshPitchNm) / iyyKgM2;

    // 侧向视加速度激励推进剂晃动摆
    const aLatBody = (thrustLateralN + normalAeroN + dragX * nx + dragZ * nz) / totalMassKg;
    const aSloshMS2 =
      -2 * zetaSlosh * omegaSlosh * vSloshMS -
      omegaSlosh * omegaSlosh * ySloshM -
      aLatBody -
      sloshArmM * angularAccelRadS2;

    // 7. 一级助推器独立再入与 Hover-Slam 软着陆并行积分
    let bThrustN = 0;
    if (separated) {
      if (boosterPhase !== "landed" && boosterPhase !== "impacted") {
        const bAtm = evalStandardAtmosphere(bzM);
        const bMass = mDry1Kg + mBoosterProp;
        const bSpeed = Math.hypot(bvxMS, bvzMS);
        const bQPa = 0.5 * bAtm.densityKgM3 * bSpeed * bSpeed;
        boosterApogeeM = Math.max(boosterApogeeM, bzM);

        // 再入点火 (Entry Burn: 3台发动机逆向减速，高度 52 km ~ 28 km 消减高超声速气动热与水平动量)
        let bRetroX = 0;
        let bRetroZ = 0;

        if (
          !boosterEntryBurnDone &&
          bvzMS < -80 &&
          bzM < 52_000 &&
          bzM > 28_000 &&
          bSpeed > 650 &&
          mBoosterProp > mProp1Reserve * 0.25
        ) {
          boosterPhase = "entry_burn";
          const entryProp = evalStage1Propulsion(bAtm.pressurePa, 0.92, p.stage1ExpansionRatio, 3);
          bThrustN = entryProp.thrustN;
          mBoosterProp = Math.max(0, mBoosterProp - entryProp.massFlowKgS * dt);
          const bDragMag = bQPa * refAreaM2 * 1.42;
          bRetroX = bSpeed > 0.1 ? -(bThrustN + bDragMag) * (bvxMS / bSpeed) : 0;
          bRetroZ = bSpeed > 0.1 ? -(bThrustN + bDragMag) * (bvzMS / bSpeed) : bThrustN;
        } else {
          if (boosterPhase === "entry_burn") {
            boosterEntryBurnDone = true;
            boosterPhase = "aero_glide";
          }

          const bDragMag = bQPa * refAreaM2 * 1.45;
          const singleMax = evalStage1Propulsion(bAtm.pressurePa, 1.0, p.stage1ExpansionRatio, 1);
          const aMaxThrust = singleMax.thrustN / bMass;
          const aNetRef = Math.max(5.5, 0.72 * aMaxThrust - G0);
          // 按三维合成速度模长计算精确逆向制动高度
          const dStopM = bvzMS < 0 ? (bSpeed * bSpeed) / (2 * aNetRef) : 0;

          if (
            (boosterPhase === "landing_hoverslam" || (bvzMS < 0 && bzM < 6_500 && bzM <= dStopM * 1.05)) &&
            mBoosterProp > 0
          ) {
            boosterPhase = "landing_hoverslam";
            if (bzM < 4.5 && bSpeed < 1.35 && bvzMS >= -1.1) {
              // T_min/W > 1 近地零速关机点 (MECO-Landing)
              bThrustN = 0;
              bRetroX = bSpeed > 0.1 ? -bDragMag * (bvxMS / bSpeed) : 0;
              bRetroZ = bSpeed > 0.1 ? -bDragMag * (bvzMS / bSpeed) : 0;
            } else {
              const vRefDown = -Math.sqrt(2 * 0.88 * aNetRef * Math.max(0, bzM)) - 0.7;
              const aVertCmd = G0 + (bvzMS * bvzMS) / (2 * Math.max(0.8, bzM)) * 0.45 + 2.1 * (vRefDown - bvzMS);
              const aHorizCmd = -2.2 * bvxMS;
              const fReqX = bMass * aHorizCmd;
              const fReqZ = bMass * Math.max(0.1 * G0, aVertCmd);
              const fReqMag = Math.hypot(fReqX, fReqZ);
              const bThrottle =
                fReqMag < 0.16 * singleMax.thrustN
                  ? 0
                  : Math.max(0.36, Math.min(1.0, fReqMag / Math.max(1, singleMax.thrustN)));
              const burn = evalStage1Propulsion(bAtm.pressurePa, bThrottle, p.stage1ExpansionRatio, 1);
              bThrustN = burn.thrustN;
              mBoosterProp = Math.max(0, mBoosterProp - burn.massFlowKgS * dt);
              const uxCmd = fReqMag > 1 ? fReqX / fReqMag : 0;
              const uzCmd = fReqMag > 1 ? fReqZ / fReqMag : 1;
              bRetroX = bThrustN * uxCmd + (bSpeed > 0.1 ? -bDragMag * (bvxMS / bSpeed) : 0);
              bRetroZ = bThrustN * uzCmd + (bSpeed > 0.1 ? -bDragMag * (bvzMS / bSpeed) : 0);
            }
          } else {
            boosterPhase = bvzMS < -20 && bzM < 65_000 ? "aero_glide" : "flip_and_coast";
            bRetroX = bSpeed > 0.1 ? -bDragMag * (bvxMS / bSpeed) : 0;
            bRetroZ = bSpeed > 0.1 ? -bDragMag * (bvzMS / bSpeed) : 0;
          }
        }

        const bR = R_EARTH_M + Math.max(0, bzM);
        const bG = G0 * (R_EARTH_M / bR) ** 2;

        bvxMS += (bRetroX / bMass) * dt;
        bvzMS += (bRetroZ / bMass - bG) * dt;
        bxM += bvxMS * dt;
        bzM += bvzMS * dt;

        if (bzM <= 0) {
          bzM = 0;
          const vTouch = Math.hypot(bvxMS, bvzMS);
          boosterTouchdownSpeedMS = Number(vTouch.toFixed(2));
          boosterPhase = vTouch <= 4.5 ? "landed" : "impacted";
          bvxMS = 0;
          bvzMS = 0;
          bThrustN = 0;
        }
      }
    } else {
      bxM = xM;
      bzM = zM;
      bvxMS = vxMS;
      bvzMS = vzMS;
      bThrustN = thrustN;
    }

    const sloshMm = ySloshM * 1000;
    peakSloshMm = Math.max(peakSloshMm, Math.abs(sloshMm));
    const axialG = thrustN / (totalMassKg * G0);

    if (step % sampleStride === 0 || step === totalSteps) {
      samples.push({
        timeS: Number(t.toFixed(2)),
        phase,
        boosterPhase,
        altitudeKm: Number((zM * 0.001).toFixed(2)),
        downrangeKm: Number((xM * 0.001).toFixed(2)),
        speedMS: Number(speedMag.toFixed(1)),
        mach: Number(mach.toFixed(2)),
        dynamicPressureKPa: Number(qKPa.toFixed(2)),
        qAlphaKPaDeg: Number(qAlphaKPaDeg.toFixed(2)),
        activeIspS: Number(activeIspS.toFixed(1)),
        thrustKN: Number((thrustN * 0.001).toFixed(1)),
        throttlePct: Number((throttle * 100).toFixed(1)),
        axialAccelG: Number(axialG.toFixed(2)),
        vehicleMassTon: Number((totalMassKg * 0.001).toFixed(2)),
        cgFromBaseM: Number(cgFromBaseM.toFixed(2)),
        tvcGimbalDeg: Number(tvcDeg.toFixed(2)),
        sloshDisplacementMm: Number(sloshMm.toFixed(1)),
        stage1PropPct: Number((((separated ? mBoosterProp : mProp1) / mProp1Initial) * 100).toFixed(1)),
        stage2PropPct: Number(((mProp2 / mProp2Initial) * 100).toFixed(1)),
        boosterAltitudeKm: Number((bzM * 0.001).toFixed(2)),
        boosterDownrangeKm: Number((bxM * 0.001).toFixed(2)),
        boosterSpeedMS: Number(Math.hypot(bvxMS, bvzMS).toFixed(1)),
        boosterThrustKN: Number((bThrustN * 0.001).toFixed(1)),
      });
    }

    if (step === totalSteps) break;

    // 推进状态步进
    if (!separated) {
      mProp1 = Math.max(mProp1Reserve, mProp1 - mDotKgS * dt);
    } else if (phase === "upper_mvac_burn") {
      mProp2 = Math.max(0, mProp2 - mDotKgS * dt);
    }

    vxMS += axMS2 * dt;
    vzMS += azMS2 * dt;
    xM += vxMS * dt;
    zM = Math.max(0, zM + vzMS * dt);
    omegaRadS += angularAccelRadS2 * dt;
    thetaRad += omegaRadS * dt;

    vSloshMS += aSloshMS2 * dt;
    ySloshM = Math.max(-0.45, Math.min(0.45, ySloshM + vSloshMS * dt));
  }

  const landingStatus: L3RocketSummary["boosterLandingStatus"] =
    boosterPhase === "landed"
      ? "soft_landed"
      : boosterPhase === "impacted"
        ? "hard_landing"
        : "in_flight";

  return {
    params: p,
    samples,
    summary: {
      maxDynamicPressureKPa: Number(maxQKPa.toFixed(2)),
      maxQTimeS: Number(maxQTimeS.toFixed(1)),
      maxQAltitudeKm: Number(maxQAltitudeKm.toFixed(2)),
      maxQAlphaKPaDeg: Number(maxQAlphaKPaDeg.toFixed(2)),
      seaLevelIspS: Number(seaLevelIspS.toFixed(1)),
      stage1PeakIspS: Number(stage1PeakIspS.toFixed(1)),
      stage2VacIspS,
      nozzleFlowSeparationRisk,
      mecoTimeS: Number(mecoTimeS.toFixed(1)),
      mecoAltitudeKm: Number(mecoAltitudeKm.toFixed(2)),
      mecoSpeedMS: Number(mecoSpeedMS.toFixed(1)),
      fairingJettisonTimeS,
      finalStage2AltitudeKm: Number((zM * 0.001).toFixed(2)),
      finalStage2SpeedMS: Number(Math.hypot(vxMS, vzMS).toFixed(1)),
      peakSloshAmplitudeMm: Number(peakSloshMm.toFixed(1)),
      peakTvcGimbalDeg: Number(peakTvcDeg.toFixed(2)),
      boosterApogeeKm: Number((boosterApogeeM * 0.001).toFixed(2)),
      boosterLandingStatus: landingStatus,
      boosterTouchdownSpeedMS,
      boosterRemainingPropKg: Math.round(separated ? mBoosterProp : mProp1),
    },
  };
}
