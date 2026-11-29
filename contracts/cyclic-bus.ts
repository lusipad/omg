import type { ResolvedTwinSystem } from "./system-twin";
import { packageKey } from "./twin-device";
import type { TwinWorkspace } from "./twin-simulation";

export const OMG_CYCLIC_BUS_MAGIC = 0x47594342;
export const OMG_CYCLIC_BUS_VERSION = 1;
export const OMG_MAX_CYCLIC_AXES = 16;

export const OMG_HEADER_BYTES = 64;
export const OMG_AXIS_TX_PDO_BYTES = 48;
export const OMG_AXIS_RX_PDO_BYTES = 32;
export const OMG_TX_AXES_OFFSET = OMG_HEADER_BYTES;
export const OMG_RX_AXES_OFFSET = OMG_TX_AXES_OFFSET + OMG_MAX_CYCLIC_AXES * OMG_AXIS_TX_PDO_BYTES; // 832
export const OMG_PROCESS_IMAGE_BYTES = OMG_RX_AXES_OFFSET + OMG_MAX_CYCLIC_AXES * OMG_AXIS_RX_PDO_BYTES; // 1344

/** CiA 402 (IEC 61800-7-201) Controlword (0x6040) bit masks */
export const CIA402_CW = {
  SWITCH_ON: 1 << 0,
  ENABLE_VOLTAGE: 1 << 1,
  QUICK_STOP: 1 << 2,
  ENABLE_OPERATION: 1 << 3,
  FAULT_RESET: 1 << 7,
  HALT: 1 << 8,
  CMD_DISABLE_VOLTAGE: 0x0000,
  CMD_QUICK_STOP: 0x0002,
  CMD_SHUTDOWN: 0x0006,
  CMD_SWITCH_ON: 0x0007,
  CMD_ENABLE_OPERATION: 0x000f,
} as const;

/** CiA 402 Statusword (0x6041) bit masks */
export const CIA402_SW = {
  READY_TO_SWITCH_ON: 1 << 0,
  SWITCHED_ON: 1 << 1,
  OPERATION_ENABLED: 1 << 2,
  FAULT: 1 << 3,
  VOLTAGE_ENABLED: 1 << 4,
  QUICK_STOP: 1 << 5,
  SWITCH_ON_DISABLED: 1 << 6,
  WARNING: 1 << 7,
  TARGET_REACHED: 1 << 10,
  INTERNAL_LIMIT_ACTIVE: 1 << 11,
  FOLLOWING_ERROR: 1 << 13,
} as const;

/** CiA 402 Modes of Operation (0x6060) */
export const OMG_OP_MODE = {
  DISABLED: 0,
  HM: 6,
  CSP: 8,
  CSV: 9,
  CST: 10,
} as const;
export type OmgOpModeCode = (typeof OMG_OP_MODE)[keyof typeof OMG_OP_MODE];

/** CiA 402 Touch Probe Function (0x60B8) & Status (0x60B9) */
export const OMG_TOUCH_PROBE = {
  CTRL_ENABLE_PROBE1: 1 << 0,
  CTRL_CONTINUOUS: 1 << 1,
  CTRL_POS_EDGE: 1 << 4,
  CTRL_NEG_EDGE: 1 << 5,
  STATUS_ENABLED: 1 << 0,
  STATUS_POS_LATCHED: 1 << 1,
  STATUS_NEG_LATCHED: 1 << 2,
} as const;

/** CiA 402 Standard Error Codes (0x603F) */
export const OMG_DRIVE_ERROR = {
  NONE: 0x0000,
  OVER_CURRENT: 0x2310,
  BRAKE_INTERLOCK: 0x7121,
  FOLLOWING_ERROR: 0x8611,
  POSITIVE_OVERTRAVEL: 0x8612,
  NEGATIVE_OVERTRAVEL: 0x8613,
} as const;

export type Cia402DriveState =
  | "switch_on_disabled"
  | "ready_to_switch_on"
  | "switched_on"
  | "operation_enabled"
  | "quick_stop_active"
  | "fault";

export interface Cia402AxisTracker {
  state: Cia402DriveState;
  errorCode: number;
  prevFaultResetBit: boolean;
  touchProbeArmed: boolean;
  touchProbeStatus: number;
  latchCount: number;
  touchProbePos: number;
}

export interface OmgMstHandshakeSnapshot {
  readonly mCode: number;
  readonly tCode: number;
  readonly cncStrobe: number;
  readonly plcAck: number;
  readonly flags: number;
}

export interface OmgAxisRxPdoSnapshot {
  readonly controlWord: number;
  readonly opMode: number;
  readonly touchProbeCtrl: number;
  readonly probeDiChannel: number;
  readonly targetPos: number;
  readonly velFf: number;
  readonly torqueFf: number;
}

export interface OmgAxisTxPdoSnapshot {
  readonly statusWord: number;
  readonly errorCode: number;
  readonly touchProbeStatus: number;
  readonly latchCount: number;
  readonly actualPos: number;
  readonly actualVel: number;
  readonly actualTorque: number;
  readonly followingError: number;
  readonly touchProbePos: number;
}

/**
 * Zero-copy binary view over `OmgProcessImage` (1344 bytes, little-endian).
 * Can wrap either a standalone `ArrayBuffer` / `SharedArrayBuffer` or a slice
 * inside `WebAssembly.Memory.buffer` exported by a C++ PLCopen / CNC module.
 */
export class OmgProcessImageView {
  readonly buffer: ArrayBufferLike;
  readonly byteOffset: number;
  private readonly view: DataView;

  constructor(buffer?: ArrayBufferLike, byteOffset = 0) {
    const buf = buffer ?? new ArrayBuffer(OMG_PROCESS_IMAGE_BYTES);
    if (byteOffset < 0 || byteOffset % 8 !== 0 || byteOffset + OMG_PROCESS_IMAGE_BYTES > buf.byteLength) {
      throw new Error(
        `OmgProcessImage 缓冲区对齐或长度无效（需要 8 字节对齐且至少 ${OMG_PROCESS_IMAGE_BYTES} 字节）。`,
      );
    }
    this.buffer = buf;
    this.byteOffset = byteOffset;
    this.view = new DataView(buf, byteOffset, OMG_PROCESS_IMAGE_BYTES);
  }

  initHeader(axisCount: number, cyclePeriodS: number): void {
    if (!Number.isInteger(axisCount) || axisCount < 1 || axisCount > OMG_MAX_CYCLIC_AXES) {
      throw new Error(`周期总线轴数须在 1..${OMG_MAX_CYCLIC_AXES} 之间。`);
    }
    if (!Number.isFinite(cyclePeriodS) || cyclePeriodS <= 0) {
      throw new Error("通信周期 cyclePeriodS 必须为正有限数。");
    }
    new Uint8Array(this.buffer, this.byteOffset, OMG_PROCESS_IMAGE_BYTES).fill(0);
    this.view.setUint32(0, OMG_CYCLIC_BUS_MAGIC, true);
    this.view.setUint16(4, OMG_CYCLIC_BUS_VERSION, true);
    this.view.setUint16(6, axisCount, true);
    this.setCycleTime(0n, 0, cyclePeriodS);
  }

  verifyHeader(): { axisCount: number; cyclePeriodS: number } {
    const magic = this.view.getUint32(0, true);
    const version = this.view.getUint16(4, true);
    if (magic !== OMG_CYCLIC_BUS_MAGIC || version !== OMG_CYCLIC_BUS_VERSION) {
      throw new Error(
        `OmgProcessImage 协议头不匹配（magic=0x${magic.toString(16)}, version=${version}）。`,
      );
    }
    return {
      axisCount: this.view.getUint16(6, true),
      cyclePeriodS: this.view.getFloat64(24, true),
    };
  }

  setCycleTime(cycleIndex: bigint, simTimeS: number, cyclePeriodS?: number): void {
    this.view.setBigUint64(8, cycleIndex, true);
    this.view.setFloat64(16, simTimeS, true);
    if (cyclePeriodS !== undefined) {
      this.view.setFloat64(24, cyclePeriodS, true);
    }
  }

  get cycleIndex(): bigint {
    return this.view.getBigUint64(8, true);
  }

  get simTimeS(): number {
    return this.view.getFloat64(16, true);
  }

  get diBits(): bigint {
    return this.view.getBigUint64(32, true);
  }

  set diBits(bits: bigint) {
    this.view.setBigUint64(32, BigInt.asUintN(64, bits), true);
  }

  get doBits(): bigint {
    return this.view.getBigUint64(40, true);
  }

  set doBits(bits: bigint) {
    this.view.setBigUint64(40, BigInt.asUintN(64, bits), true);
  }

  getDiBit(bitIndex: number): boolean {
    if (bitIndex < 0 || bitIndex >= 64) return false;
    return ((this.diBits >> BigInt(bitIndex)) & 1n) === 1n;
  }

  setDiBit(bitIndex: number, on: boolean): void {
    if (bitIndex < 0 || bitIndex >= 64) return;
    const mask = 1n << BigInt(bitIndex);
    this.diBits = on ? (this.diBits | mask) : (this.diBits & ~mask);
  }

  getDoBit(bitIndex: number): boolean {
    if (bitIndex < 0 || bitIndex >= 64) return false;
    return ((this.doBits >> BigInt(bitIndex)) & 1n) === 1n;
  }

  setDoBit(bitIndex: number, on: boolean): void {
    if (bitIndex < 0 || bitIndex >= 64) return;
    const mask = 1n << BigInt(bitIndex);
    this.doBits = on ? (this.doBits | mask) : (this.doBits & ~mask);
  }

  readMst(): OmgMstHandshakeSnapshot {
    return {
      mCode: this.view.getUint16(48, true),
      tCode: this.view.getUint16(50, true),
      cncStrobe: this.view.getUint8(52),
      plcAck: this.view.getUint8(53),
      flags: this.view.getUint16(54, true),
    };
  }

  writeMst(mst: Partial<OmgMstHandshakeSnapshot>): void {
    if (mst.mCode !== undefined) this.view.setUint16(48, mst.mCode & 0xffff, true);
    if (mst.tCode !== undefined) this.view.setUint16(50, mst.tCode & 0xffff, true);
    if (mst.cncStrobe !== undefined) this.view.setUint8(52, mst.cncStrobe & 0xff);
    if (mst.plcAck !== undefined) this.view.setUint8(53, mst.plcAck & 0xff);
    if (mst.flags !== undefined) this.view.setUint16(54, mst.flags & 0xffff, true);
  }

  readTxAxis(axisIndex: number): OmgAxisTxPdoSnapshot {
    this.assertAxisIndex(axisIndex);
    const base = OMG_TX_AXES_OFFSET + axisIndex * OMG_AXIS_TX_PDO_BYTES;
    return {
      statusWord: this.view.getUint16(base, true),
      errorCode: this.view.getUint16(base + 2, true),
      touchProbeStatus: this.view.getUint16(base + 4, true),
      latchCount: this.view.getUint16(base + 6, true),
      actualPos: this.view.getFloat64(base + 8, true),
      actualVel: this.view.getFloat64(base + 16, true),
      actualTorque: this.view.getFloat64(base + 24, true),
      followingError: this.view.getFloat64(base + 32, true),
      touchProbePos: this.view.getFloat64(base + 40, true),
    };
  }

  writeTxAxis(axisIndex: number, tx: OmgAxisTxPdoSnapshot): void {
    this.assertAxisIndex(axisIndex);
    const base = OMG_TX_AXES_OFFSET + axisIndex * OMG_AXIS_TX_PDO_BYTES;
    this.view.setUint16(base, tx.statusWord & 0xffff, true);
    this.view.setUint16(base + 2, tx.errorCode & 0xffff, true);
    this.view.setUint16(base + 4, tx.touchProbeStatus & 0xffff, true);
    this.view.setUint16(base + 6, tx.latchCount & 0xffff, true);
    this.view.setFloat64(base + 8, tx.actualPos, true);
    this.view.setFloat64(base + 16, tx.actualVel, true);
    this.view.setFloat64(base + 24, tx.actualTorque, true);
    this.view.setFloat64(base + 32, tx.followingError, true);
    this.view.setFloat64(base + 40, tx.touchProbePos, true);
  }

  readRxAxis(axisIndex: number): OmgAxisRxPdoSnapshot {
    this.assertAxisIndex(axisIndex);
    const base = OMG_RX_AXES_OFFSET + axisIndex * OMG_AXIS_RX_PDO_BYTES;
    return {
      controlWord: this.view.getUint16(base, true),
      opMode: this.view.getUint8(base + 2),
      touchProbeCtrl: this.view.getUint8(base + 3),
      probeDiChannel: this.view.getUint8(base + 4),
      targetPos: this.view.getFloat64(base + 8, true),
      velFf: this.view.getFloat64(base + 16, true),
      torqueFf: this.view.getFloat64(base + 24, true),
    };
  }

  writeRxAxis(axisIndex: number, rx: Partial<OmgAxisRxPdoSnapshot>): void {
    this.assertAxisIndex(axisIndex);
    const base = OMG_RX_AXES_OFFSET + axisIndex * OMG_AXIS_RX_PDO_BYTES;
    if (rx.controlWord !== undefined) this.view.setUint16(base, rx.controlWord & 0xffff, true);
    if (rx.opMode !== undefined) this.view.setUint8(base + 2, rx.opMode & 0xff);
    if (rx.touchProbeCtrl !== undefined) this.view.setUint8(base + 3, rx.touchProbeCtrl & 0xff);
    if (rx.probeDiChannel !== undefined) this.view.setUint8(base + 4, rx.probeDiChannel & 0xff);
    if (rx.targetPos !== undefined) this.view.setFloat64(base + 8, rx.targetPos, true);
    if (rx.velFf !== undefined) this.view.setFloat64(base + 16, rx.velFf, true);
    if (rx.torqueFf !== undefined) this.view.setFloat64(base + 24, rx.torqueFf, true);
  }

  private assertAxisIndex(axisIndex: number): void {
    if (!Number.isInteger(axisIndex) || axisIndex < 0 || axisIndex >= OMG_MAX_CYCLIC_AXES) {
      throw new Error(`轴索引 ${axisIndex} 超出范围 [0..${OMG_MAX_CYCLIC_AXES - 1}]。`);
    }
  }
}

export function createCia402Tracker(initialPos = 0): Cia402AxisTracker {
  return {
    state: "switch_on_disabled",
    errorCode: OMG_DRIVE_ERROR.NONE,
    prevFaultResetBit: false,
    touchProbeArmed: false,
    touchProbeStatus: 0,
    latchCount: 0,
    touchProbePos: initialPos,
  };
}

export interface Cia402StepCheckOptions {
  readonly followingErrorAbs?: number;
  readonly maxFollowingError?: number;
  readonly posHardLimitHit?: boolean;
  readonly negHardLimitHit?: boolean;
  readonly requireBrakeReleased?: boolean;
  readonly brakeReleased?: boolean;
  readonly targetReached?: boolean;
}

/**
 * Evaluates one CiA 402 state-machine transition and returns the updated `0x6041` Statusword.
 */
export function stepCia402StateMachine(
  tracker: Cia402AxisTracker,
  controlWord: number,
  checks?: Cia402StepCheckOptions,
): number {
  const faultResetBit = (controlWord & CIA402_CW.FAULT_RESET) !== 0;
  const risingFaultReset = faultResetBit && !tracker.prevFaultResetBit;
  tracker.prevFaultResetBit = faultResetBit;

  // Hardware & closed-loop fault detection while power stage is active
  if (tracker.state === "operation_enabled" || tracker.state === "quick_stop_active") {
    if (checks?.requireBrakeReleased && !checks.brakeReleased) {
      tracker.state = "fault";
      tracker.errorCode = OMG_DRIVE_ERROR.BRAKE_INTERLOCK;
    } else if (
      checks?.maxFollowingError !== undefined &&
      checks.followingErrorAbs !== undefined &&
      checks.followingErrorAbs > checks.maxFollowingError
    ) {
      tracker.state = "fault";
      tracker.errorCode = OMG_DRIVE_ERROR.FOLLOWING_ERROR;
    }
  }

  const swOn = (controlWord & CIA402_CW.SWITCH_ON) !== 0;
  const enVolt = (controlWord & CIA402_CW.ENABLE_VOLTAGE) !== 0;
  const qStopInactive = (controlWord & CIA402_CW.QUICK_STOP) !== 0;
  const enOp = (controlWord & CIA402_CW.ENABLE_OPERATION) !== 0;

  switch (tracker.state) {
    case "fault":
      if (risingFaultReset) {
        tracker.state = "switch_on_disabled";
        tracker.errorCode = OMG_DRIVE_ERROR.NONE;
      }
      break;
    case "switch_on_disabled":
      if (!swOn && enVolt && qStopInactive) {
        tracker.state = "ready_to_switch_on";
      } else if (swOn && enVolt && qStopInactive && enOp) {
        // Fast single-cycle enable convenience (0x000F from disabled when no fault)
        tracker.state = "operation_enabled";
      }
      break;
    case "ready_to_switch_on":
      if (!enVolt || !qStopInactive) {
        tracker.state = "switch_on_disabled";
      } else if (swOn && enOp) {
        tracker.state = "operation_enabled";
      } else if (swOn) {
        tracker.state = "switched_on";
      }
      break;
    case "switched_on":
      if (!enVolt || !qStopInactive) {
        tracker.state = "switch_on_disabled";
      } else if (!swOn) {
        tracker.state = "ready_to_switch_on";
      } else if (enOp) {
        tracker.state = "operation_enabled";
      }
      break;
    case "operation_enabled":
      if (!enVolt) {
        tracker.state = "switch_on_disabled";
      } else if (!qStopInactive) {
        tracker.state = "quick_stop_active";
      } else if (!swOn) {
        tracker.state = "ready_to_switch_on";
      } else if (!enOp) {
        tracker.state = "switched_on";
      }
      break;
    case "quick_stop_active":
      if (!enVolt) {
        tracker.state = "switch_on_disabled";
      } else if (qStopInactive && swOn && enOp) {
        tracker.state = "operation_enabled";
      }
      break;
  }

  let sw = 0;
  switch (tracker.state) {
    case "switch_on_disabled":
      sw = CIA402_SW.SWITCH_ON_DISABLED;
      break;
    case "ready_to_switch_on":
      sw = CIA402_SW.READY_TO_SWITCH_ON | CIA402_SW.QUICK_STOP;
      break;
    case "switched_on":
      sw = CIA402_SW.READY_TO_SWITCH_ON | CIA402_SW.SWITCHED_ON | CIA402_SW.VOLTAGE_ENABLED | CIA402_SW.QUICK_STOP;
      break;
    case "operation_enabled":
      sw =
        CIA402_SW.READY_TO_SWITCH_ON |
        CIA402_SW.SWITCHED_ON |
        CIA402_SW.OPERATION_ENABLED |
        CIA402_SW.VOLTAGE_ENABLED |
        CIA402_SW.QUICK_STOP;
      break;
    case "quick_stop_active":
      sw = CIA402_SW.READY_TO_SWITCH_ON | CIA402_SW.SWITCHED_ON | CIA402_SW.OPERATION_ENABLED | CIA402_SW.VOLTAGE_ENABLED;
      break;
    case "fault":
      sw = CIA402_SW.FAULT;
      break;
  }

  if (checks?.targetReached) sw |= CIA402_SW.TARGET_REACHED;
  if (checks?.posHardLimitHit || checks?.negHardLimitHit) sw |= CIA402_SW.INTERNAL_LIMIT_ACTIVE;
  if (tracker.errorCode === OMG_DRIVE_ERROR.FOLLOWING_ERROR) sw |= CIA402_SW.FOLLOWING_ERROR;
  return sw;
}

/**
 * Updates CiA 402 Touch Probe (`0x60B8` / `0x60B9` / `0x60BA`) with sub-millisecond
 * linear interpolation across an integration substep where a sensor crosses threshold.
 */
export function updateTouchProbeLatch(
  tracker: Cia402AxisTracker,
  touchProbeCtrl: number,
  edge: { kind: "pos" | "neg"; prevPos: number; currPos: number; fraction: number } | null,
): boolean {
  const enabled = (touchProbeCtrl & OMG_TOUCH_PROBE.CTRL_ENABLE_PROBE1) !== 0;
  if (!enabled) {
    tracker.touchProbeArmed = false;
    tracker.touchProbeStatus = 0;
    return false;
  }

  const continuous = (touchProbeCtrl & OMG_TOUCH_PROBE.CTRL_CONTINUOUS) !== 0;
  if ((tracker.touchProbeStatus & OMG_TOUCH_PROBE.STATUS_ENABLED) === 0) {
    tracker.touchProbeArmed = true;
    tracker.touchProbeStatus = OMG_TOUCH_PROBE.STATUS_ENABLED;
  } else if (continuous) {
    tracker.touchProbeArmed = true;
  }

  if (!edge || !tracker.touchProbeArmed) return false;

  const wantPos = (touchProbeCtrl & OMG_TOUCH_PROBE.CTRL_POS_EDGE) !== 0;
  const wantNeg = (touchProbeCtrl & OMG_TOUCH_PROBE.CTRL_NEG_EDGE) !== 0;
  const matched = (edge.kind === "pos" && wantPos) || (edge.kind === "neg" && wantNeg);
  if (!matched) return false;

  const alpha = Math.max(0, Math.min(1, edge.fraction));
  tracker.touchProbePos = edge.prevPos + alpha * (edge.currPos - edge.prevPos);
  tracker.latchCount = (tracker.latchCount + 1) & 0xffff;
  tracker.touchProbeStatus =
    OMG_TOUCH_PROBE.STATUS_ENABLED |
    (edge.kind === "pos" ? OMG_TOUCH_PROBE.STATUS_POS_LATCHED : OMG_TOUCH_PROBE.STATUS_NEG_LATCHED);
  if (!continuous) {
    tracker.touchProbeArmed = false;
  }
  return true;
}

/**
 * Computes exact crossing fraction alpha in [0, 1] for a position-threshold sensor
 * between substeps `p0` and `p1`. Returns `null` if no transition occurred.
 */
export function detectThresholdCrossing(
  prevTriggered: boolean,
  currTriggered: boolean,
  thresholdMm: number,
  prevPosMm: number,
  currPosMm: number,
): { kind: "pos" | "neg"; prevPos: number; currPos: number; fraction: number } | null {
  if (prevTriggered === currTriggered) return null;
  const span = currPosMm - prevPosMm;
  const fraction = Math.abs(span) > 1e-12 ? Math.max(0, Math.min(1, (thresholdMm - prevPosMm) / span)) : 1;
  return {
    kind: currTriggered ? "pos" : "neg",
    prevPos: prevPosMm,
    currPos: currPosMm,
    fraction,
  };
}

/** Pluggable deterministic cyclic controller port (JS/TS, C++ PLCopen WASM, or CNC NCK WASM). */
export interface CyclicControllerPort {
  readonly name: string;
  readonly image?: OmgProcessImageView;
  init?(axisCount: number, cyclePeriodS: number, image: OmgProcessImageView): void;
  tick(image: OmgProcessImageView): void;
}

export interface AxisCommissioningSpec {
  readonly axisIndex: number;
  readonly axisId: string;
  readonly axisName: string;
  readonly driveModel: string;
  readonly motorModel: string;
  readonly screwModel: string;
  readonly leadMmPerRev: number;
  readonly polarityFactor: 1 | -1;
  readonly encoderBits: number;
  readonly countsPerMm: number;
  readonly rotorInertiaKgM2: number;
  readonly reflectedLoadInertiaKgM2: number;
  readonly totalInertiaKgM2: number;
  readonly inertiaRatio: number;
  readonly ratedTorqueNm: number;
  readonly ratedLinearForceN: number;
  readonly maxLinearVelocityMmS: number;
  readonly maxSafeAccelerationMmS2: number;
  readonly recommendedJerkMmS3: number;
}

export interface DiCommissioningSpec {
  readonly bitIndex: number;
  readonly channelId: string;
  readonly channelName: string;
  readonly filterMs: number;
  readonly sensorId: string | null;
  readonly axisId: string | null;
  readonly triggerPositionMm: number | null;
  readonly normallyClosed: boolean;
}

export interface ControllerCommissioningPack {
  readonly systemId: string;
  readonly systemName: string;
  readonly cyclePeriodMs: number;
  readonly axes: readonly AxisCommissioningSpec[];
  readonly diMap: readonly DiCommissioningSpec[];
}

/**
 * Derives physical sizing & motion limits from the twin workspace so external
 * C++ PLCopen / CNC projects never have to hand-calculate encoder scales,
 * reflected ball-screw inertias, or torque-bounded acceleration limits.
 */
export function deriveControllerCommissioningPack(
  workspace: TwinWorkspace,
  resolved: ResolvedTwinSystem,
  encoderBits = 23,
): ControllerCommissioningPack {
  const pkgByKey = new Map(workspace.packages.map((p) => [packageKey(p), p]));
  const pulsesPerRev = 2 ** encoderBits;

  const axes: AxisCommissioningSpec[] = resolved.axes.map((spec, idx) => {
    const p = spec.parameters;
    const drivePkg = pkgByKey.get(spec.axis.driveKey);
    const motorPkg = pkgByKey.get(spec.axis.motorKey);
    const screwPkg = pkgByKey.get(spec.axis.screwKey);

    const leadM = p.leadMmPerRev * 0.001;
    const mPerRad = leadM / (2 * Math.PI);
    const reflectedLoadInertiaKgM2 = p.tableMassKg * mPerRad * mPerRad;
    const totalInertiaKgM2 = p.rotorInertiaKgM2 + reflectedLoadInertiaKgM2;
    const inertiaRatio = reflectedLoadInertiaKgM2 / Math.max(1e-12, p.rotorInertiaKgM2);
    const ratedLinearForceN = p.ratedTorqueNm / Math.max(1e-9, mPerRad);
    const maxLinearVelocityMmS = (p.ratedSpeedRpm / 60) * p.leadMmPerRev;
    // 85% continuous torque safety margin converted to linear mm/s^2
    const maxSafeAccelerationMmS2 =
      0.85 * (p.ratedTorqueNm / Math.max(1e-12, totalInertiaKgM2)) * (p.leadMmPerRev / (2 * Math.PI));
    const recommendedJerkMmS3 = maxSafeAccelerationMmS2 * 20;

    return {
      axisIndex: idx,
      axisId: spec.axis.id,
      axisName: spec.axis.name,
      driveModel: drivePkg?.model ?? spec.axis.driveKey,
      motorModel: motorPkg?.model ?? spec.axis.motorKey,
      screwModel: screwPkg?.model ?? spec.axis.screwKey,
      leadMmPerRev: p.leadMmPerRev,
      polarityFactor: spec.factor,
      encoderBits,
      countsPerMm: (pulsesPerRev / p.leadMmPerRev) * spec.factor,
      rotorInertiaKgM2: p.rotorInertiaKgM2,
      reflectedLoadInertiaKgM2,
      totalInertiaKgM2,
      inertiaRatio,
      ratedTorqueNm: p.ratedTorqueNm,
      ratedLinearForceN,
      maxLinearVelocityMmS,
      maxSafeAccelerationMmS2,
      recommendedJerkMmS3,
    };
  });

  const sensorById = new Map(resolved.sensors.map((s) => [s.sensor.id, s]));
  const diMap: DiCommissioningSpec[] = resolved.diChannels.map((d, bitIndex) => {
    const wire = resolved.system.wires.find(
      (w) => w.to.kind === "di" && w.to.nodeId === d.di.id && w.from.kind === "sensor",
    );
    const sensor = wire && wire.from.kind === "sensor" ? sensorById.get(wire.from.nodeId) : undefined;
    return {
      bitIndex,
      channelId: d.di.id,
      channelName: d.di.name,
      filterMs: d.filterMs,
      sensorId: sensor?.sensor.id ?? null,
      axisId: sensor?.sensor.axisId ?? null,
      triggerPositionMm: sensor?.triggerPositionMm ?? null,
      normallyClosed: sensor?.normallyClosed ?? false,
    };
  });

  return {
    systemId: resolved.system.id,
    systemName: resolved.system.name,
    cyclePeriodMs: resolved.system.commStepMs,
    axes,
    diMap,
  };
}

function sanitizeCppIdent(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]+/g, "_").replace(/^([0-9])/, "_$1");
  return cleaned || "axis_0";
}

/**
 * Generates a standalone C++20 `constexpr` machine configuration header ready to
 * `#include` in an external C++ PLCopen Motion Control or CNC NCK repository.
 */
export function formatCppCommissioningHeader(pack: ControllerCommissioningPack): string {
  const ns = `omg_config_${sanitizeCppIdent(pack.systemId).toLowerCase()}`;
  const axisEntries = pack.axes
    .map(
      (a) => `    AxisSpec{
        .axis_index = ${a.axisIndex}u,
        .id = "${a.axisId}",
        .drive_model = "${a.driveModel}",
        .motor_model = "${a.motorModel}",
        .lead_mm_per_rev = ${a.leadMmPerRev.toFixed(6)},
        .polarity = ${a.polarityFactor},
        .counts_per_mm = ${a.countsPerMm.toFixed(3)},
        .rotor_inertia_kg_m2 = ${a.rotorInertiaKgM2.toExponential(6)},
        .reflected_load_inertia_kg_m2 = ${a.reflectedLoadInertiaKgM2.toExponential(6)},
        .inertia_ratio = ${a.inertiaRatio.toFixed(4)},
        .rated_torque_nm = ${a.ratedTorqueNm.toFixed(4)},
        .max_velocity_mm_s = ${a.maxLinearVelocityMmS.toFixed(3)},
        .max_safe_accel_mm_s2 = ${a.maxSafeAccelerationMmS2.toFixed(3)},
        .recommended_jerk_mm_s3 = ${a.recommendedJerkMmS3.toFixed(3)},
    }`,
    )
    .join(",\n");

  const diEntries = pack.diMap
    .map(
      (d) => `    DiChannelSpec{
        .bit_index = ${d.bitIndex}u,
        .id = "${d.channelId}",
        .filter_ms = ${d.filterMs.toFixed(2)},
        .trigger_pos_mm = ${(d.triggerPositionMm ?? 0).toFixed(4)},
        .normally_closed = ${d.normallyClosed ? "true" : "false"},
    }`,
    )
    .join(",\n");

  return `// Auto-generated by Gouyuan (构元) Digital Twin Platform
// System: ${pack.systemName} (${pack.systemId})
// Compatible with contracts/omg_cyclic_bus.h (CiA 402 + Cyclic I/O Process Image)
#pragma once

#include <array>
#include <cstdint>
#include "omg_cyclic_bus.h"

namespace ${ns} {

struct AxisSpec {
    uint16_t    axis_index;
    const char* id;
    const char* drive_model;
    const char* motor_model;
    double      lead_mm_per_rev;
    int32_t     polarity;
    double      counts_per_mm;
    double      rotor_inertia_kg_m2;
    double      reflected_load_inertia_kg_m2;
    double      inertia_ratio;
    double      rated_torque_nm;
    double      max_velocity_mm_s;
    double      max_safe_accel_mm_s2;
    double      recommended_jerk_mm_s3;
};

struct DiChannelSpec {
    uint16_t    bit_index;
    const char* id;
    double      filter_ms;
    double      trigger_pos_mm;
    bool        normally_closed;
};

inline constexpr uint16_t kAxisCount = ${pack.axes.length}u;
inline constexpr double   kCyclePeriodS = ${(pack.cyclePeriodMs / 1000).toFixed(6)};

inline constexpr std::array<AxisSpec, ${pack.axes.length}> kAxes = {{
${axisEntries}
}};

inline constexpr std::array<DiChannelSpec, ${pack.diMap.length}> kDiChannels = {{
${diEntries}
}};

} // namespace ${ns}
`;
}

export const OMG_CYCLIC_BUS_HEADER_SOURCE = `/*
 * omg_cyclic_bus.h — Gouyuan (构元) Virtual Plant Cyclic Co-Simulation C/C++ ABI
 *
 * Zero-dependency C99 / C++20 POD process image contract bridging external
 * deterministic controllers (C++ PLCopen Motion Control, CNC NCK interpolators,
 * SIL/HIL EtherCAT adapters) with Gouyuan's Modelica & MuJoCo physical plant.
 *
 * Alignment & Endianness:
 * - Little-endian IEEE-754 (native to wasm32, x86_64, aarch64).
 * - Every struct is naturally 8-byte aligned with explicit reserved padding;
 *   static assertions guarantee byte-for-byte parity with contracts/cyclic-bus.ts.
 */

#ifndef OMG_CYCLIC_BUS_H_
#define OMG_CYCLIC_BUS_H_

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define OMG_CYCLIC_BUS_MAGIC   0x47594342u /* "GYCB" */
#define OMG_CYCLIC_BUS_VERSION 1u
#define OMG_MAX_CYCLIC_AXES    16u

/* CiA 402 (IEC 61800-7-201) Controlword (0x6040) bits */
#define OMG_CW_SWITCH_ON        (1u << 0)
#define OMG_CW_ENABLE_VOLTAGE   (1u << 1)
#define OMG_CW_QUICK_STOP       (1u << 2) /* Low-active per CiA 402: 1 = normal, 0 = quick stop */
#define OMG_CW_ENABLE_OPERATION (1u << 3)
#define OMG_CW_HALT             (1u << 8)
#define OMG_CW_FAULT_RESET      (1u << 7)

/* Common CiA 402 Controlword commands */
#define OMG_CW_CMD_SHUTDOWN         0x0006u
#define OMG_CW_CMD_SWITCH_ON        0x0007u
#define OMG_CW_CMD_ENABLE_OPERATION 0x000Fu
#define OMG_CW_CMD_QUICK_STOP       0x0002u
#define OMG_CW_CMD_DISABLE_VOLTAGE  0x0000u

/* CiA 402 Statusword (0x6041) bits */
#define OMG_SW_READY_TO_SWITCH_ON    (1u << 0)
#define OMG_SW_SWITCHED_ON           (1u << 1)
#define OMG_SW_OPERATION_ENABLED     (1u << 2)
#define OMG_SW_FAULT                 (1u << 3)
#define OMG_SW_VOLTAGE_ENABLED       (1u << 4)
#define OMG_SW_QUICK_STOP            (1u << 5) /* 1 = not in quick stop */
#define OMG_SW_SWITCH_ON_DISABLED    (1u << 6)
#define OMG_SW_WARNING               (1u << 7)
#define OMG_SW_TARGET_REACHED        (1u << 10)
#define OMG_SW_INTERNAL_LIMIT_ACTIVE (1u << 11)
#define OMG_SW_FOLLOWING_ERROR       (1u << 13)

/* CiA 402 Modes of Operation (0x6060) */
typedef enum OmgOperationMode {
    OMG_OP_MODE_DISABLED = 0,
    OMG_OP_MODE_HM       = 6,  /* Homing mode */
    OMG_OP_MODE_CSP      = 8,  /* Cyclic Synchronous Position (PLCopen / CNC primary) */
    OMG_OP_MODE_CSV      = 9,  /* Cyclic Synchronous Velocity */
    OMG_OP_MODE_CST      = 10  /* Cyclic Synchronous Torque */
} OmgOperationMode;

/* CiA 402 Touch Probe Function (0x60B8) & Status (0x60B9) */
#define OMG_TP_ENABLE_PROBE1       (1u << 0)
#define OMG_TP_CONTINUOUS_TRIGGER  (1u << 1) /* 0 = single-shot, 1 = continuous */
#define OMG_TP_POS_EDGE_ENABLE     (1u << 4)
#define OMG_TP_NEG_EDGE_ENABLE     (1u << 5)

#define OMG_TP_STATUS_ENABLED      (1u << 0)
#define OMG_TP_STATUS_POS_LATCHED  (1u << 1)
#define OMG_TP_STATUS_NEG_LATCHED  (1u << 2)

/* Drive Fault Codes (0x603F) */
#define OMG_ERR_NONE               0x0000u
#define OMG_ERR_OVER_CURRENT       0x2310u
#define OMG_ERR_BRAKE_INTERLOCK    0x7121u
#define OMG_ERR_FOLLOWING_ERROR    0x8611u
#define OMG_ERR_POSITIVE_OVERTRAVEL 0x8612u
#define OMG_ERR_NEGATIVE_OVERTRAVEL 0x8613u

/* CNC <-> PLCopen M/S/T Auxiliary Function Handshake Slot (8 bytes) */
typedef struct OmgMstHandshake {
    uint16_t m_code;       /* Active M-code issued by CNC (e.g. 6 for M06), 0 = idle */
    uint16_t t_code;       /* Selected tool number Txx */
    uint8_t  cnc_strobe;   /* Incremented/toggled by CNC when requesting M/T execution */
    uint8_t  plc_ack;      /* Matched to cnc_strobe by PLCopen PMC once action completes */
    uint16_t flags;        /* Bit 0: spindle_at_speed, Bit 1: feed_hold, Bit 2: estop */
} OmgMstHandshake;

/* Controller -> Plant Cyclic Axis Command (RxPDO, 32 bytes) */
typedef struct OmgAxisRxPdo {
    uint16_t control_word;      /* 0x6040 */
    uint8_t  op_mode;           /* 0x6060 (OmgOperationMode) */
    uint8_t  touch_probe_ctrl;  /* 0x60B8 low byte */
    uint8_t  probe_di_channel;  /* DI bit index [0..63] wired as high-speed touch probe source */
    uint8_t  reserved[3];
    double   target_pos;        /* 0x607A engineering units (mm or deg) */
    double   vel_ff;            /* 0x60B1 velocity feedforward (mm/s or deg/s) */
    double   torque_ff;         /* 0x60B2 motor torque feedforward (N*m) */
} OmgAxisRxPdo;

/* Plant -> Controller Cyclic Axis Feedback (TxPDO, 48 bytes) */
typedef struct OmgAxisTxPdo {
    uint16_t status_word;        /* 0x6041 */
    uint16_t error_code;         /* 0x603F */
    uint16_t touch_probe_status; /* 0x60B9 */
    uint16_t latch_count;        /* Monotonic counter of probe latch events */
    double   actual_pos;         /* 0x6064 actual axis position (mm or deg) */
    double   actual_vel;         /* 0x606C actual axis velocity (mm/s or deg/s) */
    double   actual_torque;      /* 0x6077 actual motor electromagnetic torque (N*m) */
    double   following_error;    /* 0x60F4 (actual_pos - demand_pos) */
    double   touch_probe_pos;    /* 0x60BA sub-cycle interpolated latched position */
} OmgAxisTxPdo;

/* Full Deterministic Cyclic Process Image (1344 bytes) */
typedef struct OmgProcessImage {
    uint32_t        magic;                        /* Byte 0: OMG_CYCLIC_BUS_MAGIC */
    uint16_t        version;                      /* Byte 4: OMG_CYCLIC_BUS_VERSION */
    uint16_t        axis_count;                   /* Byte 6: Active axes [1..16] */
    uint64_t        cycle_index;                  /* Byte 8: Monotonic cycle counter */
    double          sim_time_s;                   /* Byte 16: Plant simulation time (s) */
    double          cycle_period_s;               /* Byte 24: Communication period (e.g. 0.001s) */
    uint64_t        di_bits;                      /* Byte 32: 64 filtered digital inputs (Plant -> PLC) */
    uint64_t        do_bits;                      /* Byte 40: 64 digital outputs (PLC -> Plant) */
    OmgMstHandshake mst;                          /* Byte 48: CNC <-> PLCopen auxiliary handshake */
    uint64_t        reserved_header;              /* Byte 56: Reserved (0) */
    OmgAxisTxPdo    tx_axes[OMG_MAX_CYCLIC_AXES]; /* Byte 64..831:  16 * 48 = 768 bytes */
    OmgAxisRxPdo    rx_axes[OMG_MAX_CYCLIC_AXES]; /* Byte 832..1343: 16 * 32 = 512 bytes */
} OmgProcessImage;

#if defined(__cplusplus)
static_assert(sizeof(OmgMstHandshake) == 8, "OmgMstHandshake must be 8 bytes");
static_assert(sizeof(OmgAxisRxPdo) == 32, "OmgAxisRxPdo must be 32 bytes");
static_assert(sizeof(OmgAxisTxPdo) == 48, "OmgAxisTxPdo must be 48 bytes");
static_assert(sizeof(OmgProcessImage) == 1344, "OmgProcessImage must be 1344 bytes");
#elif defined(__STDC_VERSION__) && __STDC_VERSION__ >= 201112L
_Static_assert(sizeof(OmgMstHandshake) == 8, "OmgMstHandshake must be 8 bytes");
_Static_assert(sizeof(OmgAxisRxPdo) == 32, "OmgAxisRxPdo must be 32 bytes");
_Static_assert(sizeof(OmgAxisTxPdo) == 48, "OmgAxisTxPdo must be 48 bytes");
_Static_assert(sizeof(OmgProcessImage) == 1344, "OmgProcessImage must be 1344 bytes");
#endif

/*
 * Standard WASM / Shared-Library Entrypoints for Pluggable Controllers:
 *
 *   OmgProcessImage* omg_controller_process_image(void);
 *   void omg_controller_init(uint32_t axis_count, double cycle_period_s);
 *   void omg_controller_tick(void);
 */

#ifdef __cplusplus
}
#endif

#endif /* OMG_CYCLIC_BUS_H_ */
`;
