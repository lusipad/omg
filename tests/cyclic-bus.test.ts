import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CIA402_CW,
  CIA402_SW,
  createCia402Tracker,
  deriveControllerCommissioningPack,
  formatCppCommissioningHeader,
  OMG_CYCLIC_BUS_HEADER_SOURCE,
  OMG_DRIVE_ERROR,
  OMG_OP_MODE,
  OMG_PROCESS_IMAGE_BYTES,
  OMG_RX_AXES_OFFSET,
  OMG_TOUCH_PROBE,
  OMG_TX_AXES_OFFSET,
  OmgProcessImageView,
  stepCia402StateMachine,
  type CyclicControllerPort,
} from "../contracts/cyclic-bus";
import { inspectMechanicalAssembly } from "../contracts/mechanical-assembly";
import { compileAssemblyToMujoco } from "../contracts/mujoco-compiler";
import {
  createZeroBlankSandbox,
  placeRootBlockInSandbox,
  snapBlockOntoAssembly,
} from "../contracts/sandbox-challenges";
import { draftSystemFromWorkspace } from "../contracts/system-draft";
import { requireReadySystem } from "../contracts/system-twin";
import { emptyWorkspace, installPackage, parseWorkspace } from "../contracts/twin-simulation";
import { createWasmCyclicController, integrateSystemTwin } from "../src/lib/system-twin-runtime";

const readAsset = (rel: string) => readFileSync(new URL("../" + rel, import.meta.url));

const drive = JSON.parse(readAsset("examples/SV660NS2R8I-FS-INT.device.json").toString("utf8"));
const motor = JSON.parse(readAsset("examples/MS1H1-40B30CB-A331R-INT.device.json").toString("utf8"));
const gl10 = JSON.parse(readAsset("examples/GL10-1600END-A03.device.json").toString("utf8"));
const screw5 = JSON.parse(readAsset("public/assemblies/feed-axis/screw-5.device.json").toString("utf8"));
const table5 = JSON.parse(readAsset("public/assemblies/feed-axis/table-5.device.json").toString("utf8"));
const trackingWasmBytes = readAsset("public/modelica/runtime/feed-tracking-axis.wasm");

const baseWs = parseWorkspace(
  [drive, motor, gl10, screw5, table5].reduce(installPackage, emptyWorkspace()),
);

/**
 * Assembles a minimal, spec-compliant wasm32 controller module exporting:
 * - `memory` (1 page = 64 KiB)
 * - `omg_controller_process_image() -> i32` (returns byte offset 256)
 * - `omg_controller_tick() -> void`:
 *     sets rx_axes[0].control_word = 0x000F (EnableOperation),
 *     sets rx_axes[0].op_mode = 8 (CSP),
 *     sets rx_axes[0].touch_probe_ctrl = 0x11 (Enable + PosEdge),
 *     sets rx_axes[0].target_pos = min(18.0, sim_time_s * 80.0)
 */
function buildMinimalWasmCspController(): WebAssembly.Instance {
  const encStr = (s: string) => {
    const b = Buffer.from(s, "utf8");
    return [b.length, ...b];
  };
  const section = (id: number, payload: number[]) => [id, payload.length, ...payload];

  const typeSec = section(1, [
    2,
    0x60, 0x00, 0x01, 0x7f, // () -> i32
    0x60, 0x00, 0x00,       // () -> void
  ]);
  const funcSec = section(3, [2, 0, 1]);
  const memSec = section(5, [1, 0x00, 1]);
  const exportSec = section(7, [
    3,
    ...encStr("memory"), 0x02, 0x00,
    ...encStr("omg_controller_process_image"), 0x00, 0x00,
    ...encStr("omg_controller_tick"), 0x00, 0x01,
  ]);

  const body0 = [0x00, 0x41, 0x80, 0x02, 0x0b]; // i32.const 256; end
  const body1 = [
    0x00, // 0 locals
    0x41, 0xc0, 0x08, 0x41, 0x0f, 0x3b, 0x01, 0x00, // *(u16*)(256+832) = 0x000F
    0x41, 0xc2, 0x08, 0x41, 0x08, 0x3a, 0x00, 0x00, // *(u8*)(256+834) = 8 (CSP)
    0x41, 0xc3, 0x08, 0x41, 0x11, 0x3a, 0x00, 0x00, // *(u8*)(256+835) = 0x11
    0x41, 0xc8, 0x08,                               // addr 256+840 (&rx_axes[0].target_pos)
    0x41, 0x90, 0x02, 0x2b, 0x03, 0x00,             // f64.load (256+16 = sim_time_s)
    0x44, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x54, 0x40, // f64.const 80.0
    0xa2,                                           // f64.mul
    0x44, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x32, 0x40, // f64.const 18.0
    0xa4,                                           // f64.min
    0x39, 0x03, 0x00,                               // f64.store
    0x0b,                                           // end
  ];
  const codeSec = section(10, [2, body0.length, ...body0, body1.length, ...body1]);

  const bytes = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...typeSec,
    ...funcSec,
    ...memSec,
    ...exportSec,
    ...codeSec,
  ]);
  return new WebAssembly.Instance(new WebAssembly.Module(bytes));
}

describe("CiA 402 周期过程映像总线、亚毫秒探针锁存与外部 C/WASM 控制器联调", () => {
  it("omg_cyclic_bus.h 头文件与 TypeScript 二进制视图严格保持 1344 字节逐字段对齐", () => {
    const headerDisk = readAsset("contracts/omg_cyclic_bus.h").toString("utf8").replaceAll("\r\n", "\n").trim();
    expect(OMG_CYCLIC_BUS_HEADER_SOURCE.replaceAll("\r\n", "\n").trim()).toBe(headerDisk);
    expect(OMG_TX_AXES_OFFSET).toBe(64);
    expect(OMG_RX_AXES_OFFSET).toBe(832);
    expect(OMG_PROCESS_IMAGE_BYTES).toBe(1344);

    const img = new OmgProcessImageView();
    img.initHeader(3, 0.001);
    expect(img.verifyHeader()).toEqual({ axisCount: 3, cyclePeriodS: 0.001 });

    img.setDiBit(0, true);
    img.setDiBit(63, true);
    expect(img.getDiBit(0)).toBe(true);
    expect(img.getDiBit(1)).toBe(false);
    expect(img.getDiBit(63)).toBe(true);

    img.writeMst({ mCode: 6, tCode: 2, cncStrobe: 1, plcAck: 0, flags: 3 });
    expect(img.readMst()).toEqual({ mCode: 6, tCode: 2, cncStrobe: 1, plcAck: 0, flags: 3 });

    img.writeRxAxis(2, {
      controlWord: CIA402_CW.CMD_ENABLE_OPERATION,
      opMode: OMG_OP_MODE.CSP,
      touchProbeCtrl: 0x11,
      probeDiChannel: 4,
      targetPos: 125.625,
      velFf: 80.5,
      torqueFf: 0.42,
    });
    expect(img.readRxAxis(2)).toEqual({
      controlWord: 0x000f,
      opMode: 8,
      touchProbeCtrl: 0x11,
      probeDiChannel: 4,
      targetPos: 125.625,
      velFf: 80.5,
      torqueFf: 0.42,
    });
  });

  it("CiA 402 状态机覆盖标准上电、QuickStop、抱闸互锁故障、跟随超差与上升沿复位", () => {
    const tr = createCia402Tracker(0);
    expect(stepCia402StateMachine(tr, CIA402_CW.CMD_SHUTDOWN) & CIA402_SW.READY_TO_SWITCH_ON).toBeTruthy();
    expect(tr.state).toBe("ready_to_switch_on");

    expect(stepCia402StateMachine(tr, CIA402_CW.CMD_SWITCH_ON) & CIA402_SW.SWITCHED_ON).toBeTruthy();
    expect(tr.state).toBe("switched_on");

    const swOp = stepCia402StateMachine(tr, CIA402_CW.CMD_ENABLE_OPERATION);
    expect(tr.state).toBe("operation_enabled");
    expect(swOp & CIA402_SW.OPERATION_ENABLED).toBeTruthy();

    // Quick stop active (low-active bit 2 = 0)
    stepCia402StateMachine(tr, CIA402_CW.CMD_QUICK_STOP);
    expect(tr.state).toBe("quick_stop_active");

    // Re-enable then trigger brake interlock fault
    stepCia402StateMachine(tr, CIA402_CW.CMD_ENABLE_OPERATION);
    const swFault = stepCia402StateMachine(tr, CIA402_CW.CMD_ENABLE_OPERATION, {
      requireBrakeReleased: true,
      brakeReleased: false,
    });
    expect(tr.state).toBe("fault");
    expect(tr.errorCode).toBe(OMG_DRIVE_ERROR.BRAKE_INTERLOCK);
    expect(swFault & CIA402_SW.FAULT).toBeTruthy();

    // Holding fault reset high only resets once on rising edge
    stepCia402StateMachine(tr, CIA402_CW.FAULT_RESET);
    expect(tr.state).toBe("switch_on_disabled");
    expect(tr.errorCode).toBe(OMG_DRIVE_ERROR.NONE);

    // Enable and trigger following error fault
    stepCia402StateMachine(tr, CIA402_CW.CMD_ENABLE_OPERATION);
    const swFollowErr = stepCia402StateMachine(tr, CIA402_CW.CMD_ENABLE_OPERATION, {
      followingErrorAbs: 3.2,
      maxFollowingError: 2.0,
    });
    expect(tr.state).toBe("fault");
    expect(tr.errorCode).toBe(OMG_DRIVE_ERROR.FOLLOWING_ERROR);
    expect(swFollowErr & CIA402_SW.FOLLOWING_ERROR).toBeTruthy();
  });

  it("亚毫秒高速探针 (0x60BA) 在微秒子步内精准锁存开关坐标，不受 10 ms DI 滤波滞后污染", () => {
    const trackMod = new WebAssembly.Module(Uint8Array.from(trackingWasmBytes));
    const sys = draftSystemFromWorkspace(baseWs, {
      id: "probe-bench",
      name: "高速探针锁存测试台",
      defaultTriggerPositionMm: 16,
      defaultTargetMm: 35,
      defaultCruiseVelocityMmS: 80,
      durationMs: 500,
    });
    const resolved = requireReadySystem(baseWs, sys);
    const trace = integrateSystemTwin(resolved, trackMod);
    const summary = trace.axisSummaries[0]!;

    // GL10 10 ms 滤波使控制器急停发生于穿过 16 mm 之后，最终停在 > 16.5 mm 处
    expect(summary.finalPositionMm).toBeGreaterThan(16.5);
    // 但 CiA 402 TouchProbe 硬件锁存在 RK4 微秒子步内线性插值，锁存误差小于 0.001 mm
    expect(summary.touchProbeLatchCount).toBe(1);
    expect(summary.touchProbeLatchedMm).not.toBeNull();
    expect(summary.touchProbeLatchedMm!).toBeCloseTo(16.0, 4);
  });

  it("支持挂载原生 wasm32 控制器与外部 PLCopen 风格状态机驱动真实 Modelica 伺服物理轴", () => {
    const trackMod = new WebAssembly.Module(Uint8Array.from(trackingWasmBytes));
    const sys = draftSystemFromWorkspace(baseWs, {
      id: "wasm-plc-bench",
      name: "外部 WASM 周期控制测试台",
      defaultTriggerPositionMm: 12,
      defaultTargetMm: 30,
      defaultCruiseVelocityMmS: 80,
      durationMs: 750,
    });
    const resolved = requireReadySystem(baseWs, sys);

    // 1. 真实编译的 wasm32 线性内存控制器 (CSP 斜坡至 18.0 mm)
    const wasmCtrlInst = buildMinimalWasmCspController();
    const wasmPort = createWasmCyclicController(wasmCtrlInst, "cpp-plcopen-csp-demo");
    const wasmTrace = integrateSystemTwin(resolved, trackMod, undefined, {
      externalController: wasmPort,
    });
    const wasmSum = wasmTrace.axisSummaries[0]!;
    expect(wasmSum.finalPositionMm).toBeCloseTo(18.0, 2);
    // 途经 12.0 mm 传感器时硬件探针自动完成锁存
    expect(wasmSum.touchProbeLatchedMm!).toBeCloseTo(12.0, 4);

    // 2. 模拟 PLCopen MC_Power -> MC_MoveVelocity -> 读滤波 DI 急停 QuickStop 闭环
    let phase: "power_up" | "moving" | "stopped" = "power_up";
    const plcController: CyclicControllerPort = {
      name: "plcopen-homing-sm",
      tick(image) {
        const tx = image.readTxAxis(0);
        // GL10 连接常闭传感器：未触发时 DI0 = true，触发并经 10ms 滤波后 DI0 翻转为 false
        const ncLimitHealthy = image.getDiBit(0);
        if (phase === "power_up") {
          image.writeRxAxis(0, {
            controlWord: CIA402_CW.CMD_ENABLE_OPERATION,
            opMode: OMG_OP_MODE.CSV,
            touchProbeCtrl: OMG_TOUCH_PROBE.CTRL_ENABLE_PROBE1 | OMG_TOUCH_PROBE.CTRL_POS_EDGE,
            velFf: 0,
          });
          if ((tx.statusWord & CIA402_SW.OPERATION_ENABLED) !== 0) {
            phase = "moving";
          }
          return;
        }
        if (phase === "moving") {
          if (!ncLimitHealthy) {
            phase = "stopped";
            image.writeRxAxis(0, {
              controlWord: CIA402_CW.CMD_QUICK_STOP,
              opMode: OMG_OP_MODE.CSV,
              velFf: 0,
            });
          } else {
            image.writeRxAxis(0, {
              controlWord: CIA402_CW.CMD_ENABLE_OPERATION,
              opMode: OMG_OP_MODE.CSV,
              velFf: 75,
            });
          }
        }
      },
    };

    const plcTrace = integrateSystemTwin(resolved, trackMod, undefined, {
      externalController: plcController,
    });
    const plcSum = plcTrace.axisSummaries[0]!;
    expect(phase).toBe("stopped");
    expect(plcSum.stopTriggeredAtMs).not.toBeNull();
    expect(plcSum.finalPositionMm).toBeGreaterThan(12.0);
    expect(plcSum.finalPositionMm).toBeLessThan(15.0);
  });

  it("自动推导折算转动惯量与安全加速度，生成 C++20 轴参配置头文件，且新增工业自动化积木可编译至 MuJoCo", () => {
    const sys = draftSystemFromWorkspace(baseWs, {
      id: "cnc-feed-x",
      name: "CNC X 进给轴",
      defaultTriggerPositionMm: 16,
    });
    const resolved = requireReadySystem(baseWs, sys);
    const pack = deriveControllerCommissioningPack(baseWs, resolved, 23);
    expect(pack.axes).toHaveLength(1);

    const ax = pack.axes[0]!;
    // J_load = 5 kg * (0.005 / (2*pi))^2 = 3.166287e-6 kg*m^2
    const expectedLoadJ = 5 * (0.005 / (2 * Math.PI)) ** 2;
    expect(ax.reflectedLoadInertiaKgM2).toBeCloseTo(expectedLoadJ, 10);
    expect(ax.countsPerMm).toBeCloseTo(2 ** 23 / 5, 3);
    expect(ax.maxLinearVelocityMmS).toBeCloseTo((3000 / 60) * 5, 6);

    const cppHeader = formatCppCommissioningHeader(pack);
    expect(cppHeader).toContain('#include "omg_cyclic_bus.h"');
    expect(cppHeader).toContain("namespace omg_config_cnc_feed_x");
    expect(cppHeader).toContain(".lead_mm_per_rev = 5.000000");
    expect(cppHeader).toContain(".normally_closed = true");

    // 验证新增的 4 类工业自动化积木（分度盘、气缸、真空吸盘、色标探针）拼装并编译至 MJCF
    const blank = createZeroBlankSandbox();
    const s1 = placeRootBlockInSandbox(blank.workspace, blank.assembly, "beam_2080");
    const s2 = snapBlockOntoAssembly(s1.workspace, s1.assembly, "rotary_indexer", s1.addedNodeId, "top");
    const s3 = snapBlockOntoAssembly(s2.workspace, s2.assembly, "pneumatic_cylinder", s2.addedNodeId, "station_0");
    const s4 = snapBlockOntoAssembly(s3.workspace, s3.assembly, "vacuum_suction", s3.addedNodeId, "top");
    const s5 = snapBlockOntoAssembly(s4.workspace, s4.assembly, "photo_probe_sensor", s1.addedNodeId, "pos_y");

    expect(inspectMechanicalAssembly(s5.workspace, s5.assembly)).toEqual([]);
    const mjCompiled = compileAssemblyToMujoco(s5.workspace, s5.assembly, { arena: "lab_floor" });
    expect(mjCompiled.stats.actuatorCount).toBe(2); // 分度盘回转 + 双作用气缸伸缩
    expect(mjCompiled.xml).toContain("<mujoco");
  });
});
