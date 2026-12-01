import { z } from "zod";
import type { MechanicalAssembly } from "./mechanical-assembly";
import type { SandboxBlockDefinition } from "./sandbox-challenges";
import { packageKey, type DevicePackage } from "./twin-device";
import type { TwinWorkspace } from "./twin-simulation";

// ==========================================
// 1. 可挂载原子传感器积木定义 (Layer 3 Nervous System)
// ==========================================

export type SensorHardwareKind = "imu" | "altimeter" | "encoder";

export const SENSOR_OBSERVATION_KEYS = [
  "pitch_deg",
  "roll_deg",
  "tilt_deg",
  "pitch_rate_dps",
  "roll_rate_dps",
  "yaw_rate_dps",
  "altitude_m",
  "vertical_speed_ms",
  "forward_speed_ms",
  "wheel_omega_rads",
] as const;

export type SensorObservationKey = (typeof SENSOR_OBSERVATION_KEYS)[number];

export const SENSOR_METRICS = [
  "pitch_deg",
  "roll_deg",
  "yaw_rate_dps",
  "altitude_m",
  "vertical_speed_ms",
  "forward_speed_ms",
] as const;

export type SensorMetric = (typeof SENSOR_METRICS)[number];

export interface SensorMetricMeta {
  readonly metric: SensorMetric;
  readonly label: string;
  readonly shortLabel: string;
  readonly unit: string;
  readonly hardwareKind: SensorHardwareKind;
  readonly defaultSetpoint: number;
  readonly setpointRange: readonly [number, number];
  readonly setpointStep: number;
  readonly missingDiagnostic: string;
}

export const SENSOR_METRIC_CATALOG: Record<SensorMetric, SensorMetricMeta> = {
  pitch_deg: {
    metric: "pitch_deg",
    label: "IMU 俯仰倾角 θ",
    shortLabel: "俯仰角 θ",
    unit: "°",
    hardwareKind: "imu",
    defaultSetpoint: 0,
    setpointRange: [-35, 35],
    setpointStep: 1,
    missingDiagnostic: "未安装 6轴 IMU 传感器，无法读取倾角反馈",
  },
  roll_deg: {
    metric: "roll_deg",
    label: "IMU 横滚倾角 φ",
    shortLabel: "横滚角 φ",
    unit: "°",
    hardwareKind: "imu",
    defaultSetpoint: 0,
    setpointRange: [-35, 35],
    setpointStep: 1,
    missingDiagnostic: "未安装 6轴 IMU 传感器，无法读取倾角反馈",
  },
  yaw_rate_dps: {
    metric: "yaw_rate_dps",
    label: "IMU 偏航角速度 r",
    shortLabel: "偏航率 r",
    unit: "°/s",
    hardwareKind: "imu",
    defaultSetpoint: 0,
    setpointRange: [-180, 180],
    setpointStep: 5,
    missingDiagnostic: "未安装 6轴 IMU 传感器，无法读取偏航角速度反馈",
  },
  altitude_m: {
    metric: "altitude_m",
    label: "激光测距相对高度 z",
    shortLabel: "高度 z",
    unit: "m",
    hardwareKind: "altimeter",
    defaultSetpoint: 1.0,
    setpointRange: [0.2, 3.0],
    setpointStep: 0.1,
    missingDiagnostic: "未安装激光测距高度计，无法读取高度反馈",
  },
  vertical_speed_ms: {
    metric: "vertical_speed_ms",
    label: "激光微分升降速度 vz",
    shortLabel: "升降速 vz",
    unit: "m/s",
    hardwareKind: "altimeter",
    defaultSetpoint: 0,
    setpointRange: [-2.0, 2.0],
    setpointStep: 0.1,
    missingDiagnostic: "未安装激光测距高度计，无法读取升降速度反馈",
  },
  forward_speed_ms: {
    metric: "forward_speed_ms",
    label: "编码器前向车速 vx",
    shortLabel: "车速 vx",
    unit: "m/s",
    hardwareKind: "encoder",
    defaultSetpoint: 0.4,
    setpointRange: [-1.2, 1.2],
    setpointStep: 0.05,
    missingDiagnostic: "未安装高精度磁编码器，无法读取车速反馈",
  },
};

export const SENSOR_ATOM_BLOCK_IDS = [
  "sensor_imu_6dof",
  "sensor_altimeter_lidar",
  "sensor_rotary_encoder",
] as const;

export type SensorAtomBlockId = (typeof SENSOR_ATOM_BLOCK_IDS)[number];

export function isSensorAtomBlockId(blockId: string): blockId is SensorAtomBlockId {
  return (SENSOR_ATOM_BLOCK_IDS as readonly string[]).includes(blockId);
}

export const SENSOR_BLOCK_MEASURED_CHANNELS: Record<
  SensorAtomBlockId,
  readonly SensorObservationKey[]
> = {
  sensor_imu_6dof: [
    "pitch_deg",
    "roll_deg",
    "tilt_deg",
    "pitch_rate_dps",
    "roll_rate_dps",
    "yaw_rate_dps",
  ],
  sensor_altimeter_lidar: ["altitude_m", "vertical_speed_ms"],
  sensor_rotary_encoder: ["forward_speed_ms", "wheel_omega_rads"],
};

export const SANDBOX_SENSOR_ATOM_BLOCKS: readonly SandboxBlockDefinition[] = [
  {
    id: "sensor_imu_6dof",
    category: "sensor",
    name: "6轴 MEMS 姿态陀螺仪 (IMU)",
    subtitle: "三轴陀螺仪 + 三轴加速度计融合解算，实时反馈俯仰角/横滚角/总倾角与三轴角速度",
    spec: {
      shape: "box",
      widthMm: 22,
      depthMm: 22,
      heightMm: 10,
      finish: "sensor_amber",
    },
    defaultJoint: { type: "fixed" },
    roleHint: "sensor",
    behavior: { kind: "moving_table", massKg: 0.02 },
  },
  {
    id: "sensor_altimeter_lidar",
    category: "sensor",
    name: "激光测距高度计",
    subtitle: "ToF 脉冲激光下视测高传感器，实时测量离地相对高度 altitude_m 与垂直升降速度",
    spec: {
      shape: "cylinder",
      radiusMm: 11,
      lengthMm: 16,
      axis: "z",
      finish: "sensor_amber",
    },
    defaultJoint: { type: "fixed" },
    roleHint: "sensor",
    behavior: { kind: "moving_table", massKg: 0.02 },
  },
  {
    id: "sensor_rotary_encoder",
    category: "sensor",
    name: "高精度磁编码器",
    subtitle: "14-bit 霍尔磁敏旋转测速编码器，实时测量底盘前向线速度与车轮角速度反馈",
    spec: {
      shape: "cylinder",
      radiusMm: 12,
      lengthMm: 9,
      axis: "y",
      finish: "anodized_black",
    },
    defaultJoint: { type: "fixed" },
    roleHint: "sensor",
    behavior: { kind: "moving_table", massKg: 0.02 },
  },
];

// ==========================================
// 2. 实体传感器挂载拓扑检测 (区分已装实体传感器 vs 盲飞离线)
// ==========================================

export type SensorMountSource =
  | "mounted_block"
  | "builtin_avionics"
  | "virtual_bench_sensor"
  | "missing";

export interface SensorChannelCapability {
  readonly kind: SensorHardwareKind;
  readonly online: boolean;
  readonly hasPhysicalHardware: boolean;
  readonly source: SensorMountSource;
  /** 传感器装配状态说明："已装实体传感器" | "未装传感器（盲飞离线）" | "虚拟台架传感器（测试借用）" */
  readonly statusLabel: string;
  /** 面板紧凑徽章文案，如 "IMU 在线" / "高度计离线 — 请在自由拼装加装激光高度计" */
  readonly badgeText: string;
  readonly providerNodeIds: readonly string[];
  readonly recommendedBlockId: "sensor_imu_6dof" | "sensor_altimeter_lidar" | "sensor_rotary_encoder";
}

export interface MountedSensorCapabilities {
  readonly hasImu: boolean;
  readonly hasAltimeter: boolean;
  readonly hasEncoder: boolean;
  readonly virtualBenchSensor: boolean;
  /** 总体硬件状态标签，明确区分 "已装实体传感器" 与 "未装传感器（盲飞离线）" */
  readonly summaryStatusLabel: string;
  readonly imu: SensorChannelCapability;
  readonly altimeter: SensorChannelCapability;
  readonly encoder: SensorChannelCapability;
  readonly availableMetrics: readonly SensorMetric[];
  readonly mountedSensorNodeIds: readonly string[];
}

export interface DetectMountedSensorsOptions {
  readonly virtualBenchSensor?: boolean;
}

interface FlatInspectedNode {
  readonly path: string;
  readonly id: string;
  readonly label: string;
  readonly model: string;
}

function collectAssemblyNodesRecursive(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
): FlatInspectedNode[] {
  const pkgByKey = new Map<string, DevicePackage>(ws.packages.map((p) => [packageKey(p), p]));
  const result: FlatInspectedNode[] = [];
  const activeAssemblyStack = new Set<string>();

  function visit(def: MechanicalAssembly, prefix: string) {
    for (const node of def.nodes) {
      const path = prefix ? `${prefix}/${node.id}` : node.id;
      const pkg = pkgByKey.get(node.packageKey);
      const label = node.label ?? "";
      const model = pkg?.model ?? "";
      result.push({ path, id: node.id, label, model });

      if (pkg?.mechanics?.kind === "assembly") {
        const subKey = node.packageKey;
        if (!activeAssemblyStack.has(subKey)) {
          activeAssemblyStack.add(subKey);
          visit(pkg.mechanics.assembly, path);
          activeAssemblyStack.delete(subKey);
        }
      }
    }
  }

  visit(assembly, "");
  return result;
}

function isDiscreteIndustrialSwitch(idLow: string, textLow: string): boolean {
  return (
    idLow.startsWith("limit_switch") ||
    idLow.startsWith("photo_probe_sensor") ||
    textLow.includes("限位接近开关") ||
    textLow.includes("光电限位") ||
    textLow.includes("色标光电探针") ||
    textLow.includes("touchprobe")
  );
}

function isGenericBuiltinSensorSuiteNode(idLow: string, textLow: string): boolean {
  if (
    idLow.startsWith("sensor_imu_6dof") ||
    idLow.startsWith("sensor_altimeter_lidar") ||
    idLow.startsWith("sensor_rotary_encoder") ||
    idLow.startsWith("motor_atom_hall") ||
    isDiscreteIndustrialSwitch(idLow, textLow)
  ) {
    return false;
  }
  return (
    idLow === "avionics" ||
    idLow === "guidance" ||
    idLow === "flight_deck" ||
    idLow === "sensor" ||
    idLow.startsWith("avionics_") ||
    idLow.startsWith("guidance_") ||
    idLow.startsWith("flight_deck_") ||
    /\b(avionics|guidance|flight_deck|flight_controller|ahrs)\b/.test(textLow) ||
    textLow.includes("航电") ||
    textLow.includes("飞控") ||
    textLow.includes("制导") ||
    textLow.includes("惯导")
  );
}

function buildChannelCapability(args: {
  kind: SensorHardwareKind;
  shortName: string;
  offlineInstallHint: string;
  recommendedBlockId: "sensor_imu_6dof" | "sensor_altimeter_lidar" | "sensor_rotary_encoder";
  explicitIds: readonly string[];
  builtinIds: readonly string[];
  virtualBenchSensor: boolean;
}): SensorChannelCapability {
  const {
    kind,
    shortName,
    offlineInstallHint,
    recommendedBlockId,
    explicitIds,
    builtinIds,
    virtualBenchSensor,
  } = args;

  if (explicitIds.length > 0) {
    return {
      kind,
      online: true,
      hasPhysicalHardware: true,
      source: "mounted_block",
      statusLabel: "已装实体传感器",
      badgeText: `${shortName} 在线`,
      providerNodeIds: explicitIds,
      recommendedBlockId,
    };
  }

  if (builtinIds.length > 0) {
    return {
      kind,
      online: true,
      hasPhysicalHardware: true,
      source: "builtin_avionics",
      statusLabel: "已装实体传感器（样机内置航电）",
      badgeText: `${shortName} 在线（内置）`,
      providerNodeIds: builtinIds,
      recommendedBlockId,
    };
  }

  if (virtualBenchSensor) {
    return {
      kind,
      online: true,
      hasPhysicalHardware: false,
      source: "virtual_bench_sensor",
      statusLabel: "虚拟台架传感器（未装实体传感器）",
      badgeText: `${shortName} 台架虚拟`,
      providerNodeIds: [],
      recommendedBlockId,
    };
  }

  return {
    kind,
    online: false,
    hasPhysicalHardware: false,
    source: "missing",
    statusLabel: "未装传感器（盲飞离线）",
    badgeText: `${shortName}离线 — ${offlineInstallHint}`,
    providerNodeIds: [],
    recommendedBlockId,
  };
}

export function detectMountedSensors(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  options?: DetectMountedSensorsOptions,
): MountedSensorCapabilities {
  const virtualBenchSensor = Boolean(options?.virtualBenchSensor);
  const flatNodes = collectAssemblyNodesRecursive(ws, assembly);

  const imuExplicit: string[] = [];
  const imuBuiltin: string[] = [];
  const altExplicit: string[] = [];
  const altBuiltin: string[] = [];
  const encExplicit: string[] = [];
  const encBuiltin: string[] = [];

  for (const item of flatNodes) {
    const idLow = item.id.toLowerCase();
    const textLow = `${item.id} ${item.label} ${item.model}`.toLowerCase();

    if (isDiscreteIndustrialSwitch(idLow, textLow)) {
      continue;
    }

    // 1. Explicit mountable sensor atomic blocks
    const isImuBlock =
      idLow.startsWith("sensor_imu_6dof") ||
      textLow.includes("6轴 mems") ||
      textLow.includes("姿态陀螺仪") ||
      /\bimu\b/.test(textLow);
    if (isImuBlock) {
      imuExplicit.push(item.path);
    }

    const isAltBlock =
      idLow.startsWith("sensor_altimeter_lidar") ||
      textLow.includes("激光测距高度计") ||
      textLow.includes("高度计") ||
      /\baltimeter\b/.test(textLow);
    if (isAltBlock) {
      altExplicit.push(item.path);
    }

    const isEncBlock =
      idLow.startsWith("sensor_rotary_encoder") ||
      textLow.includes("高精度磁编码器") ||
      textLow.includes("磁编码器") ||
      textLow.includes("旋转测速编码器") ||
      /\b(rotary_encoder|wheel_encoder|encoder)\b/.test(textLow) ||
      textLow.includes("编码器");
    if (isEncBlock) {
      encExplicit.push(item.path);
    }

    // 2. Built-in avionics / sensor suites on flagship & reference templates
    const isSuite = isGenericBuiltinSensorSuiteNode(idLow, textLow);
    if (!isImuBlock && (isSuite || /\bgyro\b/.test(textLow) || textLow.includes("陀螺"))) {
      imuBuiltin.push(item.path);
    }

    if (
      !isAltBlock &&
      (isSuite ||
        idLow.includes("radome") ||
        idLow.includes("flir") ||
        idLow.includes("nav_sensor") ||
        textLow.includes("激光雷达") ||
        textLow.includes("气象雷达") ||
        textLow.includes("雷达整流罩") ||
        textLow.includes("光电搜救") ||
        /\b(lidar|radome|flir)\b/.test(textLow))
    ) {
      altBuiltin.push(item.path);
    }

    if (
      !isEncBlock &&
      (isSuite ||
        idLow.includes("nav_sensor") ||
        idLow.includes("stereo_cam") ||
        textLow.includes("双目") ||
        textLow.includes("激光雷达") ||
        textLow.includes("里程计") ||
        /\b(odometry|tachometer|stereo_cam)\b/.test(textLow))
    ) {
      encBuiltin.push(item.path);
    }
  }

  const imu = buildChannelCapability({
    kind: "imu",
    shortName: "IMU",
    offlineInstallHint: "请在自由拼装加装 6轴 IMU",
    recommendedBlockId: "sensor_imu_6dof",
    explicitIds: imuExplicit,
    builtinIds: imuBuiltin,
    virtualBenchSensor,
  });

  const altimeter = buildChannelCapability({
    kind: "altimeter",
    shortName: "高度计",
    offlineInstallHint: "请在自由拼装加装激光高度计",
    recommendedBlockId: "sensor_altimeter_lidar",
    explicitIds: altExplicit,
    builtinIds: altBuiltin,
    virtualBenchSensor,
  });

  const encoder = buildChannelCapability({
    kind: "encoder",
    shortName: "编码器",
    offlineInstallHint: "请在自由拼装加装高精度磁编码器",
    recommendedBlockId: "sensor_rotary_encoder",
    explicitIds: encExplicit,
    builtinIds: encBuiltin,
    virtualBenchSensor,
  });

  const anyPhysical =
    imu.hasPhysicalHardware || altimeter.hasPhysicalHardware || encoder.hasPhysicalHardware;
  const allPhysical =
    imu.hasPhysicalHardware && altimeter.hasPhysicalHardware && encoder.hasPhysicalHardware;

  const summaryStatusLabel = allPhysical
    ? "已装实体传感器"
    : anyPhysical
      ? "已装实体传感器（部分通道在线）"
      : virtualBenchSensor
        ? "虚拟台架传感器（未装实体传感器）"
        : "未装传感器（盲飞离线）";

  const availableMetrics = SENSOR_METRICS.filter((metric) => {
    const hw = SENSOR_METRIC_CATALOG[metric].hardwareKind;
    if (hw === "imu") return imu.online;
    if (hw === "altimeter") return altimeter.online;
    return encoder.online;
  });

  const mountedSensorNodeIds = [
    ...new Set([
      ...imu.providerNodeIds,
      ...altimeter.providerNodeIds,
      ...encoder.providerNodeIds,
    ]),
  ];

  return {
    hasImu: imu.online,
    hasAltimeter: altimeter.online,
    hasEncoder: encoder.online,
    virtualBenchSensor,
    summaryStatusLabel,
    imu,
    altimeter,
    encoder,
    availableMetrics,
    mountedSensorNodeIds,
  };
}

export function withVirtualBenchSensor(
  capabilities: MountedSensorCapabilities,
  virtualBenchSensor: boolean,
): MountedSensorCapabilities {
  if (capabilities.virtualBenchSensor === virtualBenchSensor) return capabilities;
  const rebuild = (
    ch: SensorChannelCapability,
    shortName: string,
    offlineHint: string,
  ): SensorChannelCapability => {
    if (ch.hasPhysicalHardware) return ch;
    if (virtualBenchSensor) {
      return {
        ...ch,
        online: true,
        source: "virtual_bench_sensor",
        statusLabel: "虚拟台架传感器（未装实体传感器）",
        badgeText: `${shortName} 台架虚拟`,
      };
    }
    return {
      ...ch,
      online: false,
      source: "missing",
      statusLabel: "未装传感器（盲飞离线）",
      badgeText: `${shortName}离线 — ${offlineHint}`,
    };
  };

  const imu = rebuild(capabilities.imu, "IMU", "请在自由拼装加装 6轴 IMU");
  const altimeter = rebuild(capabilities.altimeter, "高度计", "请在自由拼装加装激光高度计");
  const encoder = rebuild(capabilities.encoder, "编码器", "请在自由拼装加装高精度磁编码器");

  const anyPhysical =
    imu.hasPhysicalHardware || altimeter.hasPhysicalHardware || encoder.hasPhysicalHardware;
  const allPhysical =
    imu.hasPhysicalHardware && altimeter.hasPhysicalHardware && encoder.hasPhysicalHardware;

  const summaryStatusLabel = allPhysical
    ? "已装实体传感器"
    : anyPhysical
      ? "已装实体传感器（部分通道在线）"
      : virtualBenchSensor
        ? "虚拟台架传感器（未装实体传感器）"
        : "未装传感器（盲飞离线）";

  const availableMetrics = SENSOR_METRICS.filter((metric) => {
    const hw = SENSOR_METRIC_CATALOG[metric].hardwareKind;
    if (hw === "imu") return imu.online;
    if (hw === "altimeter") return altimeter.online;
    return encoder.online;
  });

  return {
    ...capabilities,
    hasImu: imu.online,
    hasAltimeter: altimeter.online,
    hasEncoder: encoder.online,
    virtualBenchSensor,
    summaryStatusLabel,
    imu,
    altimeter,
    encoder,
    availableMetrics,
  };
}

// ==========================================
// 3. Zod 闭环控制连线 Schema (Sensor -> PID -> Actuator)
// ==========================================

export const ACTUATOR_SEMANTIC_PATTERNS = [
  "single",
  "all_velocity",
  "all_thrust",
  "coaxial_collective",
  "coaxial_yaw_diff",
  "pitch_gimbal",
  "roll_gimbal",
] as const;

export type ActuatorSemanticPattern = (typeof ACTUATOR_SEMANTIC_PATTERNS)[number];

export const ACTUATOR_PATTERN_LABELS: Record<ActuatorSemanticPattern, string> = {
  single: "单路指定执行器",
  all_velocity: "全部速度电机（四轮/多轴同步）",
  all_thrust: "全部推力室通道",
  coaxial_collective: "共轴双旋翼总距（反扭等量加减速）",
  coaxial_yaw_diff: "共轴双旋翼差动（偏航反扭锁尾）",
  pitch_gimbal: "俯仰矢量舵机 (TVC Pitch)",
  roll_gimbal: "横滚矢量舵机 (TVC Roll)",
};

const finiteNum = z.number("请填写有限数值").finite("请填写有限数值");
const nonNegFinite = z.number("请填写非负有限数值").finite("请填写有限数值").min(0, "增益不能为负数").max(10_000, "增益超出安全范围");
const signSchema = z.union([z.literal(1), z.literal(-1)]);

export const actuatorBindingTargetSchema = z.strictObject({
  actuatorIndex: z.number().int().min(0).max(127),
  sign: signSchema,
});

export type MatchedActuatorTarget = z.infer<typeof actuatorBindingTargetSchema>;

export const sensorMetricSchema = z.enum(SENSOR_METRICS);

export const pidControlLoopSchema = z.strictObject({
  id: z.string().trim().min(1, "闭环通道 ID 不能为空").max(80),
  enabled: z.boolean(),
  label: z.string().trim().min(1, "闭环通道名称不能为空").max(120),
  sensorMetric: sensorMetricSchema,
  setpoint: finiteNum.min(-10_000).max(10_000),
  kp: nonNegFinite,
  ki: nonNegFinite,
  kd: nonNegFinite,
  actuatorIndex: z.number().int().min(-1).max(127),
  actuatorPattern: z.enum(ACTUATOR_SEMANTIC_PATTERNS).optional(),
  actuatorBindings: z.array(actuatorBindingTargetSchema).max(32).optional(),
  sign: signSchema,
  trimBase: finiteNum.min(-10_000).max(10_000).optional(),
  integralLimit: z.number("请填写积分限幅").finite().positive("积分限幅须大于 0").max(10_000),
});

export type PidControlLoop = z.infer<typeof pidControlLoopSchema>;

export const controlWiringConfigSchema = z.strictObject({
  enabled: z.boolean(),
  presetId: z.string().trim().min(1).max(80).optional(),
  virtualBenchSensor: z.boolean().optional(),
  loops: z
    .array(pidControlLoopSchema)
    .max(24, "闭环控制通道最多支持 24 路")
    .refine((items) => new Set(items.map((item) => item.id)).size === items.length, "闭环通道标识重复"),
});

export type ControlWiringConfig = z.infer<typeof controlWiringConfigSchema>;

export function parsePidControlLoop(input: unknown): PidControlLoop {
  return pidControlLoopSchema.parse(input);
}

export function parseControlWiringConfig(input: unknown): ControlWiringConfig {
  return controlWiringConfigSchema.parse(input);
}

export function createEmptyControlWiringConfig(): ControlWiringConfig {
  return {
    enabled: false,
    loops: [],
  };
}

// ==========================================
// 4. 执行器语义匹配与一键闭环预设生成
// ==========================================

export interface ControlActuatorDescriptor {
  readonly name: string;
  readonly unit: string;
  readonly range: readonly [number, number] | null;
  readonly index?: number;
  readonly label?: string;
  readonly nodePath?: string;
  readonly mode?: "actuated" | "velocity" | "thrust";
}

function isVelocityActuator(act: ControlActuatorDescriptor): boolean {
  return act.mode === "velocity" || act.unit === "rad/s";
}

function isThrustActuator(act: ControlActuatorDescriptor): boolean {
  return act.mode === "thrust" || act.unit === "N";
}

function isRotaryPositionActuator(act: ControlActuatorDescriptor): boolean {
  return (act.mode === "actuated" || act.mode === undefined) && act.unit === "rad";
}

function flipSign(s: 1 | -1): 1 | -1 {
  return s === 1 ? -1 : 1;
}

export function matchActuatorsForLoop(
  loop: Pick<PidControlLoop, "actuatorIndex" | "sign" | "actuatorPattern" | "actuatorBindings">,
  actuators: readonly ControlActuatorDescriptor[],
): readonly MatchedActuatorTarget[] {
  if (actuators.length === 0) return [];

  if (loop.actuatorBindings && loop.actuatorBindings.length > 0) {
    const valid = loop.actuatorBindings.filter(
      (b) => Number.isInteger(b.actuatorIndex) && b.actuatorIndex >= 0 && b.actuatorIndex < actuators.length,
    );
    if (valid.length > 0) return valid;
  }

  const pattern = loop.actuatorPattern ?? "single";
  if (pattern === "all_velocity") {
    const hits = actuators
      .map((act, idx) => (isVelocityActuator(act) ? { actuatorIndex: idx, sign: loop.sign } : null))
      .filter((x): x is MatchedActuatorTarget => x !== null);
    if (hits.length > 0) return hits;
  } else if (pattern === "all_thrust") {
    const hits = actuators
      .map((act, idx) => (isThrustActuator(act) ? { actuatorIndex: idx, sign: loop.sign } : null))
      .filter((x): x is MatchedActuatorTarget => x !== null);
    if (hits.length > 0) return hits;
  } else if (pattern === "coaxial_collective") {
    const thrustHits = actuators
      .map((act, idx) => (isThrustActuator(act) ? { actuatorIndex: idx, sign: loop.sign } : null))
      .filter((x): x is MatchedActuatorTarget => x !== null);
    if (thrustHits.length > 0) return thrustHits;

    const velIndices = actuators
      .map((act, idx) => (isVelocityActuator(act) ? idx : -1))
      .filter((idx) => idx >= 0);
    if (velIndices.length >= 2) {
      return velIndices.map((actIdx, order) => {
        const act = actuators[actIdx]!;
        const txt = `${act.name} ${act.label ?? ""} ${act.nodePath ?? ""}`.toLowerCase();
        const isUpperOrCounter =
          txt.includes("upper") || txt.includes("上旋翼") || txt.includes("逆转") || order % 2 === 1;
        return {
          actuatorIndex: actIdx,
          sign: isUpperOrCounter ? flipSign(loop.sign) : loop.sign,
        };
      });
    }
    if (velIndices.length === 1) {
      return [{ actuatorIndex: velIndices[0]!, sign: loop.sign }];
    }
  } else if (pattern === "coaxial_yaw_diff") {
    const velIndices = actuators
      .map((act, idx) => (isVelocityActuator(act) ? idx : -1))
      .filter((idx) => idx >= 0);
    if (velIndices.length > 0) {
      return velIndices.map((actIdx) => ({ actuatorIndex: actIdx, sign: loop.sign }));
    }
  } else if (pattern === "pitch_gimbal") {
    const radIndices = actuators
      .map((act, idx) => (isRotaryPositionActuator(act) ? idx : -1))
      .filter((idx) => idx >= 0);
    const preferred = radIndices.find((idx) => {
      const txt = `${actuators[idx]!.name} ${actuators[idx]!.label ?? ""}`.toLowerCase();
      return !txt.includes("roll") && !txt.includes("横滚");
    });
    const picked = preferred ?? radIndices[0];
    if (picked !== undefined) {
      return [{ actuatorIndex: picked, sign: loop.sign }];
    }
  } else if (pattern === "roll_gimbal") {
    const radIndices = actuators
      .map((act, idx) => (isRotaryPositionActuator(act) ? idx : -1))
      .filter((idx) => idx >= 0);
    const explicitRoll = radIndices.find((idx) => {
      const txt = `${actuators[idx]!.name} ${actuators[idx]!.label ?? ""}`.toLowerCase();
      return txt.includes("roll") || txt.includes("横滚") || txt.includes("_x");
    });
    const picked = explicitRoll ?? (radIndices.length >= 2 ? radIndices[1] : undefined);
    if (picked !== undefined) {
      return [{ actuatorIndex: picked, sign: loop.sign }];
    }
  }

  if (loop.actuatorIndex >= 0 && loop.actuatorIndex < actuators.length) {
    return [{ actuatorIndex: loop.actuatorIndex, sign: loop.sign }];
  }
  return [];
}

export type ControlPresetId =
  | "rocket_attitude_hover"
  | "coaxial_yaw_altitude"
  | "rover_cruise_speed";

export interface ControlWiringPreset {
  readonly id: ControlPresetId;
  readonly title: string;
  readonly shortTitle: string;
  readonly summary: string;
  readonly requiredSensors: readonly SensorHardwareKind[];
  readonly missingSensors: readonly SensorHardwareKind[];
  readonly applicable: boolean;
  readonly recommended: boolean;
  readonly config: ControlWiringConfig;
}

export function buildRecommendedControlPresets(
  actuators: readonly ControlActuatorDescriptor[],
  capabilities: MountedSensorCapabilities,
): readonly ControlWiringPreset[] {
  const thrustIndices = actuators
    .map((act, idx) => (isThrustActuator(act) ? idx : -1))
    .filter((idx) => idx >= 0);
  const velIndices = actuators
    .map((act, idx) => (isVelocityActuator(act) ? idx : -1))
    .filter((idx) => idx >= 0);
  const radIndices = actuators
    .map((act, idx) => (isRotaryPositionActuator(act) ? idx : -1))
    .filter((idx) => idx >= 0);

  const hasWheelLikeVel = velIndices.some((idx) => {
    const txt = `${actuators[idx]!.name} ${actuators[idx]!.label ?? ""} ${actuators[idx]!.nodePath ?? ""}`.toLowerCase();
    return txt.includes("wheel") || txt.includes("hub") || txt.includes("轮") || txt.includes("胎");
  });
  const isRoverTopology = hasWheelLikeVel || (velIndices.length >= 3 && radIndices.length === 0 && thrustIndices.length === 0);
  const isRocketTopology = !isRoverTopology && radIndices.length >= 1 && (thrustIndices.length >= 1 || velIndices.length >= 1);
  const isCoaxialTopology =
    !isRoverTopology &&
    !isRocketTopology &&
    (velIndices.length >= 1 || thrustIndices.length >= 1);

  const missingFor = (kinds: readonly SensorHardwareKind[]): SensorHardwareKind[] =>
    kinds.filter((k) => {
      if (k === "imu") return !capabilities.hasImu;
      if (k === "altimeter") return !capabilities.hasAltimeter;
      return !capabilities.hasEncoder;
    });

  // 1. 火箭姿态自稳 + 定高悬停
  const rocketLoops: PidControlLoop[] = [];
  const pitchGimbalIdx = radIndices[0] ?? 0;
  const pitchBindings = matchActuatorsForLoop(
    { actuatorIndex: pitchGimbalIdx, sign: -1, actuatorPattern: "pitch_gimbal" },
    actuators,
  );
  rocketLoops.push({
    id: "rocket_pitch_tvc",
    enabled: true,
    label: "IMU 俯仰自稳 → TVC 喷管摆角",
    sensorMetric: "pitch_deg",
    setpoint: 0,
    kp: 0.055,
    ki: 0.006,
    kd: 0.016,
    actuatorIndex: pitchBindings[0]?.actuatorIndex ?? pitchGimbalIdx,
    actuatorPattern: "pitch_gimbal",
    ...(pitchBindings.length > 0 ? { actuatorBindings: [...pitchBindings] } : {}),
    sign: -1,
    integralLimit: 8,
  });

  const rollBindings = matchActuatorsForLoop(
    { actuatorIndex: radIndices[1] ?? -1, sign: -1, actuatorPattern: "roll_gimbal" },
    actuators,
  );
  if (rollBindings.length > 0 && rollBindings[0]!.actuatorIndex !== pitchBindings[0]?.actuatorIndex) {
    rocketLoops.push({
      id: "rocket_roll_tvc",
      enabled: true,
      label: "IMU 横滚自稳 → TVC 横滚舵机",
      sensorMetric: "roll_deg",
      setpoint: 0,
      kp: 0.055,
      ki: 0.006,
      kd: 0.016,
      actuatorIndex: rollBindings[0]!.actuatorIndex,
      actuatorPattern: "roll_gimbal",
      actuatorBindings: [...rollBindings],
      sign: -1,
      integralLimit: 8,
    });
  }

  if (thrustIndices.length > 0) {
    const thrBindings = matchActuatorsForLoop(
      { actuatorIndex: thrustIndices[0]!, sign: 1, actuatorPattern: "all_thrust" },
      actuators,
    );
    const maxF = actuators[thrustIndices[0]!]?.range?.[1] ?? 95;
    const hoverTrimN = Number(Math.min(maxF * 0.55, Math.max(8, maxF * 0.24)).toFixed(2));
    rocketLoops.push({
      id: "rocket_alt_hold",
      enabled: true,
      label: "激光高度计 → 主发推力定高",
      sensorMetric: "altitude_m",
      setpoint: 1.0,
      kp: 24,
      ki: 12,
      kd: 18,
      actuatorIndex: thrustIndices[0]!,
      actuatorPattern: "all_thrust",
      actuatorBindings: [...thrBindings],
      sign: 1,
      trimBase: hoverTrimN,
      integralLimit: 18,
    });
  } else {
    const pumpIdx = velIndices[0] ?? 0;
    const pumpBindings = matchActuatorsForLoop(
      { actuatorIndex: pumpIdx, sign: 1, actuatorPattern: "all_velocity" },
      actuators,
    );
    rocketLoops.push({
      id: "rocket_alt_pump",
      enabled: true,
      label: "激光高度计 → 电泵转速定高",
      sensorMetric: "altitude_m",
      setpoint: 1.0,
      kp: 4.8,
      ki: 2.6,
      kd: 3.8,
      actuatorIndex: pumpBindings[0]?.actuatorIndex ?? pumpIdx,
      actuatorPattern: "all_velocity",
      ...(pumpBindings.length > 0 ? { actuatorBindings: [...pumpBindings] } : {}),
      sign: 1,
      trimBase: 3.2,
      integralLimit: 6,
    });
  }

  // 2. 共轴直升机航向锁尾 + 定高
  const coaxialLoops: PidControlLoop[] = [];
  const coaxCollectiveBindings = matchActuatorsForLoop(
    { actuatorIndex: thrustIndices[0] ?? velIndices[0] ?? 0, sign: 1, actuatorPattern: "coaxial_collective" },
    actuators,
  );
  if (thrustIndices.length > 0) {
    const maxLiftN = actuators[thrustIndices[0]!]?.range?.[1] ?? 60;
    coaxialLoops.push({
      id: "coax_alt_lift",
      enabled: true,
      label: "激光高度计 → 双旋翼总距升力",
      sensorMetric: "altitude_m",
      setpoint: 1.0,
      kp: 22,
      ki: 10,
      kd: 16,
      actuatorIndex: thrustIndices[0]!,
      actuatorPattern: "coaxial_collective",
      actuatorBindings: [...coaxCollectiveBindings],
      sign: 1,
      trimBase: Number((maxLiftN * 0.24).toFixed(2)),
      integralLimit: 15,
    });
  } else {
    coaxialLoops.push({
      id: "coax_alt_omega",
      enabled: true,
      label: "激光高度计 → 双旋翼总距转速",
      sensorMetric: "altitude_m",
      setpoint: 1.0,
      kp: 4.5,
      ki: 2.4,
      kd: 3.8,
      actuatorIndex: coaxCollectiveBindings[0]?.actuatorIndex ?? (velIndices[0] ?? 0),
      actuatorPattern: "coaxial_collective",
      ...(coaxCollectiveBindings.length > 0 ? { actuatorBindings: [...coaxCollectiveBindings] } : {}),
      sign: 1,
      trimBase: 4.8,
      integralLimit: 5.5,
    });
  }

  const coaxYawBindings = matchActuatorsForLoop(
    { actuatorIndex: velIndices[0] ?? 0, sign: -1, actuatorPattern: "coaxial_yaw_diff" },
    actuators,
  );
  coaxialLoops.push({
    id: "coax_yaw_lock",
    enabled: true,
    label: "IMU 偏航角速度 → 差动反扭锁尾",
    sensorMetric: "yaw_rate_dps",
    setpoint: 0,
    kp: 0.08,
    ki: 0.02,
    kd: 0.008,
    actuatorIndex: coaxYawBindings[0]?.actuatorIndex ?? (velIndices[0] ?? 0),
    actuatorPattern: "coaxial_yaw_diff",
    ...(coaxYawBindings.length > 0 ? { actuatorBindings: [...coaxYawBindings] } : {}),
    sign: -1,
    ...(thrustIndices.length > 0 && velIndices.length > 0 ? { trimBase: 16 } : {}),
    integralLimit: 25,
  });

  if (radIndices.length > 0) {
    const swashIdx = radIndices[0]!;
    coaxialLoops.push({
      id: "coax_pitch_swash",
      enabled: true,
      label: "IMU 俯仰倾角 → 倾斜盘姿态配平",
      sensorMetric: "pitch_deg",
      setpoint: 0,
      kp: 0.045,
      ki: 0.004,
      kd: 0.014,
      actuatorIndex: swashIdx,
      actuatorPattern: "pitch_gimbal",
      actuatorBindings: [{ actuatorIndex: swashIdx, sign: -1 }],
      sign: -1,
      integralLimit: 8,
    });
  }

  // 3. 四驱小车坡道定速巡航
  const roverBindings = matchActuatorsForLoop(
    { actuatorIndex: velIndices[0] ?? 0, sign: 1, actuatorPattern: "all_velocity" },
    actuators,
  );
  const roverLoops: PidControlLoop[] = [
    {
      id: "rover_speed_cruise",
      enabled: true,
      label: "磁编码器车速 → 四轮电机定速巡航",
      sensorMetric: "forward_speed_ms",
      setpoint: 0.4,
      kp: 14,
      ki: 8,
      kd: 0.6,
      actuatorIndex: roverBindings[0]?.actuatorIndex ?? (velIndices[0] ?? 0),
      actuatorPattern: "all_velocity",
      ...(roverBindings.length > 0 ? { actuatorBindings: [...roverBindings] } : {}),
      sign: 1,
      trimBase: 5.5,
      integralLimit: 4,
    },
  ];

  const rocketReq: readonly SensorHardwareKind[] = ["imu", "altimeter"];
  const coaxReq: readonly SensorHardwareKind[] = ["imu", "altimeter"];
  const roverReq: readonly SensorHardwareKind[] = ["encoder"];

  return [
    {
      id: "rocket_attitude_hover",
      title: "火箭姿态自稳 + 定高悬停",
      shortTitle: "火箭自稳悬停",
      summary: "IMU 俯仰/横滚 → PID → TVC 喷管摆角 · 激光高度计 → PID → 电泵转速/推力",
      requiredSensors: rocketReq,
      missingSensors: missingFor(rocketReq),
      applicable: actuators.length > 0 && (radIndices.length > 0 || thrustIndices.length > 0 || velIndices.length > 0),
      recommended: isRocketTopology,
      config: {
        enabled: true,
        presetId: "rocket_attitude_hover",
        loops: rocketLoops,
      },
    },
    {
      id: "coaxial_yaw_altitude",
      title: "共轴直升机航向锁尾 + 定高",
      shortTitle: "共轴锁尾定高",
      summary: "IMU 偏航角速度 → 差动反扭 · 激光高度计 → 双旋翼总距转速",
      requiredSensors: coaxReq,
      missingSensors: missingFor(coaxReq),
      applicable: actuators.length > 0 && (velIndices.length > 0 || thrustIndices.length > 0),
      recommended: isCoaxialTopology,
      config: {
        enabled: true,
        presetId: "coaxial_yaw_altitude",
        loops: coaxialLoops,
      },
    },
    {
      id: "rover_cruise_speed",
      title: "四驱小车坡道定速巡航",
      shortTitle: "四驱坡道巡航",
      summary: "高精度磁编码器车速 → PID → 四轮轮毂电机同步转速",
      requiredSensors: roverReq,
      missingSensors: missingFor(roverReq),
      applicable: velIndices.length > 0,
      recommended: isRoverTopology,
      config: {
        enabled: true,
        presetId: "rover_cruise_speed",
        loops: roverLoops,
      },
    },
  ];
}

// ==========================================
// 5. 纯函数 WebWorker 安全实时观测解算与 PID 步进器
// ==========================================

export interface SensorObservation {
  readonly pitch_deg: number;
  readonly roll_deg: number;
  readonly tilt_deg: number;
  readonly pitch_rate_dps: number;
  readonly roll_rate_dps: number;
  readonly yaw_rate_dps: number;
  readonly altitude_m: number;
  readonly vertical_speed_ms: number;
  readonly forward_speed_ms: number;
  readonly wheel_omega_rads: number;
}

const RAD_TO_DEG = 180 / Math.PI;
const DEFAULT_WHEEL_RADIUS_M = 0.042;

function cleanZero(v: number): number {
  if (!Number.isFinite(v) || Math.abs(v) < 1e-12) return 0;
  return v;
}

export function extractKinematicsObservation(
  rootQuatWxyz: readonly [number, number, number, number],
  rootPosM: readonly [number, number, number],
  rootLinVelMS: readonly [number, number, number],
  rootAngVelRadS: readonly [number, number, number],
  initialAltitudeM: number,
  measuredWheelOmegaRadS?: number,
): SensorObservation {
  const rawW = Number.isFinite(rootQuatWxyz[0]) ? rootQuatWxyz[0] : 1;
  const rawX = Number.isFinite(rootQuatWxyz[1]) ? rootQuatWxyz[1] : 0;
  const rawY = Number.isFinite(rootQuatWxyz[2]) ? rootQuatWxyz[2] : 0;
  const rawZ = Number.isFinite(rootQuatWxyz[3]) ? rootQuatWxyz[3] : 0;
  const qNorm = Math.hypot(rawW, rawX, rawY, rawZ);
  const qw = qNorm > 1e-9 ? rawW / qNorm : 1;
  const qx = qNorm > 1e-9 ? rawX / qNorm : 0;
  const qy = qNorm > 1e-9 ? rawY / qNorm : 0;
  const qz = qNorm > 1e-9 ? rawZ / qNorm : 0;

  // Body +X (forward) axis in world frame
  const fx = 1 - 2 * (qy * qy + qz * qz);
  const fy = 2 * (qx * qy + qw * qz);
  const fz = 2 * (qx * qz - qw * qy);

  // Z-components of body +Y and +Z axes in world frame
  const yz = 2 * (qy * qz + qw * qx);
  const uz = Math.max(-1, Math.min(1, 1 - 2 * (qx * qx + qy * qy)));

  // Body-frame pitch (+ around +Y tilts nose +X) and roll (+ around +X tilts +Y up)
  const pitch_deg = cleanZero(Math.atan2(-fz, uz) * RAD_TO_DEG);
  const roll_deg = cleanZero(Math.atan2(yz, uz) * RAD_TO_DEG);
  const tilt_deg = cleanZero(Math.acos(uz) * RAD_TO_DEG);

  const wx = Number.isFinite(rootAngVelRadS[0]) ? rootAngVelRadS[0] : 0;
  const wy = Number.isFinite(rootAngVelRadS[1]) ? rootAngVelRadS[1] : 0;
  const wz = Number.isFinite(rootAngVelRadS[2]) ? rootAngVelRadS[2] : 0;

  const roll_rate_dps = cleanZero(wx * RAD_TO_DEG);
  const pitch_rate_dps = cleanZero(wy * RAD_TO_DEG);
  const yaw_rate_dps = cleanZero(wz * RAD_TO_DEG);

  const posZ = Number.isFinite(rootPosM[2]) ? rootPosM[2] : 0;
  const baseAlt = Number.isFinite(initialAltitudeM) ? initialAltitudeM : 0;
  const altitude_m = cleanZero(posZ - baseAlt);

  const vx = Number.isFinite(rootLinVelMS[0]) ? rootLinVelMS[0] : 0;
  const vy = Number.isFinite(rootLinVelMS[1]) ? rootLinVelMS[1] : 0;
  const vz = Number.isFinite(rootLinVelMS[2]) ? rootLinVelMS[2] : 0;

  const vertical_speed_ms = cleanZero(vz);
  const forward_speed_ms = cleanZero(vx * fx + vy * fy + vz * fz);
  const wheel_omega_rads =
    measuredWheelOmegaRadS !== undefined && Number.isFinite(measuredWheelOmegaRadS)
      ? cleanZero(measuredWheelOmegaRadS)
      : cleanZero(forward_speed_ms / DEFAULT_WHEEL_RADIUS_M);

  return {
    pitch_deg,
    roll_deg,
    tilt_deg,
    pitch_rate_dps,
    roll_rate_dps,
    yaw_rate_dps,
    altitude_m,
    vertical_speed_ms,
    forward_speed_ms,
    wheel_omega_rads,
  };
}

export interface LoopPidSlotState {
  integral: number;
  prevMeasured?: number;
}

export interface PidRuntimeState {
  slots: Record<string, LoopPidSlotState>;
}

export function createPidRuntimeState(): PidRuntimeState {
  return { slots: {} };
}

export function resetPidRuntimeState(state: PidRuntimeState): void {
  state.slots = {};
}

export type LoopTelemetryStatus = "active" | "sensor_missing" | "saturated" | "disabled";

export interface LoopLiveTelemetry {
  readonly loopId: string;
  readonly label: string;
  readonly sensorMetric: SensorMetric;
  readonly measured: number;
  readonly setpoint: number;
  readonly error: number;
  readonly outputDelta: number;
  readonly effectiveControl?: number;
  readonly matchedActuatorIndices: readonly number[];
  readonly status: LoopTelemetryStatus;
  readonly sensorOffline: boolean;
  readonly diagnostic?: string;
}

function clampToRange(value: number, bounds: readonly [number, number] | null | undefined): number {
  if (!bounds) return value;
  return Math.max(bounds[0], Math.min(bounds[1], value));
}

function resolveRuntimeTargets(
  loop: PidControlLoop,
  controlCount: number,
  actuatorRanges: readonly ([number, number] | null)[],
): readonly MatchedActuatorTarget[] {
  if (controlCount <= 0) return [];
  if (loop.actuatorBindings && loop.actuatorBindings.length > 0) {
    const valid = loop.actuatorBindings.filter(
      (b) => Number.isInteger(b.actuatorIndex) && b.actuatorIndex >= 0 && b.actuatorIndex < controlCount,
    );
    if (valid.length > 0) return valid;
  }

  const pattern = loop.actuatorPattern ?? "single";
  if (pattern === "all_velocity" || pattern === "coaxial_yaw_diff") {
    const symmetricIndices: number[] = [];
    for (let i = 0; i < controlCount; i++) {
      const r = actuatorRanges[i];
      if (!r || (r[0] < -1 && r[1] > 1)) symmetricIndices.push(i);
    }
    if (symmetricIndices.length > 0) {
      return symmetricIndices.map((idx) => ({ actuatorIndex: idx, sign: loop.sign }));
    }
  } else if (pattern === "coaxial_collective") {
    const posOnlyIndices: number[] = [];
    const symIndices: number[] = [];
    for (let i = 0; i < controlCount; i++) {
      const r = actuatorRanges[i];
      if (r && r[0] >= 0 && r[1] > 1) posOnlyIndices.push(i);
      else if (!r || (r[0] < -1 && r[1] > 1)) symIndices.push(i);
    }
    if (posOnlyIndices.length > 0) {
      return posOnlyIndices.map((idx) => ({ actuatorIndex: idx, sign: loop.sign }));
    }
    if (symIndices.length >= 2) {
      return symIndices.map((idx, order) => ({
        actuatorIndex: idx,
        sign: order % 2 === 1 ? flipSign(loop.sign) : loop.sign,
      }));
    }
  } else if (pattern === "all_thrust") {
    const thrustLike: number[] = [];
    for (let i = 0; i < controlCount; i++) {
      const r = actuatorRanges[i];
      if (r && r[0] >= 0 && r[1] > 1) thrustLike.push(i);
    }
    if (thrustLike.length > 0) {
      return thrustLike.map((idx) => ({ actuatorIndex: idx, sign: loop.sign }));
    }
  }

  if (loop.actuatorIndex >= 0 && loop.actuatorIndex < controlCount) {
    return [{ actuatorIndex: loop.actuatorIndex, sign: loop.sign }];
  }
  return [];
}

function isSensorOnlineForMetric(
  metric: SensorMetric,
  capabilities: MountedSensorCapabilities,
  virtualOverride?: boolean,
): boolean {
  if (virtualOverride || capabilities.virtualBenchSensor) return true;
  const hw = SENSOR_METRIC_CATALOG[metric].hardwareKind;
  if (hw === "imu") return capabilities.hasImu;
  if (hw === "altimeter") return capabilities.hasAltimeter;
  return capabilities.hasEncoder;
}

export function stepControlWiring(
  state: PidRuntimeState,
  config: ControlWiringConfig,
  obs: SensorObservation,
  capabilities: MountedSensorCapabilities,
  baseControls: readonly number[],
  actuatorRanges: readonly ([number, number] | null)[],
  dtS: number,
): { controls: number[]; telemetry: readonly LoopLiveTelemetry[] } {
  const controlCount = Math.max(baseControls.length, actuatorRanges.length);
  const controls = Array.from({ length: controlCount }, (_, i) => {
    const raw = baseControls[i] ?? 0;
    return clampToRange(Number.isFinite(raw) ? raw : 0, actuatorRanges[i]);
  });

  const safeDt = Number.isFinite(dtS) && dtS > 0 ? Math.min(0.5, dtS) : 0;
  const trimAssigned = new Set<number>();
  const telemetry: LoopLiveTelemetry[] = [];

  for (const loop of config.loops) {
    const meta = SENSOR_METRIC_CATALOG[loop.sensorMetric];
    const measured = obs[loop.sensorMetric];
    const setpoint = loop.setpoint;
    const error = cleanZero(setpoint - measured);

    if (!config.enabled || !loop.enabled) {
      delete state.slots[loop.id];
      telemetry.push({
        loopId: loop.id,
        label: loop.label,
        sensorMetric: loop.sensorMetric,
        measured,
        setpoint,
        error,
        outputDelta: 0,
        matchedActuatorIndices: [],
        status: "disabled",
        sensorOffline: false,
      });
      continue;
    }

    const online = isSensorOnlineForMetric(
      loop.sensorMetric,
      capabilities,
      config.virtualBenchSensor,
    );
    if (!online) {
      delete state.slots[loop.id];
      telemetry.push({
        loopId: loop.id,
        label: loop.label,
        sensorMetric: loop.sensorMetric,
        measured,
        setpoint,
        error,
        outputDelta: 0,
        matchedActuatorIndices: [],
        status: "sensor_missing",
        sensorOffline: true,
        diagnostic: meta.missingDiagnostic,
      });
      continue;
    }

    const targets = resolveRuntimeTargets(loop, controlCount, actuatorRanges);
    if (targets.length === 0) {
      delete state.slots[loop.id];
      telemetry.push({
        loopId: loop.id,
        label: loop.label,
        sensorMetric: loop.sensorMetric,
        measured,
        setpoint,
        error,
        outputDelta: 0,
        matchedActuatorIndices: [],
        status: "disabled",
        sensorOffline: false,
        diagnostic: "当前模型没有与该闭环通道匹配的目标执行器",
      });
      continue;
    }

    const slot = state.slots[loop.id] ?? { integral: 0 };
    const limit = Math.max(1e-6, Math.abs(loop.integralLimit));

    // Derivative-on-measurement: dTerm = -Kd * d(measured)/dt => zero setpoint kick on sudden setpoint changes!
    const dMeasuredDt =
      slot.prevMeasured !== undefined && Number.isFinite(slot.prevMeasured) && safeDt > 1e-9
        ? (measured - slot.prevMeasured) / safeDt
        : 0;
    const pTerm = loop.kp * error;
    const dTerm = -loop.kd * dMeasuredDt;

    let candidateIntegral =
      loop.ki > 0 && safeDt > 0
        ? Math.max(-limit, Math.min(limit, slot.integral + error * safeDt))
        : 0;

    const isUnidirectionalThrottle =
      (loop.sensorMetric === "altitude_m" || loop.sensorMetric === "vertical_speed_ms") &&
      loop.trimBase !== undefined &&
      loop.trimBase >= 0;
    const effectiveRangeFor = (
      sign: 1 | -1,
      rawRange: readonly [number, number] | null | undefined,
    ): readonly [number, number] | null | undefined => {
      if (!isUnidirectionalThrottle || !rawRange) return rawRange;
      return sign > 0
        ? [Math.max(0, rawRange[0]), rawRange[1]]
        : [rawRange[0], Math.min(0, rawRange[1])];
    };

    // Pre-check saturation on primary target for conditional anti-windup clamping
    const primary = targets[0]!;
    const primaryIdx = primary.actuatorIndex;
    const primaryRange = effectiveRangeFor(primary.sign, actuatorRanges[primaryIdx]);
    const primaryBaseline =
      loop.trimBase !== undefined && !trimAssigned.has(primaryIdx)
        ? primary.sign * loop.trimBase
        : controls[primaryIdx]!;
    const candidateRawPid = pTerm + loop.ki * candidateIntegral + dTerm;
    const candidateUnclamped = primaryBaseline + primary.sign * candidateRawPid;

    if (primaryRange) {
      const overHigh = candidateUnclamped > primaryRange[1] + 1e-6;
      const underLow = candidateUnclamped < primaryRange[0] - 1e-6;
      const pushesHigher = primary.sign * loop.ki * error > 0;
      const pushesLower = primary.sign * loop.ki * error < 0;
      if ((overHigh && pushesHigher) || (underLow && pushesLower)) {
        candidateIntegral = Math.max(-limit, Math.min(limit, slot.integral));
      }
    }

    state.slots[loop.id] = {
      integral: candidateIntegral,
      prevMeasured: measured,
    };

    const finalRawPid = pTerm + loop.ki * candidateIntegral + dTerm;
    let anySaturated = false;
    let primaryDelta = 0;
    let primaryEffective: number | undefined;

    for (let tIdx = 0; tIdx < targets.length; tIdx++) {
      const target = targets[tIdx]!;
      const actIdx = target.actuatorIndex;
      const range = effectiveRangeFor(target.sign, actuatorRanges[actIdx]);

      const baseline =
        loop.trimBase !== undefined && !trimAssigned.has(actIdx)
          ? target.sign * loop.trimBase
          : controls[actIdx]!;
      if (loop.trimBase !== undefined) {
        trimAssigned.add(actIdx);
      }

      const unclamped = baseline + target.sign * finalRawPid;
      const clamped = clampToRange(unclamped, range);
      if (Math.abs(unclamped - clamped) > 1e-6) {
        anySaturated = true;
      }

      controls[actIdx] = clamped;
      if (tIdx === 0) {
        primaryDelta = cleanZero(clamped - baseline);
        primaryEffective = cleanZero(clamped);
      }
    }

    telemetry.push({
      loopId: loop.id,
      label: loop.label,
      sensorMetric: loop.sensorMetric,
      measured,
      setpoint,
      error,
      outputDelta: primaryDelta,
      ...(primaryEffective !== undefined ? { effectiveControl: primaryEffective } : {}),
      matchedActuatorIndices: targets.map((t) => t.actuatorIndex),
      status: anySaturated ? "saturated" : "active",
      sensorOffline: false,
    });
  }

  return { controls, telemetry };
}
