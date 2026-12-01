import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  createEnergyRuntimeState,
  decodeEnergyTopologyFromNumerics,
  deriveAssemblyEnergyTopology,
  encodeEnergyTopologyNumerics,
  ENERGY_BATTERY_SPECS,
  ENERGY_BLOCK_IDS,
  ENERGY_PROPELLANT_TANK_SPEC,
  estimateEnergyStepInputFromPhysics,
  isEnergyBlockId,
  readEnergySnapshot,
  resetEnergyRuntimeState,
  SANDBOX_ENERGY_BLOCKS,
  stepEnergyRuntime,
} from "../contracts/energy-ports";
import { parseMechanicalAssembly, type MechanicalAssembly } from "../contracts/mechanical-assembly";
import { primitivePartSchema } from "../contracts/primitive-parts";
import { createChallengeSolution, createZeroBlankSandbox } from "../contracts/sandbox-challenges";
import { buildPrimitivePartPackage, packageKey, parseDevicePackage } from "../contracts/twin-device";
import { emptyWorkspace, installPackage, type TwinWorkspace } from "../contracts/twin-simulation";
import { buildReusableRocketTemplate, buildRescueHelicopterTemplate } from "../contracts/universal-archetypes";
import { EnergyTelemetryStrip } from "../src/components/EnergyTelemetryStrip";

// Helper to instantiate any SandboxBlockDefinition (including SANDBOX_ENERGY_BLOCKS before Wave 2 merges them into SANDBOX_BLOCKS)
function mountEnergyBlocksRig(
  blockIds: readonly string[],
  extraNodes?: (ws: TwinWorkspace) => { ws: TwinWorkspace; nodes: MechanicalAssembly["nodes"] },
): { workspace: TwinWorkspace; assembly: MechanicalAssembly } {
  let ws = emptyWorkspace();
  const nodes: MechanicalAssembly["nodes"] = [];

  blockIds.forEach((id, idx) => {
    const def = SANDBOX_ENERGY_BLOCKS.find((b) => b.id === id);
    if (!def) throw new Error(`Missing energy block ${id}`);
    const pkg = buildPrimitivePartPackage({
      manufacturer: "构元积木",
      model: def.name,
      revision: "E1",
      primitive: def.spec,
      joint: def.defaultJoint,
      extraOutputs: def.extraOutputs,
      behavior: def.behavior,
    });
    ws = installPackage(ws, pkg);
    const nodeId = `${id}_${idx + 1}`;
    nodes.push({
      id: nodeId,
      label: def.name,
      packageKey: packageKey(pkg),
      parent: idx === 0 ? null : { node: nodes[0]!.id, mount: "top" },
    });
  });

  if (extraNodes) {
    const built = extraNodes(ws);
    ws = built.ws;
    nodes.push(...built.nodes);
  }

  const rootId = nodes[0]?.id ?? "";
  const assembly = parseMechanicalAssembly({
    schemaVersion: 1,
    kind: "mechanical-assembly",
    id: "test-energy-rig",
    name: "能量测试台",
    baseMobility: "free",
    nodes,
    output: { node: rootId, mount: rootId ? "top" : "" },
    commands: {},
  });

  return { workspace: ws, assembly };
}

// Verify ENERGY_BLOCK_IDS matches SANDBOX_ENERGY_BLOCKS union
type _VerifyBlockCount = typeof SANDBOX_ENERGY_BLOCKS[number]["id"];
const _verifyIds: readonly _VerifyBlockCount[] = ENERGY_BLOCK_IDS;
void _verifyIds;

describe("Layer 2 能量端口、机载锂电、推进剂耗尽 (MECO) 与绕组热模型", () => {
  it("4 个基础能量/推进剂/散热积木符合 PrimitivePartSpec 与 DevicePackage 严格契约", () => {
    expect(SANDBOX_ENERGY_BLOCKS).toHaveLength(4);
    expect(SANDBOX_ENERGY_BLOCKS.map((b) => b.id)).toEqual([
      "energy_battery_6s",
      "energy_battery_hv",
      "energy_propellant_tank",
      "energy_heatsink_fin",
    ]);

    for (const block of SANDBOX_ENERGY_BLOCKS) {
      expect(isEnergyBlockId(block.id)).toBe(true);
      const parsedSpec = primitivePartSchema.parse(block.spec);
      expect(parsedSpec.shape).toBe(block.spec.shape);

      const pkg = buildPrimitivePartPackage({
        manufacturer: "构元积木",
        model: block.name,
        revision: "B1",
        primitive: block.spec,
        joint: block.defaultJoint,
        behavior: block.behavior,
      });
      expect(pkg.mechanics?.kind).toBe("part");
    }

    expect(ENERGY_BATTERY_SPECS.energy_battery_6s.nominalVoltageV).toBe(22.2);
    expect(ENERGY_BATTERY_SPECS.energy_battery_6s.internalResistanceOhm).toBe(0.045);
    expect(ENERGY_BATTERY_SPECS.energy_battery_6s.maxContinuousCurrentA).toBe(60);
    expect(ENERGY_BATTERY_SPECS.energy_battery_hv.nominalVoltageV).toBe(400);
    expect(ENERGY_PROPELLANT_TANK_SPEC.dryMassKg).toBeCloseTo(0.22, 4);
    expect(ENERGY_PROPELLANT_TANK_SPEC.propellantMassKg).toBeCloseTo(0.88, 4);
  });

  it("优雅电源回退：未装电池旧版模板默认 bench_tether，同时自动识别旧版火箭贮箱并排除太阳帆板/防晃挡板", () => {
    const empty = createZeroBlankSandbox();
    const emptyTopo = deriveAssemblyEnergyTopology(empty.workspace, empty.assembly);
    expect(emptyTopo.powerSourceMode).toBe("bench_tether");
    expect(emptyTopo.hasPropellantTank).toBe(false);
    expect(emptyTopo.batteryCount).toBe(0);

    // 工业滑台模板：外接稳压源 + 无贮箱
    const axis1 = createChallengeSolution("level-1-axis");
    const axisTopo = deriveAssemblyEnergyTopology(axis1.workspace, axis1.assembly);
    expect(axisTopo.powerSourceMode).toBe("bench_tether");
    expect(axisTopo.hasPropellantTank).toBe(false);
    expect(axisTopo.powerPromptText).toContain("外接稳压源");

    // 两级可回收火箭成品模板：自动识别一级/二级贮箱，且不会将卫星太阳电池帆板误判为机载锂电包，也不会把防晃挡板算作贮箱
    const rocket = buildReusableRocketTemplate();
    const rocketTopo = deriveAssemblyEnergyTopology(rocket.workspace, rocket.assembly);
    expect(rocketTopo.powerSourceMode).toBe("bench_tether");
    expect(rocketTopo.hasPropellantTank).toBe(true);
    expect(rocketTopo.tankNodes.map((t) => t.nodePath)).toEqual(["core_stage", "upper_stage"]);
    expect(rocketTopo.initialPropellantMassKg).toBeGreaterThan(0.5);
    expect(rocketTopo.totalTankDryMassKg).toBeGreaterThan(0.1);
    const shareSum = rocketTopo.tankNodes.reduce((acc, t) => acc + t.propellantShare, 0);
    expect(shareSum).toBeCloseTo(1, 5);
  });

  it("挂载 6S / 400V 锂电包与并联电池组、封装子总成时准确聚合容量、内阻与高压母线", () => {
    const single6s = mountEnergyBlocksRig(["energy_battery_6s"]);
    const topo6s = deriveAssemblyEnergyTopology(single6s.workspace, single6s.assembly);
    expect(topo6s.powerSourceMode).toBe("onboard_battery");
    expect(topo6s.batteryCount).toBe(1);
    expect(topo6s.nominalBusVoltageV).toBe(22.2);
    expect(topo6s.internalResistanceOhm).toBe(0.045);
    expect(topo6s.maxContinuousCurrentA).toBe(60);

    // 双 6S 并联：容量与最大持续电流翻倍，等效内阻减半 (0.0225 Ω)
    const dual6s = mountEnergyBlocksRig(["energy_battery_6s", "energy_battery_6s"]);
    const topoDual = deriveAssemblyEnergyTopology(dual6s.workspace, dual6s.assembly);
    expect(topoDual.batteryCount).toBe(2);
    expect(topoDual.internalResistanceOhm).toBeCloseTo(0.0225, 4);
    expect(topoDual.maxContinuousCurrentA).toBe(120);
    expect(topoDual.nominalEnergyWh).toBeCloseTo(199.8, 1);

    // 封装在子总成内部的 400V 高压电池 + 铝合金散热器能被递归识别
    const subRig = mountEnergyBlocksRig(["energy_battery_hv", "energy_heatsink_fin"]);
    const subPkg = parseDevicePackage({
      schemaVersion: 1,
      manufacturer: "构元测试",
      model: "高压电推进动力舱子总成",
      revision: "M1",
      source: { kind: "local", url: "", title: "动力舱", locator: "子总成", excerpt: "400V+散热" },
      ports: [],
      rules: [],
      mechanics: { kind: "assembly", assembly: subRig.assembly },
    });
    const tankDef = SANDBOX_ENERGY_BLOCKS.find((b) => b.id === "energy_propellant_tank")!;
    const tankPkg = buildPrimitivePartPackage({
      model: tankDef.name,
      primitive: tankDef.spec,
      joint: tankDef.defaultJoint,
      behavior: tankDef.behavior,
    });
    const hostWs = [tankPkg, subPkg, ...subRig.workspace.packages].reduce(installPackage, emptyWorkspace());
    const hostAssembly = parseMechanicalAssembly({
      schemaVersion: 1,
      kind: "mechanical-assembly",
      id: "encapsulated-rocket",
      name: "封装动力舱火箭",
      baseMobility: "free",
      nodes: [
        { id: "energy_propellant_tank_1", label: tankDef.name, packageKey: packageKey(tankPkg), parent: null },
        { id: "power_pack_mod", label: "动力舱模块", packageKey: packageKey(subPkg), parent: { node: "energy_propellant_tank_1", mount: "bottom" } },
      ],
      output: { node: "energy_propellant_tank_1", mount: "top" },
      commands: {},
    });

    const hostTopo = deriveAssemblyEnergyTopology(hostWs, hostAssembly);
    expect(hostTopo.powerSourceMode).toBe("onboard_battery");
    expect(hostTopo.nominalBusVoltageV).toBe(400);
    expect(hostTopo.explicitHeatsinkCount).toBe(1);
    expect(hostTopo.hasPropellantTank).toBe(true);
    expect(hostTopo.initialPropellantMassKg).toBeCloseTo(0.88, 4);
  });

  it("机载 6S 锂电在重载下呈现真实 I·R_int 压降，并在 8–20s 试验窗口内耗尽触发低压断电 (brownout)", () => {
    const rig = mountEnergyBlocksRig(["energy_battery_6s", "energy_heatsink_fin"]);
    const topo = deriveAssemblyEnergyTopology(rig.workspace, rig.assembly);
    const state = createEnergyRuntimeState(topo);

    const initSnap = readEnergySnapshot(state);
    expect(initSnap.batterySocPct).toBe(100);
    expect(initSnap.busVoltageV).toBe(22.2);
    expect(initSnap.brownout).toBe(false);

    // 施加约 ~420 W 机械轴负载：预计电功率 ~485 W，耗尽 ~5200 J 约需 10.7 s（落在 8–20 s 区间内）
    const firstStep = stepEnergyRuntime(state, {
      dtS: 0.5,
      motorMechanicalPowerW: 420,
      motorStallCurrentA: 8,
      totalPumpThrustN: 0,
    });
    expect(firstStep.busCurrentA).toBeGreaterThan(18);
    expect(firstStep.voltageSagV).toBeCloseTo(firstStep.busCurrentA * 0.045, 2);
    expect(firstStep.busVoltageV).toBeLessThan(22.2);
    expect(firstStep.batterySocPct).toBeLessThan(100);
    expect(firstStep.brownout).toBe(false);

    let brownoutTimeS: number | null = null;
    let last = firstStep;
    for (let step = 2; step <= 40; step++) {
      last = stepEnergyRuntime(state, {
        dtS: 0.5,
        motorMechanicalPowerW: 420,
        motorStallCurrentA: 8,
        totalPumpThrustN: 0,
      });
      if (last.brownout && brownoutTimeS === null) {
        brownoutTimeS = last.elapsedTimeS;
        break;
      }
    }

    expect(brownoutTimeS).not.toBeNull();
    expect(brownoutTimeS!).toBeGreaterThanOrEqual(8);
    expect(brownoutTimeS!).toBeLessThanOrEqual(20);
    expect(last.batterySocPct).toBe(0);
    expect(last.effectiveTorqueScale).toBe(0);
    expect(last.effectiveThrustScale).toBe(0);
    expect(last.faultCode).toBe("brownout");
    expect(last.faultBadgeLabel).toBe("低压断电");

    // 重置后恢复满电
    const resetSnap = resetEnergyRuntimeState(state);
    expect(resetSnap.batterySocPct).toBe(100);
    expect(resetSnap.brownout).toBe(false);
    expect(resetSnap.effectiveTorqueScale).toBe(1);
  });

  it("火箭推进剂按 ṁ = F/v_eff 实时消耗并输出负质量增量 ΔM，在 8–15s 耗尽至 0 kg 触发 MECO 熄火", () => {
    const rig = mountEnergyBlocksRig(["energy_propellant_tank"]);
    const topo = deriveAssemblyEnergyTopology(rig.workspace, rig.assembly);
    expect(topo.hasPropellantTank).toBe(true);
    expect(topo.initialPropellantMassKg).toBeCloseTo(0.88, 4);
    expect(topo.totalTankDryMassKg).toBeCloseTo(0.22, 4);

    const state = createEnergyRuntimeState(topo);
    let mecoTimeS: number | null = null;
    let snap = readEnergySnapshot(state);

    // 85 N 标准拉瓦尔推力持续燃烧
    for (let i = 0; i < 160; i++) {
      snap = stepEnergyRuntime(state, {
        dtS: 0.1,
        motorMechanicalPowerW: 120,
        motorStallCurrentA: 6,
        totalPumpThrustN: 85,
      });
      if (snap.flameout && mecoTimeS === null) {
        mecoTimeS = snap.elapsedTimeS;
        break;
      }
    }

    expect(mecoTimeS).not.toBeNull();
    expect(mecoTimeS!).toBeGreaterThanOrEqual(8);
    expect(mecoTimeS!).toBeLessThanOrEqual(15);
    expect(snap.propellantRemainingKg).toBe(0);
    expect(snap.propellantFraction).toBe(0);
    expect(snap.currentTotalMassDeltaKg).toBeCloseTo(-0.88, 4);
    // 确认贮箱湿重 1.10 kg 加上负质量增量 -0.88 kg 恰好等于干重 0.22 kg (> 0，保护 MuJoCo 惯量正定)
    expect(topo.tankNodes[0]!.wetMassKg + snap.currentTotalMassDeltaKg).toBeCloseTo(0.22, 4);
    expect(snap.flameout).toBe(true);
    expect(snap.effectiveThrustScale).toBe(0);
    // MECO 后姿态舵机仍有外接/电池转矩可用
    expect(snap.effectiveTorqueScale).toBe(1);
    expect(snap.faultBadgeLabel).toBe("MECO 耗尽熄火");
  });

  it("无推进剂贮箱的气动旋翼构型不会误触发 MECO flameout", () => {
    const heli = buildRescueHelicopterTemplate();
    const heliTopo = deriveAssemblyEnergyTopology(heli.workspace, heli.assembly);
    expect(heliTopo.hasPropellantTank).toBe(false);

    const state = createEnergyRuntimeState(heliTopo);
    const snap = stepEnergyRuntime(state, {
      dtS: 2.0,
      motorMechanicalPowerW: 180,
      motorStallCurrentA: 9,
      totalPumpThrustN: 0,
    });
    expect(snap.flameout).toBe(false);
    expect(snap.effectiveThrustScale).toBe(1);
    expect(snap.powerSourceMode).toBe("bench_tether");
    expect(snap.busCurrentA).toBeGreaterThan(0);
  });

  it("电机绕组热模型：无散热器堵转升温越过 125°C 降额并达 165°C 过热关断；加装铝合金散热器可抑制过热烧毁", () => {
    const bareRig = mountEnergyBlocksRig(["energy_battery_hv"]);
    const cooledRig = mountEnergyBlocksRig(["energy_battery_hv", "energy_heatsink_fin"]);

    const bareTopo = deriveAssemblyEnergyTopology(bareRig.workspace, bareRig.assembly);
    const cooledTopo = deriveAssemblyEnergyTopology(cooledRig.workspace, cooledRig.assembly);
    expect(cooledTopo.thermalResistanceKPerW).toBeLessThan(bareTopo.thermalResistanceKPerW * 0.45);

    const bareState = createEnergyRuntimeState(bareTopo);
    const cooledState = createEnergyRuntimeState(cooledTopo);

    let sawDerate = false;
    let bareLast = readEnergySnapshot(bareState);
    let cooledLast = readEnergySnapshot(cooledState);

    // 32 A 堵转过载持续 6 秒 (dt = 0.2 s)
    for (let i = 0; i < 30; i++) {
      bareLast = stepEnergyRuntime(bareState, {
        dtS: 0.2,
        motorMechanicalPowerW: 0,
        motorStallCurrentA: 32,
        totalPumpThrustN: 0,
      });
      if (!bareLast.thermalTrip && bareLast.windingTempC > 125 && bareLast.windingTempC < 165) {
        sawDerate = true;
        expect(bareLast.thermalDerateScale).toBeGreaterThan(0);
        expect(bareLast.thermalDerateScale).toBeLessThan(1);
      }
      cooledLast = stepEnergyRuntime(cooledState, {
        dtS: 0.2,
        motorMechanicalPowerW: 0,
        motorStallCurrentA: 32,
        totalPumpThrustN: 0,
      });
    }

    expect(sawDerate).toBe(true);
    expect(bareLast.thermalTrip).toBe(true);
    expect(bareLast.effectiveTorqueScale).toBe(0);
    expect(bareLast.effectiveThrustScale).toBe(0);
    expect(bareLast.faultBadgeLabel).toBe("过热保护");

    // 挂载铝合金风冷散热器后，相同 32 A 过载稳态温升低于 125°C，全程满额运行不过热！
    expect(cooledLast.thermalTrip).toBe(false);
    expect(cooledLast.windingTempC).toBeLessThan(125);
    expect(cooledLast.thermalDerateScale).toBe(1);
    expect(cooledLast.effectiveTorqueScale).toBe(1);
  });

  it("结构载荷裕度与物理帧估算桥接器：峰值冲击超屈服极限触发结构过载告警", () => {
    const rig = mountEnergyBlocksRig(["energy_battery_6s"]);
    const topo = deriveAssemblyEnergyTopology(rig.workspace, rig.assembly);
    const state = createEnergyRuntimeState(topo);

    const estInput = estimateEnergyStepInputFromPhysics({
      dtS: 0.02,
      actuatorForces: [8, -8],
      actuatorVelocities: [12, 12],
      actuatorUnits: ["rad/s", "rad/s"],
      coupledPumpThrustN: 0,
      peakContactForceN: topo.frameYieldForceN * 1.25,
    });
    expect(estInput.motorMechanicalPowerW).toBeGreaterThan(150);

    const snap = stepEnergyRuntime(state, estInput);
    expect(snap.structuralOverload).toBe(true);
    expect(snap.structuralLoadPct).toBeGreaterThanOrEqual(120);
    expect(snap.faultCode).toBe("structural_overload");
    expect(snap.faultBadgeLabel).toBe("结构过载");
  });

  it("EnergyTelemetryStrip 渲染紧凑四胶囊 HUD 与展开详情抽屉，覆盖正常与故障徽章态", () => {
    const rig = mountEnergyBlocksRig(["energy_battery_6s", "energy_propellant_tank", "energy_heatsink_fin"]);
    const topo = deriveAssemblyEnergyTopology(rig.workspace, rig.assembly);
    const state = createEnergyRuntimeState(topo);

    const activeSnap = stepEnergyRuntime(state, {
      dtS: 2.0,
      motorMechanicalPowerW: 320,
      motorStallCurrentA: 14,
      totalPumpThrustN: 80,
      peakContactOrJointForceN: 95,
    });

    const htmlCollapsed = renderToStaticMarkup(
      createElement(EnergyTelemetryStrip, {
        topology: topo,
        snapshot: activeSnap,
      }),
    );
    expect(htmlCollapsed).toContain("电量 ");
    expect(htmlCollapsed).toContain("推进剂 ");
    expect(htmlCollapsed).toContain("绕组 ");
    expect(htmlCollapsed).toContain("结构 ");
    expect(htmlCollapsed).not.toContain("energy-detail-drawer");

    // 推进剂耗尽 MECO + 默认展开详情抽屉
    const mecoSnap = stepEnergyRuntime(state, {
      dtS: 15.0,
      motorMechanicalPowerW: 100,
      motorStallCurrentA: 8,
      totalPumpThrustN: 85,
    });
    const htmlExpanded = renderToStaticMarkup(
      createElement(EnergyTelemetryStrip, {
        topology: topo,
        snapshot: mecoSnap,
        defaultExpanded: true,
      }),
    );
    expect(htmlExpanded).toContain("MECO 耗尽熄火");
    expect(htmlExpanded).toContain("energy-detail-drawer");
    expect(htmlExpanded).toContain("ΔM -0.88 kg");
  });

  it("MJCF custom numeric 编解码往返一致，且 2.6s 常规基准运行保持 100% 满额推力/转矩不误动作", () => {
    expect(decodeEnergyTopologyFromNumerics([{ name: "other_num", data: [1, 2, 3] }])).toBeNull();

    const rocket = buildReusableRocketTemplate();
    const origTopo = deriveAssemblyEnergyTopology(rocket.workspace, rocket.assembly);
    const encoded = encodeEnergyTopologyNumerics(origTopo);
    expect(encoded.some((r) => r.name === "gy_ep_bus")).toBe(true);
    expect(encoded.filter((r) => r.name.startsWith("gy_ep_tank__"))).toHaveLength(2);

    const decoded = decodeEnergyTopologyFromNumerics(
      encoded.map((r) => ({ name: r.name, data: Float64Array.from(r.data) })),
    );
    expect(decoded).not.toBeNull();
    expect(decoded!.powerSourceMode).toBe("bench_tether");
    expect(decoded!.hasPropellantTank).toBe(true);
    expect(decoded!.initialPropellantMassKg).toBeCloseTo(origTopo.initialPropellantMassKg, 4);
    expect(decoded!.tankNodes.map((t) => t.sanitizedBodyName)).toEqual([
      "body_core_stage",
      "body_upper_stage",
    ]);

    // 模拟 2.6s 批次基准运行 (dt=0.02s, 130 步, 95 N 推力)：不得提前熄火或降额
    const state = createEnergyRuntimeState(decoded!);
    let snap = readEnergySnapshot(state);
    for (let i = 0; i < 130; i++) {
      const inp = estimateEnergyStepInputFromPhysics({
        dtS: 0.02,
        actuatorForces: [95, 2.5],
        actuatorVelocities: [0, 0.4],
        actuatorUnits: ["N", "rad"],
      });
      snap = stepEnergyRuntime(state, inp);
    }
    expect(snap.flameout).toBe(false);
    expect(snap.propellantRemainingKg).toBeGreaterThan(0.35);
    expect(snap.currentTotalMassDeltaKg).toBeLessThan(-0.15);
    expect(snap.effectiveThrustScale).toBe(1);
    expect(snap.effectiveTorqueScale).toBe(1);
  });
});
