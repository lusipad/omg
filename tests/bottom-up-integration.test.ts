import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import loadMujoco, { type MainModule, type MjModel } from "@mujoco/mujoco";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { detectAssemblyInterferences } from "../contracts/assembly-analysis";
import { encapsulateUserModule, snapModuleOntoAssembly } from "../contracts/machine-evolution";
import { inspectMechanicalAssembly } from "../contracts/mechanical-assembly";
import {
  buildCompleteFromZeroMotorAssembly,
  encapsulateMotorAsDevicePackage,
} from "../contracts/motor-from-zero";
import { compileAssemblyToMujoco } from "../contracts/mujoco-compiler";
import { deriveAssemblyPhysicsModel, evaluateFromZeroLab } from "../contracts/physics-explainer";
import {
  createZeroBlankSandbox,
  findBestSnapTarget,
  placeRootBlockInSandbox,
  SANDBOX_BLOCKS,
  setAssemblyBaseMobility,
  snapBlockOntoAssembly,
} from "../contracts/sandbox-challenges";
import {
  buildRecommendedControlPresets,
  detectMountedSensors,
} from "../contracts/sensor-control";
import { LEARNING_TOPICS } from "../src/lib/learning-topics";
import { createImportedPhysics } from "../src/lib/imported-physics-core";
import { compileImportedModel } from "../src/lib/imported-physics-model";

let mj: MainModule;
const allocatedModels: MjModel[] = [];

beforeAll(async () => {
  const wasm = await readFile(fileURLToPath(import.meta.resolve("@mujoco/mujoco/mujoco.wasm")));
  mj = await loadMujoco({ wasmBinary: wasm });
}, 20_000);

afterEach(() => {
  for (const model of allocatedModels.splice(0)) {
    model.delete();
  }
});

async function openWasmEngine(compiled: ReturnType<typeof compileAssemblyToMujoco>) {
  const model = await compileImportedModel(mj, compiled.bundle);
  allocatedModels.push(model);
  const engine = createImportedPhysics(mj, model);
  return { model, engine };
}

describe("从 0 到万物自下而上全链路物理闭环集成测试 (Layer 1 电机 → Layer 2 能量/推进剂 → Layer 3 传感PID闭环)", () => {
  it("原理路线全部 4 大核心主题均具备完整 Step ③ 从零亲手搭引导实验，且积木库包含电机/能源/传感器全部 13 件新原子积木", () => {
    expect(LEARNING_TOPICS.map((t) => t.labId)).toEqual([
      "lab-rocket",
      "lab-coaxial",
      "lab-rover",
      "lab-motor",
    ]);

    const blockIds = new Set(SANDBOX_BLOCKS.map((b) => b.id));
    for (const id of [
      "motor_atom_stator",
      "motor_atom_windings",
      "motor_atom_rotor_pm",
      "motor_atom_bearing",
      "motor_atom_hall",
      "motor_atom_esc",
      "energy_battery_6s",
      "energy_battery_hv",
      "energy_propellant_tank",
      "energy_heatsink_fin",
      "sensor_imu_6dof",
      "sensor_altimeter_lidar",
      "sensor_rotary_encoder",
    ]) {
      expect(blockIds.has(id)).toBe(true);
    }
  });

  it("(a) 从 0 原子手搓无刷电机 → 封装为总成模块 → 驱动火箭叶轮+喷管在 MuJoCo 拔地升空；缺少霍尔/电调换相时严格 0 推力不起飞", async () => {
    // 1. 通过沙盒公开吸附接口逐件拼出 6 原子无刷电机，并校验 lab-motor 引导与 output=shaft_tip
    let { workspace: mWs, assembly: mAsm } = createZeroBlankSandbox();
    const rStator = placeRootBlockInSandbox(mWs, mAsm, "motor_atom_stator");
    mWs = rStator.workspace;
    mAsm = rStator.assembly;

    for (const atomId of [
      "motor_atom_bearing",
      "motor_atom_windings",
      "motor_atom_rotor_pm",
      "motor_atom_hall",
      "motor_atom_esc",
    ] as const) {
      const target = findBestSnapTarget(mWs, mAsm, atomId);
      expect(target).not.toBeNull();
      const snapped = snapBlockOntoAssembly(
        mWs,
        mAsm,
        atomId,
        target!.parentNodeId,
        target!.parentMountId,
      );
      mWs = snapped.workspace;
      mAsm = snapped.assembly;
    }

    // 即使在转子之后再装霍尔与电调，总成输出口依然精准保留在永磁转子的 shaft_tip
    expect(mAsm.output.node).toContain("motor_atom_rotor_pm");
    expect(mAsm.output.mount).toBe("shaft_tip");

    const encapZ = encapsulateMotorAsDevicePackage(mWs, mAsm, {
      model: "自造高速无刷电机",
      shaftAxis: "z",
    });
    const motorModel = deriveAssemblyPhysicsModel(encapZ.workspace, mAsm);
    const labMotorEval = evaluateFromZeroLab("lab-motor", encapZ.workspace, mAsm, motorModel, {
      motorModuleSaved: true,
    });
    expect(labMotorEval.readyForSim).toBe(true);

    const userMotorMod = encapsulateUserModule(
      encapZ.workspace,
      encapZ.motorPackage.mechanics?.kind === "assembly"
        ? encapZ.motorPackage.mechanics.assembly
        : mAsm,
      "自造高速无刷电机模块",
    );

    // 2. 用该自造无刷电机拼装火箭发动机子总成并挂到箭体贮箱上
    const buildRocketWithMotorModule = (mod: typeof userMotorMod) => {
      let { workspace, assembly } = createZeroBlankSandbox();
      const sTank = placeRootBlockInSandbox(workspace, assembly, "tank_cylinder");
      workspace = sTank.workspace;
      assembly = setAssemblyBaseMobility(sTank.assembly, "free");

      const sNose = snapBlockOntoAssembly(workspace, assembly, "nose_cone", sTank.addedNodeId, "top");
      const sYoke = snapBlockOntoAssembly(sNose.workspace, sNose.assembly, "gimbal_yoke", sTank.addedNodeId, "bottom");
      workspace = sYoke.workspace;
      assembly = sYoke.assembly;

      // 将用户手搓电机模块挂入承力环同轴涡轮泵舱位 pump_bay
      const motorSnap = findBestSnapTarget(workspace, assembly, "bldc_motor");
      expect(motorSnap?.parentMountId).toBe("pump_bay");
      const gMotor = snapModuleOntoAssembly(
        workspace,
        assembly,
        mod,
        motorSnap!.parentNodeId,
        motorSnap!.parentMountId,
      );
      workspace = gMotor.workspace;
      assembly = gMotor.assembly;

      // 离心泵叶轮自动识别并扣合到自造永磁转子的 shaft_tip 上！
      const impSnap = findBestSnapTarget(workspace, assembly, "pump_impeller");
      expect(impSnap?.parentNodeId).toBe(gMotor.outputNodeId);
      expect(impSnap?.parentMountId).toBe("shaft_tip");
      const sImp = snapBlockOntoAssembly(
        workspace,
        assembly,
        "pump_impeller",
        impSnap!.parentNodeId,
        impSnap!.parentMountId,
      );

      const sServo = snapBlockOntoAssembly(sImp.workspace, sImp.assembly, "gimbal_servo", sYoke.addedNodeId, "bottom");
      const sNozzle = snapBlockOntoAssembly(sServo.workspace, sServo.assembly, "laval_nozzle", sServo.addedNodeId, "bottom");
      return sNozzle;
    };

    const workingRocket = buildRocketWithMotorModule(userMotorMod);
    expect(inspectMechanicalAssembly(workingRocket.workspace, workingRocket.assembly)).toEqual([]);

    const workingPhys = deriveAssemblyPhysicsModel(workingRocket.workspace, workingRocket.assembly);
    expect(workingPhys.sections.find((s) => s.id === "thrust")?.status).toBe("pass");
    expect(workingPhys.sections.find((s) => s.id === "electromagnetic-motor")?.status).toBe("pass");

    const workingLabEval = evaluateFromZeroLab(
      "lab-rocket",
      workingRocket.workspace,
      workingRocket.assembly,
      workingPhys,
      { engineModuleSaved: true },
    );
    expect(workingLabEval.readyForSim).toBe(true);

    const compiledOk = compileAssemblyToMujoco(workingRocket.workspace, workingRocket.assembly, {
      arena: "launch_complex",
    });
    expect(compiledOk.motorCouplings).toHaveLength(1);
    expect(compiledOk.motorCouplings[0]!.active).toBe(true);
    expect(compiledOk.motorCouplings[0]!.ratedOmegaRadS).toBeGreaterThan(18);

    const { engine: okEngine } = await openWasmEngine(compiledOk);
    try {
      const frames = okEngine.run(compiledOk.recommendedRun);
      const peakLiftM = Math.max(...frames.map((f) => f.pointM[2])) - frames[0]!.pointM[2];
      expect(peakLiftM).toBeGreaterThan(0.75);
    } finally {
      okEngine.dispose();
    }

    // 3. 对照实验：若自造电机缺少霍尔与 FOC 电调（未换相锁死在单相磁平衡角），装上火箭后严格 0 升空！
    const uncommutated = buildCompleteFromZeroMotorAssembly({
      includeHall: false,
      includeEsc: false,
    });
    const brokenMod = encapsulateUserModule(
      uncommutated.workspace,
      uncommutated.assembly,
      "未装电调半成品电机",
    );
    const brokenRocket = buildRocketWithMotorModule(brokenMod);

    const brokenPhys = deriveAssemblyPhysicsModel(brokenRocket.workspace, brokenRocket.assembly);
    expect(brokenPhys.sections.find((s) => s.id === "thrust")?.status).toBe("warn");
    expect(brokenPhys.sections.find((s) => s.id === "thrust")?.explanation).toContain("90°");

    const compiledBroken = compileAssemblyToMujoco(brokenRocket.workspace, brokenRocket.assembly, {
      arena: "launch_complex",
    });
    expect(compiledBroken.motorCouplings).toHaveLength(1);
    expect(compiledBroken.motorCouplings[0]!.active).toBe(false);
    expect(compiledBroken.motorCouplings[0]!.reason).toContain("90°");

    const { engine: brokenEngine } = await openWasmEngine(compiledBroken);
    try {
      const brokenFrames = brokenEngine.run(compiledBroken.recommendedRun);
      const brokenLiftM =
        Math.max(...brokenFrames.map((f) => f.pointM[2])) - brokenFrames[0]!.pointM[2];
      expect(brokenLiftM).toBeLessThan(0.02);
    } finally {
      brokenEngine.dispose();
    }

    // 4. 同时验证封装出的自造电机亦可驱动 lab-coaxial 与 lab-rover（Y 轴轮毂版）满足实验判据
    const encapY = encapsulateMotorAsDevicePackage(mWs, mAsm, { shaftAxis: "y" });
    const yWheelMotorMod = encapsulateUserModule(
      encapY.workspace,
      encapY.motorPackage.mechanics!.kind === "assembly"
        ? encapY.motorPackage.mechanics.assembly
        : mAsm,
      "自造轮毂电机Y",
    );
    let { workspace: rWs, assembly: rAsm } = createZeroBlankSandbox();
    const rPlate = placeRootBlockInSandbox(rWs, rAsm, "table_plate");
    rWs = rPlate.workspace;
    rAsm = setAssemblyBaseMobility(rPlate.assembly, "free");
    for (let i = 0; i < 4; i++) {
      const mHit = findBestSnapTarget(rWs, rAsm, "hub_motor_y")!;
      const gm = snapModuleOntoAssembly(rWs, rAsm, yWheelMotorMod, mHit.parentNodeId, mHit.parentMountId);
      const wHit = findBestSnapTarget(gm.workspace, gm.assembly, "passive_wheel")!;
      const sw = snapBlockOntoAssembly(gm.workspace, gm.assembly, "passive_wheel", wHit.parentNodeId, wHit.parentMountId);
      rWs = sw.workspace;
      rAsm = sw.assembly;
    }
    const roverPhys = deriveAssemblyPhysicsModel(rWs, rAsm);
    expect(evaluateFromZeroLab("lab-rover", rWs, rAsm, roverPhys).readyForSim).toBe(true);
  });

  it("(b) 推进剂实时烧蚀减重直至 MECO 0 kg 熄火（切断推力为 0 N），机载 6S 锂电重载放电至 brownout 断电，且重置无质量泄漏", async () => {
    // 1. 搭建显式液氧煤油推进剂贮箱 + 对转双电泵发动机火箭（零陀螺反扭垂直升空，纯粹验证推进剂耗尽减重与 MECO 熄火）
    let { workspace, assembly } = createZeroBlankSandbox();
    const sTank = placeRootBlockInSandbox(workspace, assembly, "energy_propellant_tank");
    workspace = sTank.workspace;
    assembly = setAssemblyBaseMobility(sTank.assembly, "free");
    const sYoke = snapBlockOntoAssembly(workspace, assembly, "gimbal_yoke", sTank.addedNodeId, "bottom");
    const sMotor1 = snapBlockOntoAssembly(sYoke.workspace, sYoke.assembly, "bldc_motor", sYoke.addedNodeId, "pump_bay");
    const sImp = snapBlockOntoAssembly(sMotor1.workspace, sMotor1.assembly, "pump_impeller", sMotor1.addedNodeId, "shaft_tip");
    const sMotor2 = snapBlockOntoAssembly(sImp.workspace, sImp.assembly, "bldc_motor", sYoke.addedNodeId, "top");
    const coupledAsm = {
      ...sMotor2.assembly,
      nodes: sMotor2.assembly.nodes.map((n) =>
        n.id === sMotor2.addedNodeId ? { ...n, coupledTo: { path: sMotor1.addedNodeId, ratio: -1 } } : n,
      ),
    };
    const sServo = snapBlockOntoAssembly(sMotor2.workspace, coupledAsm, "gimbal_servo", sYoke.addedNodeId, "bottom");
    const sNozzle = snapBlockOntoAssembly(sServo.workspace, sServo.assembly, "laval_nozzle", sServo.addedNodeId, "bottom");

    const compiledMeco = compileAssemblyToMujoco(sNozzle.workspace, sNozzle.assembly, {
      arena: "launch_complex",
    });
    expect(compiledMeco.energyTopology.hasPropellantTank).toBe(true);
    expect(compiledMeco.energyTopology.initialPropellantMassKg).toBeCloseTo(0.88, 2);

    const { model: mecoModel, engine: mecoEngine } = await openWasmEngine(compiledMeco);
    try {
      const tankBodyName = compiledMeco.energyTopology.tankNodes[0]!.sanitizedBodyName;
      const tankBodyId = mj.mj_name2id(mecoModel, mj.mjtObj.mjOBJ_BODY.value, tankBodyName);
      expect(tankBodyId).toBeGreaterThan(0);
      const wetMass0 = Number(mecoModel.body_mass[tankBodyId]);
      expect(wetMass0).toBeCloseTo(1.1, 2);

      // 在 liveStep 中全速运转电泵 (22 rad/s -> ~106 N 推力 -> ṁ ≈ 0.098 kg/s -> ~9s 垂直高空耗尽 0.88 kg 推进剂)
      const fullPumpCtrls = compiledMeco.actuatorMeta.map((a) => (a.mode === "velocity" ? 22 : 0));
      const pointId = compiledMeco.recommendedRun.pointId;
      mecoEngine.liveReset!({ pointId });

      let midMass = wetMass0;
      let latest = mecoEngine.liveStep!({ steps: 50, controls: fullPumpCtrls, pointId });
      let mecoSample = latest;
      for (let i = 0; i < 130; i++) {
        latest = mecoEngine.liveStep!({ steps: 50, controls: fullPumpCtrls, pointId }); // 0.1s per call -> up to 13s
        if (i === 40) {
          midMass = Number(mecoModel.body_mass[tankBodyId]);
        }
        if (latest.energy?.flameout) {
          mecoSample = latest;
          break;
        }
      }

      // 燃烧中途刚体质量已真实减轻，且最终推进剂归零触发 MECO flameout、有效推力缩放归零！
      expect(midMass).toBeLessThan(wetMass0 - 0.25);
      expect(mecoSample.energy?.flameout).toBe(true);
      expect(mecoSample.energy?.propellantRemainingKg).toBe(0);
      expect(mecoSample.energy?.effectiveThrustScale).toBe(0);
      expect(Number(mecoModel.body_mass[tankBodyId])).toBeCloseTo(0.22, 2);

      // MECO 后在高空继续步进 0.4s：即使持续给满油门控制量，推力与质量流量均被严格切断为 0，速度在重力与空气阻力下显著回落
      const vzAtMeco = mecoSample.qvel[2]!;
      const afterCoast = mecoEngine.liveStep!({ steps: 200, controls: fullPumpCtrls, pointId });
      const vzAfterCoast = afterCoast.qvel[2]!;
      expect(afterCoast.energy?.massFlowRateKgS).toBe(0);
      expect(afterCoast.energy?.effectiveThrustScale).toBe(0);
      expect(vzAfterCoast - vzAtMeco).toBeLessThan(-1.2);

      // 调用 liveReset 后贮箱刚体质量完整恢复满载湿重，零跨轮次泄漏！
      const resetSnap = mecoEngine.liveReset!({ pointId });
      expect(Number(mecoModel.body_mass[tankBodyId])).toBeCloseTo(wetMass0, 4);
      expect(resetSnap.energy?.propellantRemainingKg).toBeCloseTo(0.88, 2);
      expect(resetSnap.energy?.flameout).toBe(false);
    } finally {
      mecoEngine.dispose();
    }

    // 2. 加装机载 6S 高倍率锂电包 (energy_battery_6s)，在大功率电泵负载下放电触发欠压断电 brownout
    const batSnap = findBestSnapTarget(sNozzle.workspace, sNozzle.assembly, "energy_battery_6s")!;
    const withBattery = snapBlockOntoAssembly(
      sNozzle.workspace,
      sNozzle.assembly,
      "energy_battery_6s",
      batSnap.parentNodeId,
      batSnap.parentMountId,
    );
    // 加装第 2 只推进剂贮箱使推进剂充足，确保 6S 锂电先于推进剂耗尽触发 brownout
    const extraTank = snapBlockOntoAssembly(
      withBattery.workspace,
      withBattery.assembly,
      "energy_propellant_tank",
      sTank.addedNodeId,
      "top",
    );

    const compiledBat = compileAssemblyToMujoco(extraTank.workspace, extraTank.assembly, {
      arena: "launch_complex",
    });
    expect(compiledBat.energyTopology.powerSourceMode).toBe("onboard_battery");

    const { engine: batEngine } = await openWasmEngine(compiledBat);
    try {
      const ctrls = compiledBat.actuatorMeta.map((a) => (a.mode === "velocity" ? 24 : 0));
      const frames = batEngine.run({
        durationS: 14,
        controls: ctrls,
        pointId: compiledBat.recommendedRun.pointId,
      });
      const firstEnergy = frames[0]!.energy!;
      const lastEnergy = frames.at(-1)!.energy!;
      expect(firstEnergy.batterySocPct).toBe(100);
      expect(lastEnergy.brownout).toBe(true);
      expect(lastEnergy.batterySocPct).toBe(0);
      expect(lastEnergy.effectiveTorqueScale).toBe(0);
      expect(lastEnergy.effectiveThrustScale).toBe(0);
    } finally {
      batEngine.dispose();
    }
  });

  it("(c) 未装 IMU 时闭环控制报告 sensor_missing 并锁零修正；加装实体 6轴 IMU + 激光高度计后在侧风冲击下稳定悬停", async () => {
    // 1. 从 0 拼装无内置航电的两节长径比电泵 TVC 火箭（对转氧化剂/燃料双泵抵消轴向陀螺反扭）
    let { workspace, assembly } = createZeroBlankSandbox();
    const sTank1 = placeRootBlockInSandbox(workspace, assembly, "tank_cylinder");
    workspace = sTank1.workspace;
    assembly = setAssemblyBaseMobility(sTank1.assembly, "free");
    const sTank2 = snapBlockOntoAssembly(workspace, assembly, "tank_cylinder", sTank1.addedNodeId, "top");
    const sNose = snapBlockOntoAssembly(sTank2.workspace, sTank2.assembly, "nose_cone", sTank2.addedNodeId, "top");
    const sYoke = snapBlockOntoAssembly(sNose.workspace, sNose.assembly, "gimbal_yoke", sTank1.addedNodeId, "bottom");
    const sMotorLox = snapBlockOntoAssembly(sYoke.workspace, sYoke.assembly, "bldc_motor", sYoke.addedNodeId, "pump_bay");
    const sImp = snapBlockOntoAssembly(sMotorLox.workspace, sMotorLox.assembly, "pump_impeller", sMotorLox.addedNodeId, "shaft_tip");
    const sMotorRp1 = snapBlockOntoAssembly(sImp.workspace, sImp.assembly, "bldc_motor", sYoke.addedNodeId, "top");
    const balancedPumpAsm = {
      ...sMotorRp1.assembly,
      nodes: sMotorRp1.assembly.nodes.map((n) =>
        n.id === sMotorRp1.addedNodeId ? { ...n, coupledTo: { path: sMotorLox.addedNodeId, ratio: -1 } } : n,
      ),
    };
    const sServoPitch = snapBlockOntoAssembly(sMotorRp1.workspace, balancedPumpAsm, "gimbal_servo", sYoke.addedNodeId, "bottom");
    const sNozzle = snapBlockOntoAssembly(
      sServoPitch.workspace,
      sServoPitch.assembly,
      "laval_nozzle",
      sServoPitch.addedNodeId,
      "bottom",
    );

    const blindRocket = sNozzle;
    const blindCaps = detectMountedSensors(blindRocket.workspace, blindRocket.assembly);
    expect(blindCaps.hasImu).toBe(false);
    expect(blindCaps.hasAltimeter).toBe(false);

    const compiledBlind = compileAssemblyToMujoco(blindRocket.workspace, blindRocket.assembly, {
      arena: "launch_complex",
    });
    const blindPresets = buildRecommendedControlPresets(compiledBlind.actuatorMeta, blindCaps);
    const rocketHoverPreset = blindPresets.find((p) => p.id === "rocket_attitude_hover")!;
    expect(rocketHoverPreset.missingSensors).toContain("imu");
    expect(rocketHoverPreset.missingSensors).toContain("altimeter");

    // 未装传感器时在 liveStep 中启用 rocket_attitude_hover：所有通道必须报告 sensor_missing，输出 0 控制
    const { engine: blindEngine } = await openWasmEngine(compiledBlind);
    try {
      const pointId = compiledBlind.recommendedRun.pointId;
      const zeroCtrls = compiledBlind.actuatorMeta.map(() => 0);
      blindEngine.liveReset!({ pointId });
      const blindSample = blindEngine.liveStep!({
        steps: 10,
        controls: zeroCtrls,
        pointId,
        controlWiring: rocketHoverPreset.config,
      });
      expect(blindSample.controlTelemetry).toBeDefined();
      expect(blindSample.controlTelemetry!.length).toBeGreaterThanOrEqual(2);
      expect(blindSample.controlTelemetry!.every((t) => t.status === "sensor_missing")).toBe(true);
    } finally {
      blindEngine.dispose();
    }

    // 2. 加装实体 6轴 IMU (sensor_imu_6dof) 与激光测距高度计 (sensor_altimeter_lidar)
    // 对称挂载 6轴 IMU 与激光测距高度计（自动落入前后对称挂点 neg_y / pos_y，保持质心 X=0, Y=0 零偏置）
    const imuSnap = findBestSnapTarget(blindRocket.workspace, blindRocket.assembly, "sensor_imu_6dof")!;
    expect(imuSnap.parentMountId).toBe("neg_y");
    const withImu = snapBlockOntoAssembly(
      blindRocket.workspace,
      blindRocket.assembly,
      "sensor_imu_6dof",
      imuSnap.parentNodeId,
      imuSnap.parentMountId,
    );
    const lidarSnap = findBestSnapTarget(withImu.workspace, withImu.assembly, "sensor_altimeter_lidar")!;
    expect(lidarSnap.parentMountId).toBe("pos_y");
    const withBothSensors = snapBlockOntoAssembly(
      withImu.workspace,
      withImu.assembly,
      "sensor_altimeter_lidar",
      lidarSnap.parentNodeId,
      lidarSnap.parentMountId,
    );

    const onlineCaps = detectMountedSensors(withBothSensors.workspace, withBothSensors.assembly);
    expect(onlineCaps.hasImu).toBe(true);
    expect(onlineCaps.hasAltimeter).toBe(true);

    const compiledArmed = compileAssemblyToMujoco(withBothSensors.workspace, withBothSensors.assembly, {
      arena: "launch_complex",
    });
    const onlineHoverPreset = buildRecommendedControlPresets(
      compiledArmed.actuatorMeta,
      onlineCaps,
    ).find((p) => p.id === "rocket_attitude_hover")!;
    expect(onlineHoverPreset.missingSensors).toEqual([]);

    // 在 liveStep 中运行 3.2s，并在爬升阶段施加 +X 侧风扰动冲击，验证闭环自稳悬停于 ~1.0 m
    const { engine: armedEngine } = await openWasmEngine(compiledArmed);
    try {
      const pointId = compiledArmed.recommendedRun.pointId;
      const zeroCtrls = compiledArmed.actuatorMeta.map(() => 0);
      armedEngine.liveReset!({ pointId });

      let finalSample = armedEngine.liveStep!({
        steps: 10,
        controls: zeroCtrls,
        pointId,
        controlWiring: onlineHoverPreset.config,
        sensorCapabilities: onlineCaps,
      });

      for (let frame = 0; frame < 220; frame++) {
        const gust: [number, number, number] | undefined =
          frame >= 45 && frame < 60 ? [2.2, 0, 0] : undefined;
        finalSample = armedEngine.liveStep!({
          steps: 8, // 16ms per frame -> ~3.5s total
          controls: zeroCtrls,
          pointId,
          perturbForceWorldN: gust,
          controlWiring: onlineHoverPreset.config,
          sensorCapabilities: onlineCaps,
        });
      }

      expect(finalSample.controlTelemetry?.some((t) => t.status === "active")).toBe(true);
      expect(finalSample.sensorObservation).toBeDefined();
      expect(Math.abs(finalSample.sensorObservation!.pitch_deg)).toBeLessThan(8);
      expect(finalSample.sensorObservation!.altitude_m).toBeGreaterThan(0.75);
      expect(finalSample.sensorObservation!.altitude_m).toBeLessThan(1.25);
    } finally {
      armedEngine.dispose();
    }
  });

  it("(d) 浏览器端到端回归：同步双轴电机封装唯一 ID、0 误报空间干涉、TVC 舵机同轴吸附与 16s 全程耗尽回落零数值异常复位", async () => {
    // 1. 同一毫秒连续调用 encapsulateUserModule（Z 轴与 Y 轴电机模块）必须生成唯一 ID（杜绝 React duplicate key）
    const builtMotor = buildCompleteFromZeroMotorAssembly();
    expect(detectAssemblyInterferences(builtMotor.workspace, builtMotor.assembly)).toEqual([]);

    const encapZ = encapsulateMotorAsDevicePackage(builtMotor.workspace, builtMotor.assembly, {
      shaftAxis: "z",
    });
    const encapY = encapsulateMotorAsDevicePackage(builtMotor.workspace, builtMotor.assembly, {
      shaftAxis: "y",
    });
    const modZ = encapsulateUserModule(
      encapZ.workspace,
      encapZ.motorPackage.mechanics!.kind === "assembly"
        ? encapZ.motorPackage.mechanics.assembly
        : builtMotor.assembly,
      "自造高速无刷电机 (Z轴动力源)",
    );
    const modY = encapsulateUserModule(
      encapY.workspace,
      encapY.motorPackage.mechanics!.kind === "assembly"
        ? encapY.motorPackage.mechanics.assembly
        : builtMotor.assembly,
      "自造无刷轮毂电机 (Y轴轮驱)",
    );
    expect(modZ.id).not.toBe(modY.id);

    // 2. 在自由拼装按真实用户点击顺序：推进剂贮箱 -> 头锥 -> 承力环 -> 自造电机 -> 泵叶轮 -> TVC 舵机 -> 纯喷管
    let { workspace, assembly } = createZeroBlankSandbox();
    const sTank = placeRootBlockInSandbox(workspace, assembly, "energy_propellant_tank");
    workspace = sTank.workspace;
    assembly = setAssemblyBaseMobility(sTank.assembly, "free");

    const noseHit = findBestSnapTarget(workspace, assembly, "nose_cone")!;
    expect(noseHit.parentMountId).toBe("top");
    const sNose = snapBlockOntoAssembly(workspace, assembly, "nose_cone", noseHit.parentNodeId, noseHit.parentMountId);

    const yokeHit = findBestSnapTarget(sNose.workspace, sNose.assembly, "gimbal_yoke")!;
    expect(yokeHit.parentMountId).toBe("bottom");
    const sYoke = snapBlockOntoAssembly(sNose.workspace, sNose.assembly, "gimbal_yoke", yokeHit.parentNodeId, yokeHit.parentMountId);

    // 点击 TVC 舵机自动吸合到承力环底部 (gimbal_yoke::bottom)，绝不偏斜吸到贮箱侧壁 rim_px！
    const servoCheckBeforeMotor = findBestSnapTarget(sYoke.workspace, sYoke.assembly, "gimbal_servo")!;
    expect(servoCheckBeforeMotor.parentNodeId).toBe(sYoke.addedNodeId);
    expect(servoCheckBeforeMotor.parentMountId).toBe("bottom");

    // 装入自造无刷电机模块与离心泵叶轮后，TVC 舵机依然精准吸合到 gimbal_yoke::bottom，且整箭 0 空间干涉误报！
    const motorHit = findBestSnapTarget(sYoke.workspace, sYoke.assembly, "bldc_motor")!;
    expect(motorHit.parentMountId).toBe("pump_bay");
    const gMotor = snapModuleOntoAssembly(sYoke.workspace, sYoke.assembly, modZ, motorHit.parentNodeId, motorHit.parentMountId);

    const impHit = findBestSnapTarget(gMotor.workspace, gMotor.assembly, "pump_impeller")!;
    const sImp = snapBlockOntoAssembly(gMotor.workspace, gMotor.assembly, "pump_impeller", impHit.parentNodeId, impHit.parentMountId);

    const servoHit = findBestSnapTarget(sImp.workspace, sImp.assembly, "gimbal_servo")!;
    expect(servoHit.parentNodeId).toBe(sYoke.addedNodeId);
    expect(servoHit.parentMountId).toBe("bottom");
    const sServo = snapBlockOntoAssembly(sImp.workspace, sImp.assembly, "gimbal_servo", servoHit.parentNodeId, servoHit.parentMountId);

    const nozHit = findBestSnapTarget(sServo.workspace, sServo.assembly, "laval_nozzle")!;
    expect(nozHit.parentNodeId).toBe(sServo.addedNodeId);
    expect(nozHit.parentMountId).toBe("bottom");
    const fullRocket = snapBlockOntoAssembly(sServo.workspace, sServo.assembly, "laval_nozzle", nozHit.parentNodeId, nozHit.parentMountId);

    expect(detectAssemblyInterferences(fullRocket.workspace, fullRocket.assembly)).toEqual([]);

    // 3. 运行「⚡ 全程能量/推进剂耗尽试车 (16s)」：升空 -> 耗尽 MECO -> 高空回落触地全程 16s 零数值复位报错！
    const compiled16s = compileAssemblyToMujoco(fullRocket.workspace, fullRocket.assembly, {
      arena: "launch_complex",
    });
    const endControls = compiled16s.recommendedRun.sequence?.at(-1)?.controls ?? compiled16s.recommendedRun.controls;

    const { engine } = await openWasmEngine(compiled16s);
    try {
      const frames = engine.run({
        durationS: 16,
        controls: [...endControls],
        pointId: compiled16s.recommendedRun.pointId,
      });
      expect(frames.length).toBeGreaterThan(100);
      expect(frames.at(-1)!.timeS).toBeCloseTo(16, 1);
      expect(frames.at(-1)!.energy?.flameout).toBe(true);
      expect(frames.at(-1)!.energy?.propellantRemainingKg).toBe(0);
    } finally {
      engine.dispose();
    }
  });
});
