import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import loadMujoco, { type MainModule, type MjData, type MjModel } from "@mujoco/mujoco";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { parseMechanicalAssembly, type MechanicalAssembly } from "../contracts/mechanical-assembly";
import { compileAssemblyToMujoco } from "../contracts/mujoco-compiler";
import { primitivePartSchema } from "../contracts/primitive-parts";
import {
  attachCustomPackageToSandbox,
  createZeroBlankSandbox,
  placeRootBlockInSandbox,
  snapBlockOntoAssembly,
} from "../contracts/sandbox-challenges";
import {
  SANDBOX_SENSOR_ATOM_BLOCKS,
  SENSOR_BLOCK_MEASURED_CHANNELS,
  buildRecommendedControlPresets,
  createEmptyControlWiringConfig,
  createPidRuntimeState,
  detectMountedSensors,
  extractKinematicsObservation,
  matchActuatorsForLoop,
  parseControlWiringConfig,
  stepControlWiring,
  withVirtualBenchSensor,
  type ControlWiringConfig,
} from "../contracts/sensor-control";
import { buildPrimitivePartPackage, packageKey, parseDevicePackage } from "../contracts/twin-device";
import { installPackage, type TwinWorkspace } from "../contracts/twin-simulation";
import {
  buildFourWheelRoverTemplate,
  buildRescueHelicopterTemplate,
  buildReusableRocketTemplate,
} from "../contracts/universal-archetypes";
import SensorControlPanel from "../src/components/SensorControlPanel";
import { createImportedPhysics } from "../src/lib/imported-physics-core";
import { compileImportedModel } from "../src/lib/imported-physics-model";

const Q_ID: [number, number, number, number] = [1, 0, 0, 0];

function attachSensorBlock(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  sensorBlockId: "sensor_imu_6dof" | "sensor_altimeter_lidar" | "sensor_rotary_encoder",
  parentNodeId?: string,
  parentMountId?: string,
): { workspace: TwinWorkspace; assembly: MechanicalAssembly; addedNodeId: string } {
  const def = SANDBOX_SENSOR_ATOM_BLOCKS.find((b) => b.id === sensorBlockId);
  if (!def) throw new Error(`Missing sensor block: ${sensorBlockId}`);

  const pkg = buildPrimitivePartPackage({
    manufacturer: "构元传感",
    model: def.name,
    revision: "S1",
    title: def.subtitle,
    primitive: def.spec,
    joint: def.defaultJoint,
    behavior: def.behavior,
  });

  const attached = attachCustomPackageToSandbox(ws, assembly, pkg, parentNodeId, parentMountId);
  // Rename node id to canonical `<sensorBlockId>_1` just like snapBlockOntoAssembly will once wired into SANDBOX_BLOCKS
  let idx = 1;
  while (attached.assembly.nodes.some((n) => n.id === `${sensorBlockId}_${idx}`)) idx += 1;
  const canonicalId = `${sensorBlockId}_${idx}`;
  const renamed = parseMechanicalAssembly({
    ...attached.assembly,
    nodes: attached.assembly.nodes.map((n) =>
      n.id === attached.addedNodeId ? { ...n, id: canonicalId, label: def.name } : n,
    ),
    output:
      attached.assembly.output.node === attached.addedNodeId
        ? { ...attached.assembly.output, node: canonicalId }
        : attached.assembly.output,
  });

  return { workspace: attached.workspace, assembly: renamed, addedNodeId: canonicalId };
}

describe("Layer 3: 原子传感器积木、拓扑检测与 Sensor → PID → Actuator 闭环控制", () => {
  it("定义全部 3 款可挂载传感器积木，几何尺寸与固定副契约全部通过校验", () => {
    expect(SANDBOX_SENSOR_ATOM_BLOCKS.map((b) => b.id)).toEqual([
      "sensor_imu_6dof",
      "sensor_altimeter_lidar",
      "sensor_rotary_encoder",
    ]);

    for (const block of SANDBOX_SENSOR_ATOM_BLOCKS) {
      expect(block.category).toBe("sensor");
      expect(block.roleHint).toBe("sensor");
      expect(block.defaultJoint).toEqual({ type: "fixed" });
      expect(() => primitivePartSchema.parse(block.spec)).not.toThrow();
    }

    expect(SANDBOX_SENSOR_ATOM_BLOCKS[0]!.spec.finish).toBe("sensor_amber");
    expect(SANDBOX_SENSOR_ATOM_BLOCKS[1]!.spec.finish).toBe("sensor_amber");
    expect(SANDBOX_SENSOR_ATOM_BLOCKS[2]!.spec.finish).toBe("anodized_black");

    expect(SENSOR_BLOCK_MEASURED_CHANNELS.sensor_imu_6dof).toEqual([
      "pitch_deg",
      "roll_deg",
      "tilt_deg",
      "pitch_rate_dps",
      "roll_rate_dps",
      "yaw_rate_dps",
    ]);
    expect(SENSOR_BLOCK_MEASURED_CHANNELS.sensor_altimeter_lidar).toEqual([
      "altitude_m",
      "vertical_speed_ms",
    ]);
    expect(SENSOR_BLOCK_MEASURED_CHANNELS.sensor_rotary_encoder).toEqual([
      "forward_speed_ms",
      "wheel_omega_rads",
    ]);
  });

  it("严格区分「已装实体传感器」与「未装传感器（盲飞离线）」，同时兼容样机内置航电与子总成递归检测", () => {
    // 1. 从 0 搭建裸机架 + 工业限位开关：不应误判为具备 IMU / 激光高度计 / 磁编码器
    let { workspace, assembly } = createZeroBlankSandbox();
    ({ workspace, assembly } = placeRootBlockInSandbox(workspace, assembly, "tank_cylinder"));
    ({ workspace, assembly } = snapBlockOntoAssembly(
      workspace,
      assembly,
      "nose_cone",
      "tank_cylinder_1",
      "top",
    ));
    ({ workspace, assembly } = snapBlockOntoAssembly(
      workspace,
      assembly,
      "limit_switch",
      "tank_cylinder_1",
      "rim_px",
    ));

    const bareCaps = detectMountedSensors(workspace, assembly);
    expect(bareCaps.hasImu).toBe(false);
    expect(bareCaps.hasAltimeter).toBe(false);
    expect(bareCaps.hasEncoder).toBe(false);
    expect(bareCaps.summaryStatusLabel).toBe("未装传感器（盲飞离线）");
    expect(bareCaps.imu.statusLabel).toBe("未装传感器（盲飞离线）");
    expect(bareCaps.altimeter.badgeText).toBe("高度计离线 — 请在自由拼装加装激光高度计");
    expect(bareCaps.availableMetrics).toEqual([]);

    // 2. 临时开启台架虚拟传感器时，明确标注虚拟来源而非实体传感器
    const benchCaps = withVirtualBenchSensor(bareCaps, true);
    expect(benchCaps.hasImu).toBe(true);
    expect(benchCaps.imu.hasPhysicalHardware).toBe(false);
    expect(benchCaps.imu.source).toBe("virtual_bench_sensor");
    expect(benchCaps.summaryStatusLabel).toContain("虚拟台架传感器");

    // 3. 加装 6轴 IMU 与激光高度计实体积木后切换为「已装实体传感器」
    ({ workspace, assembly } = attachSensorBlock(
      workspace,
      assembly,
      "sensor_imu_6dof",
      "tank_cylinder_1",
      "rim_nx",
    ));
    const withImu = detectMountedSensors(workspace, assembly);
    expect(withImu.hasImu).toBe(true);
    expect(withImu.imu.source).toBe("mounted_block");
    expect(withImu.imu.statusLabel).toBe("已装实体传感器");
    expect(withImu.imu.badgeText).toBe("IMU 在线");
    expect(withImu.hasAltimeter).toBe(false);

    ({ workspace, assembly } = attachSensorBlock(
      workspace,
      assembly,
      "sensor_altimeter_lidar",
      "tank_cylinder_1",
      "rim_py",
    ));
    // 封装含磁编码器的子总成验证递归识别
    const encDef = SANDBOX_SENSOR_ATOM_BLOCKS[2]!;
    const encLeafPkg = buildPrimitivePartPackage({
      manufacturer: "构元传感",
      model: encDef.name,
      revision: "S1",
      primitive: encDef.spec,
    });
    let wsWithSub = installPackage(workspace, encLeafPkg);
    const subAssembly = parseMechanicalAssembly({
      schemaVersion: 1,
      kind: "mechanical-assembly",
      id: "enc-pod-sub",
      name: "测速编码器舱",
      nodes: [
        {
          id: "sensor_rotary_encoder_1",
          label: encDef.name,
          packageKey: packageKey(encLeafPkg),
          parent: null,
        },
      ],
      output: { node: "sensor_rotary_encoder_1", mount: "top" },
      commands: {},
    });
    const subPkg = parseDevicePackage({
      schemaVersion: 1,
      manufacturer: "构元子总成",
      model: "轮端测速总成",
      revision: "M1",
      source: { kind: "local", title: "轮端测速总成", url: "", locator: "sub", excerpt: "sub" },
      ports: [],
      rules: [],
      mechanics: { kind: "assembly", assembly: subAssembly },
    });
    wsWithSub = installPackage(wsWithSub, subPkg);
    const fullAssembly = parseMechanicalAssembly({
      ...assembly,
      nodes: [
        ...assembly.nodes,
        {
          id: "wheel_enc_module",
          label: "轮端测速总成",
          packageKey: packageKey(subPkg),
          parent: { node: "tank_cylinder_1", mount: "rim_ny" },
        },
      ],
    });

    const fullCaps = detectMountedSensors(wsWithSub, fullAssembly);
    expect(fullCaps.hasImu).toBe(true);
    expect(fullCaps.hasAltimeter).toBe(true);
    expect(fullCaps.hasEncoder).toBe(true);
    expect(fullCaps.summaryStatusLabel).toBe("已装实体传感器");
    expect(fullCaps.mountedSensorNodeIds).toContain("wheel_enc_module/sensor_rotary_encoder_1");

    // 4. 既有成品样机自动识别内置航电/飞控/雷达传感器
    const rocketTpl = buildReusableRocketTemplate();
    const rocketCaps = detectMountedSensors(rocketTpl.workspace, rocketTpl.assembly);
    expect(rocketCaps.hasImu).toBe(true);
    expect(rocketCaps.hasAltimeter).toBe(true);
    expect(rocketCaps.imu.source).toBe("builtin_avionics");

    const heliTpl = buildRescueHelicopterTemplate();
    const heliCaps = detectMountedSensors(heliTpl.workspace, heliTpl.assembly);
    expect(heliCaps.hasImu).toBe(true);
    expect(heliCaps.hasAltimeter).toBe(true);

    const roverTpl = buildFourWheelRoverTemplate();
    const roverCaps = detectMountedSensors(roverTpl.workspace, roverTpl.assembly);
    expect(roverCaps.hasEncoder).toBe(true);
  });

  it("Zod Schema 严格校验闭环配置，matchActuatorsForLoop 支持单路、四驱车轮与共轴旋翼反扭映射", () => {
    const valid = parseControlWiringConfig({
      enabled: true,
      loops: [
        {
          id: "loop_1",
          enabled: true,
          label: "俯仰自稳",
          sensorMetric: "pitch_deg",
          setpoint: 0,
          kp: 0.06,
          ki: 0.01,
          kd: 0.02,
          actuatorIndex: 0,
          sign: -1,
          integralLimit: 10,
        },
      ],
    });
    expect(valid.loops).toHaveLength(1);

    // 拒绝负增益与重复 ID
    expect(() =>
      parseControlWiringConfig({
        enabled: true,
        loops: [
          {
            id: "dup",
            enabled: true,
            label: "A",
            sensorMetric: "pitch_deg",
            setpoint: 0,
            kp: -1,
            ki: 0,
            kd: 0,
            actuatorIndex: 0,
            sign: 1,
            integralLimit: 5,
          },
        ],
      }),
    ).toThrow();

    expect(() =>
      parseControlWiringConfig({
        enabled: true,
        loops: [
          { ...valid.loops[0]!, id: "dup" },
          { ...valid.loops[0]!, id: "dup" },
        ],
      }),
    ).toThrow(/重复/);

    const coaxActuators = [
      { name: "vel_lower_rotor", label: "下旋翼电机", unit: "rad/s", mode: "velocity" as const, range: [-24, 24] as const },
      { name: "vel_upper_rotor", label: "上旋翼逆转电机", unit: "rad/s", mode: "velocity" as const, range: [-24, 24] as const },
    ];
    const collective = matchActuatorsForLoop(
      { actuatorIndex: 0, sign: 1, actuatorPattern: "coaxial_collective" },
      coaxActuators,
    );
    expect(collective).toEqual([
      { actuatorIndex: 0, sign: 1 },
      { actuatorIndex: 1, sign: -1 },
    ]);

    const yawDiff = matchActuatorsForLoop(
      { actuatorIndex: 0, sign: -1, actuatorPattern: "coaxial_yaw_diff" },
      coaxActuators,
    );
    expect(yawDiff).toEqual([
      { actuatorIndex: 0, sign: -1 },
      { actuatorIndex: 1, sign: -1 },
    ]);
  });

  it("stepControlWiring 实现盲飞离线保护、测量值微分（无设定值阶跃冲击）与抗积分饱和限幅", () => {
    const halfAngle = (10 * Math.PI) / 360; // +10 deg around +Y
    const obsTilted = extractKinematicsObservation(
      [Math.cos(halfAngle), 0, Math.sin(halfAngle), 0],
      [0, 0, 0.75],
      [0.42, 0, 0.2],
      [0, 0.5, -0.25],
      0.25,
    );
    expect(obsTilted.pitch_deg).toBeCloseTo(10, 4);
    expect(obsTilted.roll_deg).toBeCloseTo(0, 5);
    expect(obsTilted.tilt_deg).toBeCloseTo(10, 4);
    expect(obsTilted.altitude_m).toBeCloseTo(0.5, 5);
    expect(obsTilted.vertical_speed_ms).toBeCloseTo(0.2, 5);

    const { workspace, assembly } = createZeroBlankSandbox();
    const offlineCaps = detectMountedSensors(workspace, assembly);
    const state = createPidRuntimeState();

    // 1. 未装传感器（盲飞离线）：输出修正严格为 0，并给出明确中文诊断
    const imuMissingCfg: ControlWiringConfig = {
      enabled: true,
      loops: [
        {
          id: "pitch_loop",
          enabled: true,
          label: "俯仰控制",
          sensorMetric: "pitch_deg",
          setpoint: 0,
          kp: 0.1,
          ki: 0.05,
          kd: 0.02,
          actuatorIndex: 0,
          sign: -1,
          integralLimit: 5,
        },
      ],
    };
    const resOffline = stepControlWiring(
      state,
      imuMissingCfg,
      obsTilted,
      offlineCaps,
      [0.03],
      [[-0.35, 0.35]],
      0.01,
    );
    expect(resOffline.controls).toEqual([0.03]);
    expect(resOffline.telemetry[0]).toMatchObject({
      status: "sensor_missing",
      sensorOffline: true,
      outputDelta: 0,
      diagnostic: "未安装 6轴 IMU 传感器，无法读取倾角反馈",
    });

    // 2. Derivative-on-measurement：测量值不变而目标值阶跃跳变时，D 项输出严格为 0（无微分冲击！）
    const onlineCaps = withVirtualBenchSensor(offlineCaps, true);
    const pureDerivativeLoop: ControlWiringConfig = {
      enabled: true,
      loops: [
        {
          id: "d_only",
          enabled: true,
          label: "纯微分验证",
          sensorMetric: "altitude_m",
          setpoint: 1.0,
          kp: 0,
          ki: 0,
          kd: 12,
          actuatorIndex: 0,
          sign: 1,
          integralLimit: 5,
        },
      ],
    };
    stepControlWiring(state, pureDerivativeLoop, obsTilted, onlineCaps, [0], [[-50, 50]], 0.01);
    const jumpedSetpointCfg: ControlWiringConfig = {
      ...pureDerivativeLoop,
      loops: [{ ...pureDerivativeLoop.loops[0]!, setpoint: 2.5 }],
    };
    const afterSetpointJump = stepControlWiring(
      state,
      jumpedSetpointCfg,
      obsTilted, // measured altitude_m 仍为 0.50 m
      onlineCaps,
      [0],
      [[-50, 50]],
      0.01,
    );
    expect(afterSetpointJump.controls[0]).toBe(0);
    expect(afterSetpointJump.telemetry[0]?.outputDelta).toBe(0);

    // 随后测量高度上升 +0.05 m (dt = 0.01s -> vz = +5 m/s)，产生阻尼制动项 -Kd * 5 = -60 -> 限幅到 -50 (saturated)
    const obsHigher = { ...obsTilted, altitude_m: 0.55 };
    const afterMotion = stepControlWiring(
      state,
      jumpedSetpointCfg,
      obsHigher,
      onlineCaps,
      [0],
      [[-50, 50]],
      0.01,
    );
    expect(afterMotion.controls[0]).toBe(-50);
    expect(afterMotion.telemetry[0]?.status).toBe("saturated");

    // 3. 积分抗饱和限幅验证
    const piState = createPidRuntimeState();
    const piCfg: ControlWiringConfig = {
      enabled: true,
      loops: [
        {
          id: "pi_clamp",
          enabled: true,
          label: "积分抗饱和",
          sensorMetric: "forward_speed_ms",
          setpoint: 2.0,
          kp: 2,
          ki: 10,
          kd: 0,
          actuatorIndex: 0,
          sign: 1,
          integralLimit: 1.5,
        },
      ],
    };
    const zeroObs = extractKinematicsObservation(Q_ID, [0, 0, 0], [0, 0, 0], [0, 0, 0], 0);
    for (let i = 0; i < 40; i++) {
      stepControlWiring(piState, piCfg, zeroObs, onlineCaps, [0], [[-12, 12]], 0.1);
    }
    expect(Math.abs(piState.slots.pi_clamp!.integral)).toBeLessThanOrEqual(1.5);
  });

  it("SensorControlPanel 渲染传感器在/离线徽章、3 大一键闭环预设、回路参数行与实时读数", () => {
    const { workspace, assembly } = createZeroBlankSandbox();
    const bareCaps = detectMountedSensors(workspace, assembly);
    const withImuCaps = {
      ...bareCaps,
      hasImu: true,
      imu: {
        ...bareCaps.imu,
        online: true,
        hasPhysicalHardware: true,
        source: "mounted_block" as const,
        statusLabel: "已装实体传感器",
        badgeText: "IMU 在线",
      },
    };
    const actuators = [
      { name: "act_gimbal", label: "TVC 伺服舵机", unit: "rad", mode: "actuated" as const, range: [-0.35, 0.35] as const },
      { name: "vel_pump", label: "电泵无刷电机", unit: "rad/s", mode: "velocity" as const, range: [-24, 24] as const },
    ];
    const presets = buildRecommendedControlPresets(actuators, withImuCaps);
    expect(presets.map((p) => p.title)).toEqual([
      "火箭姿态自稳 + 定高悬停",
      "共轴直升机航向锁尾 + 定高",
      "四驱小车坡道定速巡航",
    ]);

    const html = renderToStaticMarkup(
      createElement(SensorControlPanel, {
        capabilities: withImuCaps,
        actuators,
        config: presets[0]!.config,
        onChange: () => {},
        telemetry: [
          {
            loopId: "rocket_pitch_tvc",
            label: "IMU 俯仰自稳 → TVC 喷管摆角",
            sensorMetric: "pitch_deg",
            measured: 2.35,
            setpoint: 0,
            error: -2.35,
            outputDelta: 0.13,
            matchedActuatorIndices: [0],
            status: "active",
            sensorOffline: false,
          },
          {
            loopId: "rocket_alt_pump",
            label: "激光高度计 → 电泵转速定高",
            sensorMetric: "altitude_m",
            measured: 0,
            setpoint: 1.0,
            error: 1.0,
            outputDelta: 0,
            matchedActuatorIndices: [],
            status: "sensor_missing",
            sensorOffline: true,
            diagnostic: "未安装激光测距高度计，无法读取高度反馈",
          },
        ],
      }),
    );

    expect(html).toContain("神经闭环控制 · 传感器 → PID → 执行器");
    expect(html).toContain("IMU 在线");
    expect(html).toContain("高度计离线 — 请在自由拼装加装激光高度计");
    expect(html).toContain("火箭姿态自稳 + 定高悬停");
    expect(html).toContain("共轴直升机航向锁尾 + 定高");
    expect(html).toContain("四驱小车坡道定速巡航");
    expect(html).toContain("新增闭环通道");
    expect(html).toContain("输出修正 +0.13");
    expect(html).toContain("未安装激光测距高度计，无法读取高度反馈");

    // Collapsed mode check
    const collapsedHtml = renderToStaticMarkup(
      createElement(SensorControlPanel, {
        capabilities: bareCaps,
        actuators: [],
        config: createEmptyControlWiringConfig(),
        onChange: () => {},
        defaultExpanded: false,
      }),
    );
    expect(collapsedHtml).toContain("未装传感器（盲飞离线）");
  });
});

describe("MuJoCo WASM 实时闭环神经控制端到端物理验证", () => {
  let mj: MainModule;
  const allocatedModels: MjModel[] = [];
  const allocatedData: MjData[] = [];

  beforeAll(async () => {
    const wasm = await readFile(fileURLToPath(import.meta.resolve("@mujoco/mujoco/mujoco.wasm")));
    mj = await loadMujoco({ wasmBinary: wasm });
  }, 20_000);

  afterEach(() => {
    for (const d of allocatedData.splice(0)) d.delete();
    for (const m of allocatedModels.splice(0)) m.delete();
  });

  it("火箭姿态自稳 + 定高悬停预设：在真实 MuJoCo 中抵御侧风冲击并稳定悬停；未装传感器时盲飞离线输出为 0", async () => {
    const { workspace, assembly } = buildReusableRocketTemplate();
    const compiled = compileAssemblyToMujoco(workspace, assembly, { arena: "launch_complex" });
    const model = await compileImportedModel(mj, compiled.bundle);
    allocatedModels.push(model);
    const data = new mj.MjData(model);
    allocatedData.push(data);

    mj.mj_resetData(model, data);
    mj.mj_forward(model, data);

    const initialZ = Number((data.qpos as Float64Array)[2]!);
    const dt = 0.002;
    const ranges = compiled.actuatorMeta.map((a) => [a.range[0], a.range[1]] as [number, number]);
    const zeroBase = compiled.actuatorMeta.map(() => 0);

    // A. 对照：若传感器离线（如从 0 拼装未挂载 IMU/高度计），闭环不产生任何推力或摆角修正
    const blindCaps = detectMountedSensors(createZeroBlankSandbox().workspace, createZeroBlankSandbox().assembly);
    const presetsForBlind = buildRecommendedControlPresets(compiled.actuatorMeta, blindCaps);
    const rocketPreset = presetsForBlind.find((p) => p.id === "rocket_attitude_hover")!;
    const blindPid = createPidRuntimeState();
    const obs0 = extractKinematicsObservation(
      [1, 0, 0, 0],
      [0, 0, initialZ],
      [0, 0, 0],
      [0, 0, 0],
      initialZ,
    );
    const blindStep = stepControlWiring(
      blindPid,
      rocketPreset.config,
      obs0,
      blindCaps,
      zeroBase,
      ranges,
      dt,
    );
    expect(blindStep.controls).toEqual([0, 0]);
    expect(blindStep.telemetry.every((t) => t.status === "sensor_missing" && t.sensorOffline)).toBe(true);

    // B. 传感器在线：运行 1500 个 2ms 物理步 (3.0 s)，并在 t = 0.7..0.95 s 施加高空横向阵风力矩冲击
    const onlineCaps = detectMountedSensors(workspace, assembly);
    const presetsOnline = buildRecommendedControlPresets(compiled.actuatorMeta, onlineCaps);
    const activeRocketCfg = presetsOnline.find((p) => p.id === "rocket_attitude_hover")!.config;
    const pidState = createPidRuntimeState();

    // Root body id is body 1 (core_stage)
    const rootBodyId = 1;

    for (let step = 0; step < 1500; step++) {
      const qpos = data.qpos as Float64Array;
      const qvel = data.qvel as Float64Array;
      const obs = extractKinematicsObservation(
        [qpos[3]!, qpos[4]!, qpos[5]!, qpos[6]!],
        [qpos[0]!, qpos[1]!, qpos[2]!],
        [qvel[0]!, qvel[1]!, qvel[2]!],
        [qvel[3]!, qvel[4]!, qvel[5]!],
        initialZ,
      );

      const { controls } = stepControlWiring(
        pidState,
        activeRocketCfg,
        obs,
        onlineCaps,
        zeroBase,
        ranges,
        dt,
      );
      (data.ctrl as Float64Array).set(controls);

      const xfrc = data.xfrc_applied as Float64Array;
      const off = 6 * rootBodyId;
      if (step >= 350 && step < 475) {
        xfrc[off] = 6.5;
        xfrc[off + 4] = 0.65; // 0.10 m 气动压心侧风倾覆力矩
      } else {
        xfrc[off] = 0;
        xfrc[off + 4] = 0;
      }

      mj.mj_step(model, data);
    }

    const finalQpos = data.qpos as Float64Array;
    const finalQvel = data.qvel as Float64Array;
    const finalObs = extractKinematicsObservation(
      [finalQpos[3]!, finalQpos[4]!, finalQpos[5]!, finalQpos[6]!],
      [finalQpos[0]!, finalQpos[1]!, finalQpos[2]!],
      [finalQvel[0]!, finalQvel[1]!, finalQvel[2]!],
      [finalQvel[3]!, finalQvel[4]!, finalQvel[5]!],
      initialZ,
    );

    // 抵御侧风后保持直立 (总倾角 < 12°) 且稳定悬停在相对高度 1.0 m 附近
    expect(finalObs.tilt_deg).toBeLessThan(12);
    expect(finalObs.altitude_m).toBeGreaterThan(0.75);
    expect(finalObs.altitude_m).toBeLessThan(1.25);
  });

  it("四驱小车坡道定速巡航预设：磁编码器闭环驱动四轮电机平稳爬上 10° 斜坡", async () => {
    const { workspace, assembly } = buildFourWheelRoverTemplate();
    const compiled = compileAssemblyToMujoco(workspace, assembly, { arena: "flat_ramp" });
    const model = await compileImportedModel(mj, compiled.bundle);
    allocatedModels.push(model);
    const data = new mj.MjData(model);
    allocatedData.push(data);

    mj.mj_resetData(model, data);
    mj.mj_forward(model, data);

    const initialX = Number((data.qpos as Float64Array)[0]!);
    const initialZ = Number((data.qpos as Float64Array)[2]!);
    const caps = detectMountedSensors(workspace, assembly);
    const roverPreset = buildRecommendedControlPresets(compiled.actuatorMeta, caps).find(
      (p) => p.id === "rover_cruise_speed",
    )!;
    expect(roverPreset.recommended).toBe(true);

    const pidState = createPidRuntimeState();
    const ranges = compiled.actuatorMeta.map((a) => [a.range[0], a.range[1]] as [number, number]);
    const zeroBase = compiled.actuatorMeta.map(() => 0);

    for (let step = 0; step < 1250; step++) {
      const qpos = data.qpos as Float64Array;
      const qvel = data.qvel as Float64Array;
      const obs = extractKinematicsObservation(
        [qpos[3]!, qpos[4]!, qpos[5]!, qpos[6]!],
        [qpos[0]!, qpos[1]!, qpos[2]!],
        [qvel[0]!, qvel[1]!, qvel[2]!],
        [qvel[3]!, qvel[4]!, qvel[5]!],
        initialZ,
      );
      const { controls } = stepControlWiring(
        pidState,
        roverPreset.config,
        obs,
        caps,
        zeroBase,
        ranges,
        0.002,
      );
      (data.ctrl as Float64Array).set(controls);
      mj.mj_step(model, data);
    }

    const finalQpos = data.qpos as Float64Array;
    expect(finalQpos[0]! - initialX).toBeGreaterThan(0.45);
    expect(finalQpos[2]! - initialZ).toBeGreaterThan(0.03);
  });

  it("从 0 拼装共轴双旋翼飞行器（加装 6轴 IMU + 激光高度计）：共轴锁尾 + 定高预设抵消偏航反扭并稳定悬停", async () => {
    // 从 0 搭建：机身圆筒舱 + 承力环 + 上下 2 台独立高速无刷电机 + 2 副纯桨叶（不加机械 coupledTo，完全靠 IMU 偏航差动闭环锁尾！）
    let { workspace, assembly } = createZeroBlankSandbox();
    ({ workspace, assembly } = placeRootBlockInSandbox(workspace, assembly, "tank_cylinder"));
    assembly = parseMechanicalAssembly({ ...assembly, baseMobility: "free" });
    ({ workspace, assembly } = snapBlockOntoAssembly(workspace, assembly, "gimbal_yoke", "tank_cylinder_1", "top"));
    ({ workspace, assembly } = snapBlockOntoAssembly(workspace, assembly, "bldc_motor", "gimbal_yoke_1", "pump_bay"));
    ({ workspace, assembly } = snapBlockOntoAssembly(workspace, assembly, "passive_blade", "bldc_motor_1", "shaft_tip"));
    ({ workspace, assembly } = snapBlockOntoAssembly(workspace, assembly, "bldc_motor", "gimbal_yoke_1", "top"));
    ({ workspace, assembly } = snapBlockOntoAssembly(workspace, assembly, "passive_blade", "bldc_motor_2", "shaft_tip"));

    // 未装传感器时默认盲飞离线
    const blindCaps = detectMountedSensors(workspace, assembly);
    expect(blindCaps.hasImu).toBe(false);
    expect(blindCaps.hasAltimeter).toBe(false);

    // 对称加装实体 6轴 IMU 与激光测距高度计
    ({ workspace, assembly } = attachSensorBlock(workspace, assembly, "sensor_imu_6dof", "tank_cylinder_1", "rim_px"));
    ({ workspace, assembly } = attachSensorBlock(workspace, assembly, "sensor_altimeter_lidar", "tank_cylinder_1", "rim_nx"));

    const mountedCaps = detectMountedSensors(workspace, assembly);
    expect(mountedCaps.hasImu).toBe(true);
    expect(mountedCaps.hasAltimeter).toBe(true);
    expect(mountedCaps.summaryStatusLabel).toContain("已装实体传感器");

    const compiled = compileAssemblyToMujoco(workspace, assembly, { arena: "launch_complex", baseMobility: "free" });
    const model = await compileImportedModel(mj, compiled.bundle);
    allocatedModels.push(model);
    const engine = createImportedPhysics(mj, model);

    try {
      const pointId = compiled.recommendedRun.pointId;
      const s0 = engine.liveReset({ pointId });
      const initialZ = s0.qpos[2]!;

      const coaxPreset = buildRecommendedControlPresets(compiled.actuatorMeta, mountedCaps).find(
        (p) => p.id === "coaxial_yaw_altitude",
      )!;
      expect(coaxPreset.recommended).toBe(true);

      const pidState = createPidRuntimeState();
      const ranges = compiled.actuatorMeta.map((a) => [a.range[0], a.range[1]] as [number, number]);
      const zeroBase = compiled.actuatorMeta.map(() => 0);

      let latest = s0;
      for (let frame = 0; frame < 160; frame++) {
        const obs = extractKinematicsObservation(
          [latest.qpos[3]!, latest.qpos[4]!, latest.qpos[5]!, latest.qpos[6]!],
          [latest.qpos[0]!, latest.qpos[1]!, latest.qpos[2]!],
          [latest.qvel[0]!, latest.qvel[1]!, latest.qvel[2]!],
          [latest.qvel[3]!, latest.qvel[4]!, latest.qvel[5]!],
          initialZ,
        );
        const { controls } = stepControlWiring(
          pidState,
          coaxPreset.config,
          obs,
          mountedCaps,
          zeroBase,
          ranges,
          0.016,
        );
        latest = engine.liveStep({
          steps: 8,
          controls,
          pointId,
        });
      }

      const finalObs = extractKinematicsObservation(
        [latest.qpos[3]!, latest.qpos[4]!, latest.qpos[5]!, latest.qpos[6]!],
        [latest.qpos[0]!, latest.qpos[1]!, latest.qpos[2]!],
        [latest.qvel[0]!, latest.qvel[1]!, latest.qvel[2]!],
        [latest.qvel[3]!, latest.qvel[4]!, latest.qvel[5]!],
        initialZ,
      );

      // 双桨等量反向升空悬停在 ~1.0 m，且偏航角速度被 IMU 差动反扭锁死接近 0 °/s
      expect(finalObs.altitude_m).toBeGreaterThan(0.75);
      expect(finalObs.altitude_m).toBeLessThan(1.25);
      expect(Math.abs(finalObs.yaw_rate_dps)).toBeLessThan(15);
    } finally {
      engine.dispose();
    }
  });
});
