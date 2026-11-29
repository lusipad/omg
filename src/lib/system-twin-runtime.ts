import {
  CIA402_CW,
  createCia402Tracker,
  detectThresholdCrossing,
  OMG_OP_MODE,
  OMG_PROCESS_IMAGE_BYTES,
  OMG_TOUCH_PROBE,
  OmgProcessImageView,
  stepCia402StateMachine,
  updateTouchProbeLatch,
  type CyclicControllerPort,
} from "@contracts/cyclic-bus";
import { FEED_TRACKING_KERNEL_REF } from "@contracts/model-registry";
import {
  requireReadySystem,
  type AxisFrameState,
  type AxisRunSummary,
  type ResolvedDiRuntimeSpec,
  type ResolvedSensorRuntimeSpec,
  type ResolvedTwinSystem,
  type RuntimeSignalEvent,
  type RuntimeTrace,
  type RuntimeTraceFrame,
  type TwinSystemAssembly,
} from "@contracts/system-twin";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import manifest from "../../public/modelica/runtime/feed-tracking-axis.json";
import { loadModelicaModule } from "./modelica-runtime";

interface TrackingFeedWasmExports extends WebAssembly.Exports {
  reset(...parameters: number[]): void;
  stepReference(seconds: number, fromMm: number, toMm: number): void;
  positionMm(): number;
  velocityMmS(): number;
  motorTorqueNm(): number;
  axialForceN(): number;
  angleDeg(): number;
  speedRpm(): number;
}

export interface WasmCyclicControllerExports {
  memory: WebAssembly.Memory;
  omg_controller_process_image(): number;
  omg_controller_init?(axisCount: number, cyclePeriodS: number): void;
  omg_controller_tick(): void;
}

/**
 * Wraps a compiled C/C++ WebAssembly controller module (e.g. C++ PLCopen Motion
 * Control or CNC NCK interpolator compiled against `contracts/omg_cyclic_bus.h`)
 * as a zero-copy `CyclicControllerPort`.
 */
export function createWasmCyclicController(
  instance: WebAssembly.Instance,
  name = "wasm-cyclic-controller",
): CyclicControllerPort {
  const exports = instance.exports as Partial<WasmCyclicControllerExports>;
  if (
    !(exports.memory instanceof WebAssembly.Memory) ||
    typeof exports.omg_controller_process_image !== "function" ||
    typeof exports.omg_controller_tick !== "function"
  ) {
    throw new Error(
      "WASM 控制器必须导出 memory、omg_controller_process_image() 与 omg_controller_tick()。",
    );
  }
  const memory = exports.memory;
  const getPtr = exports.omg_controller_process_image;
  const initFn = exports.omg_controller_init;
  const tickFn = exports.omg_controller_tick;

  const resolveView = (): OmgProcessImageView => {
    const ptr = getPtr() >>> 0;
    if (ptr % 8 !== 0 || ptr + OMG_PROCESS_IMAGE_BYTES > memory.buffer.byteLength) {
      throw new Error(`WASM 控制器返回的 OmgProcessImage 指针 0x${ptr.toString(16)} 越界或未按 8 字节对齐。`);
    }
    return new OmgProcessImageView(memory.buffer, ptr);
  };

  let cachedView = resolveView();

  const syncIntoWasm = (source: OmgProcessImageView) => {
    if (cachedView.buffer !== memory.buffer) {
      cachedView = resolveView();
    }
    if (source.buffer !== cachedView.buffer || source.byteOffset !== cachedView.byteOffset) {
      new Uint8Array(cachedView.buffer, cachedView.byteOffset, OMG_PROCESS_IMAGE_BYTES).set(
        new Uint8Array(source.buffer, source.byteOffset, OMG_PROCESS_IMAGE_BYTES),
      );
    }
  };

  const syncFromWasm = (target: OmgProcessImageView) => {
    if (cachedView.buffer !== memory.buffer) {
      cachedView = resolveView();
    }
    if (target.buffer !== cachedView.buffer || target.byteOffset !== cachedView.byteOffset) {
      new Uint8Array(target.buffer, target.byteOffset, OMG_PROCESS_IMAGE_BYTES).set(
        new Uint8Array(cachedView.buffer, cachedView.byteOffset, OMG_PROCESS_IMAGE_BYTES),
      );
    }
  };

  return {
    name,
    get image() {
      if (cachedView.buffer !== memory.buffer) {
        cachedView = resolveView();
      }
      return cachedView;
    },
    init(axisCount, cyclePeriodS, image) {
      syncIntoWasm(image);
      initFn?.(axisCount, cyclePeriodS);
      syncFromWasm(image);
    },
    tick(image) {
      syncIntoWasm(image);
      tickFn();
      syncFromWasm(image);
    },
  };
}

export interface IntegrateSystemTwinOptions {
  readonly externalController?: CyclicControllerPort;
  readonly maxFollowingErrorMm?: number;
  readonly requireBrakeDoInterlock?: boolean;
}

function isSensorTriggered(sensor: ResolvedSensorRuntimeSpec, positionMm: number): boolean {
  if (sensor.triggerMode === "positive_overtravel") {
    return positionMm >= sensor.triggerPositionMm;
  }
  if (sensor.triggerMode === "negative_overtravel") {
    return positionMm <= sensor.triggerPositionMm;
  }
  return Math.abs(positionMm - sensor.triggerPositionMm) <= sensor.senseDistanceMm;
}

function sensorThresholdMm(sensor: ResolvedSensorRuntimeSpec, prevPosMm: number): number {
  if (sensor.triggerMode === "window") {
    return prevPosMm <= sensor.triggerPositionMm
      ? sensor.triggerPositionMm - sensor.senseDistanceMm
      : sensor.triggerPositionMm + sensor.senseDistanceMm;
  }
  return sensor.triggerPositionMm;
}

function sensorVoltage(sensor: ResolvedSensorRuntimeSpec, triggered: boolean): number {
  return sensor.normallyClosed
    ? (triggered ? 0 : sensor.supplyVoltageV)
    : (triggered ? sensor.supplyVoltageV : 0);
}

function stepToward(current: number, target: number, maxStep: number): number {
  const delta = target - current;
  if (Math.abs(delta) <= maxStep) return target;
  return current + Math.sign(delta) * maxStep;
}

export function integrateSystemTwin(
  resolved: ResolvedTwinSystem,
  module: WebAssembly.Module,
  signal?: AbortSignal,
  options?: IntegrateSystemTwinOptions,
): RuntimeTrace {
  signal?.throwIfAborted();
  const { system } = resolved;
  const commStepMs = system.commStepMs;
  const dtS = commStepMs / 1000;
  const stepUs = manifest.integrator.stepUs;
  const substepsPerMs = 1000 / stepUs;
  if (!Number.isInteger(substepsPerMs) || substepsPerMs <= 0) {
    throw new Error("TrackingFeedAxis WASM 工件积分步长无效。");
  }
  const substeps = commStepMs * substepsPerMs;
  const subH = dtS / substeps;
  const totalTicks = Math.round(system.durationMs / commStepMs);

  const externalCtrl = options?.externalController;
  const busImage = externalCtrl?.image ?? new OmgProcessImageView();
  busImage.initHeader(resolved.axes.length, dtS);

  // Sensor lookup per axis for sub-millisecond TouchProbe hardware latch
  const sensorsByAxis = new Map<string, ResolvedSensorRuntimeSpec[]>();
  for (const s of resolved.sensors) {
    const list = sensorsByAxis.get(s.sensor.axisId) ?? [];
    list.push(s);
    sensorsByAxis.set(s.sensor.axisId, list);
  }

  // 初始化每个轴的 Modelica WASM 实例及 CiA 402 状态机
  const axisRuntimes = resolved.axes.map((spec, axisIndex) => {
    const model = new WebAssembly.Instance(module).exports as TrackingFeedWasmExports;
    const args = manifest.parameters.map(
      (key) => spec.parameters[key as keyof typeof spec.parameters],
    );
    if (!args.every(Number.isFinite)) {
      throw new Error(`轴“${spec.axis.name}”存在非有限物理参数。`);
    }
    model.reset(...args);
    const initPos = spec.controller.initialPositionMm;
    const cia402 = createCia402Tracker(initPos);
    const defaultProbeCtrl =
      OMG_TOUCH_PROBE.CTRL_ENABLE_PROBE1 | OMG_TOUCH_PROBE.CTRL_POS_EDGE;

    if (!externalCtrl) {
      busImage.writeRxAxis(axisIndex, {
        controlWord: CIA402_CW.CMD_ENABLE_OPERATION,
        opMode: OMG_OP_MODE.CSP,
        touchProbeCtrl: defaultProbeCtrl,
        probeDiChannel: 0,
        targetPos: initPos,
        velFf: 0,
        torqueFf: 0,
      });
    }

    return {
      axisIndex,
      spec,
      model,
      cia402,
      statusWord: stepCia402StateMachine(
        cia402,
        externalCtrl ? CIA402_CW.CMD_DISABLE_VOLTAGE : CIA402_CW.CMD_ENABLE_OPERATION,
      ),
      currentCmdMm: initPos,
      stopLatched: false,
      latchedCmdMm: initPos,
      stopTriggeredAtMs: null as number | null,
      stopTriggerPositionMm: null as number | null,
      latchedProbeMm: null as number | null,
      peakSpeedMmS: 0,
      peakTorqueNm: 0,
      lastPosMm: initPos,
    };
  });

  const wireByTarget = new Map<string, (typeof system.wires)[number]>();
  for (const wire of system.wires) {
    wireByTarget.set(`${wire.to.kind}:${wire.to.nodeId}:${wire.to.portId}`, wire);
  }

  const diState = new Map<string, boolean>();
  const diPendingMs = new Map<string, number>();

  const evalSensors = (posByAxis: Map<string, number>) => {
    const triggered: Record<string, boolean> = {};
    const voltageV: Record<string, number> = {};
    for (const s of resolved.sensors) {
      const axisPos = posByAxis.get(s.sensor.axisId) ?? 0;
      const trig = isSensorTriggered(s, axisPos);
      triggered[s.sensor.id] = trig;
      voltageV[s.sensor.id] = sensorVoltage(s, trig);
    }
    return { triggered, voltageV };
  };

  const resolveDiInputVoltage = (
    di: ResolvedDiRuntimeSpec,
    sensorVoltages: Record<string, number>,
  ): number => {
    const w = wireByTarget.get(`di:${di.di.id}:voltageIn`);
    if (w && w.from.kind === "sensor" && w.from.portId === "voltageOut") {
      return sensorVoltages[w.from.nodeId] ?? 0;
    }
    return 0;
  };

  const resolveBoolWire = (
    ctrlId: string,
    portId: "posLimitIn" | "negLimitIn" | "homeSwitchIn",
    sensorTrig: Record<string, boolean>,
    diOutputs: Record<string, boolean>,
  ): boolean => {
    const w = wireByTarget.get(`controller:${ctrlId}:${portId}`);
    if (!w) return false;
    const raw = w.from.kind === "sensor"
      ? (sensorTrig[w.from.nodeId] ?? false)
      : (diOutputs[w.from.nodeId] ?? false);
    return w.invert ? !raw : raw;
  };

  const events: RuntimeSignalEvent[] = [];
  const prevBoolState = new Map<string, boolean>();
  const trackEvent = (timeMs: number, sourceId: string, channel: string, value: boolean, detail: string) => {
    const prev = prevBoolState.get(channel);
    if (prev === undefined) {
      prevBoolState.set(channel, value);
      if (value && channel.endsWith(".stopLatched")) {
        events.push({ timeMs, sourceId, channel, value, detail });
      }
      return;
    }
    if (prev !== value) {
      prevBoolState.set(channel, value);
      events.push({ timeMs, sourceId, channel, value, detail });
    }
  };

  const frames: RuntimeTraceFrame[] = [];

  const observeTick = (timeMs: number, cycleIdx: bigint, isInitial: boolean) => {
    const posByAxis = new Map<string, number>();
    const tipPoseMm: [number, number, number] = [0, 0, 0];

    const axisSnapshots = axisRuntimes.map((rt) => {
      const rawPos = rt.model.positionMm();
      const rawVel = rt.model.velocityMmS();
      const torque = rt.model.motorTorqueNm();
      const force = rt.model.axialForceN();
      const angle = rt.model.angleDeg();
      const speed = rt.model.speedRpm();
      if (![rawPos, rawVel, torque, force, angle, speed].every(Number.isFinite)) {
        throw new Error(`轴“${rt.spec.axis.name}”在 ${timeMs} ms 积分超出数值范围，请检查参数与单位。`);
      }
      const posMm = rt.spec.controller.initialPositionMm + rt.spec.factor * rawPos;
      const velMmS = rt.spec.factor * rawVel;
      posByAxis.set(rt.spec.axis.id, posMm);
      rt.lastPosMm = posMm;
      rt.peakSpeedMmS = Math.max(rt.peakSpeedMmS, Math.abs(velMmS));
      rt.peakTorqueNm = Math.max(rt.peakTorqueNm, Math.abs(torque));

      const [ux, uy, uz] = rt.spec.unitDirection;
      const [ox, oy, oz] = rt.spec.originMm;
      const worldPoseMm: [number, number, number] = [
        ox + ux * posMm,
        oy + uy * posMm,
        oz + uz * posMm,
      ];
      tipPoseMm[0] += ux * posMm;
      tipPoseMm[1] += uy * posMm;
      tipPoseMm[2] += uz * posMm;

      return {
        rt,
        posMm,
        velMmS,
        torque,
        force,
        angle,
        speed,
        worldPoseMm,
      };
    });

    const { triggered: sensorTriggered, voltageV: sensorVoltageV } = evalSensors(posByAxis);
    for (const s of resolved.sensors) {
      trackEvent(
        timeMs,
        s.sensor.id,
        `sensor:${s.sensor.id}.triggered`,
        sensorTriggered[s.sensor.id],
        `${s.sensor.name} 在 ${posByAxis.get(s.sensor.axisId)!.toFixed(3)} mm ${sensorTriggered[s.sensor.id] ? "触发" : "复位"}`,
      );
    }

    const diOut: Record<string, boolean> = {};
    let diBitmap = 0n;
    resolved.diChannels.forEach((d, bitIndex) => {
      const vIn = resolveDiInputVoltage(d, sensorVoltageV);
      if (isInitial) {
        const initOut = vIn > d.onAboveV;
        diState.set(d.di.id, initOut);
        diPendingMs.set(d.di.id, 0);
        diOut[d.di.id] = initOut;
      } else {
        const active = diState.get(d.di.id) === true;
        const changing = active ? vIn < d.offBelowV : vIn > d.onAboveV;
        const elapsed = changing ? (diPendingMs.get(d.di.id) ?? 0) + commStepMs : 0;
        const settled = changing && elapsed >= d.filterMs - 1e-9;
        const nextOut = settled ? !active : active;
        diState.set(d.di.id, nextOut);
        diPendingMs.set(d.di.id, changing && !settled ? elapsed : 0);
        diOut[d.di.id] = nextOut;
      }
      if (bitIndex < 64 && diOut[d.di.id]) {
        diBitmap |= 1n << BigInt(bitIndex);
      }
      trackEvent(
        timeMs,
        d.di.id,
        `di:${d.di.id}.stateOut`,
        diOut[d.di.id],
        `${d.di.name} 滤波输出（filter ${d.filterMs} ms）切换为 ${diOut[d.di.id] ? "ON (1)" : "OFF (0)"}`,
      );
    });

    busImage.setCycleTime(cycleIdx, timeMs / 1000);
    busImage.diBits = diBitmap;

    const controllerInputs: Record<string, { posLimitIn: boolean; negLimitIn: boolean; homeSwitchIn: boolean }> = {};
    const axesRecord: Record<string, AxisFrameState> = {};

    for (const snap of axisSnapshots) {
      const { rt } = snap;
      const ctrl = rt.spec.controller;
      const posLimitIn = resolveBoolWire(ctrl.id, "posLimitIn", sensorTriggered, diOut);
      const negLimitIn = resolveBoolWire(ctrl.id, "negLimitIn", sensorTriggered, diOut);
      const homeSwitchIn = resolveBoolWire(ctrl.id, "homeSwitchIn", sensorTriggered, diOut);
      controllerInputs[ctrl.id] = { posLimitIn, negLimitIn, homeSwitchIn };

      trackEvent(timeMs, ctrl.id, `ctrl:${ctrl.id}.posLimitIn`, posLimitIn, `${rt.spec.axis.name} 正限位输入 ${posLimitIn ? "触发" : "恢复"}`);
      trackEvent(timeMs, ctrl.id, `ctrl:${ctrl.id}.negLimitIn`, negLimitIn, `${rt.spec.axis.name} 负限位输入 ${negLimitIn ? "触发" : "恢复"}`);
      trackEvent(timeMs, ctrl.id, `ctrl:${ctrl.id}.homeSwitchIn`, homeSwitchIn, `${rt.spec.axis.name} 回零开关输入 ${homeSwitchIn ? "触发" : "恢复"}`);

      if (!externalCtrl) {
        const stopNow =
          (ctrl.stopOnPosLimit && posLimitIn) ||
          (ctrl.stopOnNegLimit && negLimitIn) ||
          (ctrl.stopOnHome && homeSwitchIn);
        if (!rt.stopLatched && stopNow) {
          rt.stopLatched = true;
          rt.latchedCmdMm = snap.posMm;
          rt.stopTriggeredAtMs = timeMs;
          rt.stopTriggerPositionMm = snap.posMm;
        }
      }

      const followingErrorMm = snap.posMm - rt.currentCmdMm;
      const rxNow = busImage.readRxAxis(rt.axisIndex);
      const targetReached =
        Math.abs(snap.posMm - (externalCtrl ? rxNow.targetPos : ctrl.targetMm)) <= 0.05 &&
        Math.abs(snap.velMmS) <= 0.5;

      rt.statusWord = stepCia402StateMachine(
        rt.cia402,
        externalCtrl
          ? rxNow.controlWord
          : rt.stopLatched
            ? CIA402_CW.CMD_QUICK_STOP
            : CIA402_CW.CMD_ENABLE_OPERATION,
        {
          followingErrorAbs: Math.abs(followingErrorMm),
          maxFollowingError: options?.maxFollowingErrorMm,
          posHardLimitHit: posLimitIn,
          negHardLimitHit: negLimitIn,
          requireBrakeReleased: options?.requireBrakeDoInterlock,
          brakeReleased: busImage.getDoBit(rt.axisIndex),
          targetReached,
        },
      );

      if (externalCtrl) {
        const stoppedByDrive =
          rt.cia402.state === "quick_stop_active" || rt.cia402.state === "fault";
        if (!rt.stopLatched && stoppedByDrive && !isInitial) {
          rt.stopLatched = true;
          rt.latchedCmdMm = snap.posMm;
          rt.stopTriggeredAtMs = timeMs;
          rt.stopTriggerPositionMm = snap.posMm;
        } else if (rt.stopLatched && rt.cia402.state === "operation_enabled") {
          rt.stopLatched = false;
        }
      }

      trackEvent(
        timeMs,
        ctrl.id,
        `ctrl:${ctrl.id}.stopLatched`,
        rt.stopLatched,
        `${rt.spec.axis.name} 控制器在 ${snap.posMm.toFixed(3)} mm 触发急停锁存`,
      );

      busImage.writeTxAxis(rt.axisIndex, {
        statusWord: rt.statusWord,
        errorCode: rt.cia402.errorCode,
        touchProbeStatus: rt.cia402.touchProbeStatus,
        latchCount: rt.cia402.latchCount,
        actualPos: snap.posMm,
        actualVel: snap.velMmS,
        actualTorque: snap.torque,
        followingError: followingErrorMm,
        touchProbePos: rt.cia402.touchProbePos,
      });

      axesRecord[rt.spec.axis.id] = {
        axisId: rt.spec.axis.id,
        commandMm: rt.currentCmdMm,
        positionMm: snap.posMm,
        velocityMmS: snap.velMmS,
        motorTorqueNm: snap.torque,
        axialForceN: snap.force,
        angleDeg: snap.angle,
        speedRpm: snap.speed,
        worldPoseMm: snap.worldPoseMm,
        stopLatched: rt.stopLatched,
        followingErrorMm,
        cia402StatusWord: rt.statusWord,
        touchProbeLatchedMm: rt.latchedProbeMm,
        touchProbeLatchCount: rt.cia402.latchCount,
      };
    }

    frames.push({
      timeMs,
      tipPoseMm,
      axes: axesRecord,
      sensorTriggered,
      sensorVoltageV,
      diState: diOut,
      controllerInputs,
    });
  };

  // t = 0 初始观测帧，并完成外部 C++ / WASM 控制器初始化
  observeTick(0, 0n, true);
  externalCtrl?.init?.(resolved.axes.length, dtS, busImage);

  for (let tick = 1; tick <= totalTicks; tick++) {
    signal?.throwIfAborted();

    if (externalCtrl) {
      externalCtrl.tick(busImage);
    }

    for (const rt of axisRuntimes) {
      const cmdStartMm = rt.currentCmdMm;
      let cmdEndMm = cmdStartMm;
      let probeCtrl: number =
        OMG_TOUCH_PROBE.CTRL_ENABLE_PROBE1 | OMG_TOUCH_PROBE.CTRL_POS_EDGE;

      if (externalCtrl) {
        const rx = busImage.readRxAxis(rt.axisIndex);
        probeCtrl = rx.touchProbeCtrl;
        rt.statusWord = stepCia402StateMachine(rt.cia402, rx.controlWord, {
          requireBrakeReleased: options?.requireBrakeDoInterlock,
          brakeReleased: busImage.getDoBit(rt.axisIndex),
        });
        const opActive = rt.cia402.state === "operation_enabled";

        if (opActive) {
          if (rx.opMode === OMG_OP_MODE.CSV) {
            cmdEndMm = cmdStartMm + rx.velFf * dtS;
          } else if (rx.opMode === OMG_OP_MODE.CSP || rx.opMode === OMG_OP_MODE.HM) {
            cmdEndMm = rx.targetPos;
          }
        } else {
          // QuickStop / Disabled / Fault: hold physical position reference immediately
          cmdEndMm = rt.lastPosMm;
        }
      } else {
        cmdEndMm = rt.stopLatched
          ? rt.latchedCmdMm
          : stepToward(
              cmdStartMm,
              rt.spec.controller.targetMm,
              rt.spec.controller.cruiseVelocityMmS * dtS,
            );
        busImage.writeRxAxis(rt.axisIndex, {
          controlWord: rt.stopLatched ? CIA402_CW.CMD_QUICK_STOP : CIA402_CW.CMD_ENABLE_OPERATION,
          opMode: OMG_OP_MODE.CSP,
          touchProbeCtrl: probeCtrl,
          targetPos: cmdEndMm,
        });
      }

      rt.currentCmdMm = cmdEndMm;

      const initPos = rt.spec.controller.initialPositionMm;
      const fromRef = rt.spec.factor * (cmdStartMm - initPos);
      const toRef = rt.spec.factor * (cmdEndMm - initPos);
      const deltaRef = toRef - fromRef;
      const axisSensors = sensorsByAxis.get(rt.spec.axis.id) ?? [];

      let prevSubRef = fromRef;
      let prevSubPosMm = rt.lastPosMm;
      for (let j = 1; j <= substeps; j++) {
        const nextSubRef = j === substeps ? toRef : fromRef + (deltaRef * j) / substeps;
        rt.model.stepReference(subH, prevSubRef, nextSubRef);
        prevSubRef = nextSubRef;

        if (axisSensors.length > 0 && (probeCtrl & OMG_TOUCH_PROBE.CTRL_ENABLE_PROBE1) !== 0) {
          const currSubPosMm = initPos + rt.spec.factor * rt.model.positionMm();
          for (const s of axisSensors) {
            const prevTrig = isSensorTriggered(s, prevSubPosMm);
            const currTrig = isSensorTriggered(s, currSubPosMm);
            const edge = detectThresholdCrossing(
              prevTrig,
              currTrig,
              sensorThresholdMm(s, prevSubPosMm),
              prevSubPosMm,
              currSubPosMm,
            );
            if (edge && updateTouchProbeLatch(rt.cia402, probeCtrl, edge)) {
              rt.latchedProbeMm = rt.cia402.touchProbePos;
              events.push({
                timeMs: Number(((tick - 1 + (j - 1 + edge.fraction) / substeps) * commStepMs).toFixed(3)),
                sourceId: s.sensor.id,
                channel: `probe:${rt.spec.axis.id}.latched`,
                value: true,
                detail: `${rt.spec.axis.name} 高速探针锁存 (0x60BA) = ${rt.cia402.touchProbePos.toFixed(4)} mm`,
              });
            }
          }
          prevSubPosMm = currSubPosMm;
        }
      }
    }
    observeTick(tick * commStepMs, BigInt(tick), false);
  }

  const axisSummaries: AxisRunSummary[] = axisRuntimes.map((rt) => ({
    axisId: rt.spec.axis.id,
    axisName: rt.spec.axis.name,
    initialPositionMm: rt.spec.controller.initialPositionMm,
    commandedTargetMm: rt.spec.controller.targetMm,
    finalPositionMm: rt.lastPosMm,
    peakSpeedMmS: rt.peakSpeedMmS,
    peakTorqueNm: rt.peakTorqueNm,
    stopTriggeredAtMs: rt.stopTriggeredAtMs,
    stopTriggerPositionMm: rt.stopTriggerPositionMm,
    brakingDistanceMm:
      rt.stopTriggerPositionMm !== null
        ? Math.abs(rt.lastPosMm - rt.stopTriggerPositionMm)
        : null,
    touchProbeLatchedMm: rt.latchedProbeMm,
    touchProbeLatchCount: rt.cia402.latchCount,
  }));

  return {
    schemaVersion: 1,
    kind: "system-runtime-trace",
    systemId: system.id,
    systemName: system.name,
    modelRef: FEED_TRACKING_KERNEL_REF,
    commStepMs,
    durationMs: totalTicks * commStepMs,
    frames,
    events,
    axisSummaries,
  };
}

export async function runSystemTwin(
  workspace: TwinWorkspace,
  system: TwinSystemAssembly,
  signal?: AbortSignal,
  options?: IntegrateSystemTwinOptions,
): Promise<RuntimeTrace> {
  signal?.throwIfAborted();
  const resolved = requireReadySystem(workspace, system);
  const module = await loadModelicaModule(
    "feed-tracking-axis.wasm",
    manifest,
    FEED_TRACKING_KERNEL_REF,
    signal,
  );
  return integrateSystemTwin(resolved, module, signal, options);
}
