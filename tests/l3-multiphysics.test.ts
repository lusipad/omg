import { describe, expect, it } from "vitest";
import { analyzeAssemblyEngineering } from "../contracts/assembly-analysis";
import { solveArticulatedAssembly } from "../contracts/articulated-kinematics";
import { buildL3PmsmCutawayDriveTemplate } from "../contracts/l3-cutaway-templates";
import { simulateL3PmsmServoDrive } from "../contracts/l3-pmsm-servodrive";
import { evalStandardAtmosphere, simulateL3RocketMission } from "../contracts/l3-rocket-mission";
import { classifyNodeFunctionalLayer } from "../contracts/machine-evolution";
import { inspectMechanicalAssembly } from "../contracts/mechanical-assembly";
import { compileAssemblyToMujoco } from "../contracts/mujoco-compiler";
import { packageKey } from "../contracts/twin-device";
import { buildReusableRocketTemplate } from "../contracts/universal-archetypes";

describe("L3 永磁同步伺服电机 + 非理想滚珠丝杠多物理场与三维内部解剖验证", () => {
  it("直流母线受限时：开启负 d 轴电流自动弱磁比不弱磁显著提升峰值转速与定位响应", () => {
    const noFw = simulateL3PmsmServoDrive({
      profile: "high_speed_step",
      durationS: 0.65,
      dcBusVoltageV: 165,
      enableFluxWeakening: false,
    });
    const withFw = simulateL3PmsmServoDrive({
      profile: "high_speed_step",
      durationS: 0.65,
      dcBusVoltageV: 165,
      enableFluxWeakening: true,
    });

    expect(noFw.summary.voltageSaturated).toBe(true);
    const minIdWithFw = Math.min(...withFw.samples.map((s) => s.idA));
    const minIdNoFw = Math.min(...noFw.samples.map((s) => s.idA));

    // 开启弱磁后注入显著负 i_d 去磁电流，突破反电势天花板获得更高峰值转速
    expect(minIdWithFw).toBeLessThan(-1.2);
    expect(minIdNoFw).toBeGreaterThan(-0.3);
    expect(withFw.summary.peakSpeedRpm).toBeGreaterThan(noFw.summary.peakSpeedRpm + 180);
  });

  it("S3 重载往复工况：焦耳铜损与铁损驱动三节点温升，引发正温度系数铜阻上升与钕铁硼磁链热衰减", () => {
    const res = simulateL3PmsmServoDrive({
      profile: "heavy_overload_s3",
      durationS: 1.8,
      currentLimitA: 12.5,
      externalLoadForceN: 240,
      initialTempC: 55,
      ambientTempC: 30,
      thermalTimeAccel: 420,
    });

    expect(res.summary.totalCopperEnergyJ).toBeGreaterThan(80);
    expect(res.summary.totalIronEnergyJ).toBeGreaterThan(0.5);
    expect(res.summary.finalWindingTempC).toBeGreaterThan(95);
    expect(res.summary.finalMagnetTempC).toBeGreaterThan(58);
    expect(res.summary.copperResistanceRisePct).toBeGreaterThan(14);
    expect(res.summary.magnetFluxDeratingPct).toBeGreaterThan(0.35);
  });

  it("正弦过象限换向工况：滚珠丝杠背隙死区引发显著半/全闭环传动误差与过象限轮廓突跳", () => {
    const zeroBacklash = simulateL3PmsmServoDrive({
      profile: "circle_reversal",
      durationS: 1.0,
      backlashHalfUm: 0,
    });
    const withBacklash = simulateL3PmsmServoDrive({
      profile: "circle_reversal",
      durationS: 1.0,
      backlashHalfUm: 30,
    });

    expect(withBacklash.summary.reversalQuadrantGlitchUm).toBeGreaterThan(
      zeroBacklash.summary.reversalQuadrantGlitchUm + 22,
    );
    expect(withBacklash.summary.maxTransmissionErrorUm).toBeGreaterThan(
      zeroBacklash.summary.maxTransmissionErrorUm + 20,
    );
  });

  it("三维内部解剖伺服总成（36件）：外壳半透明分层正确、零干涉、转子磁瓦与丝杠随滑台精确同步旋转", () => {
    const { workspace, assembly } = buildL3PmsmCutawayDriveTemplate();
    expect(inspectMechanicalAssembly(workspace, assembly)).toEqual([]);
    expect(assembly.nodes.length).toBeGreaterThanOrEqual(34);

    const pkgMap = new Map(workspace.packages.map((p) => [packageKey(p), p]));
    const housingPkg = pkgMap.get(assembly.nodes.find((n) => n.id === "stator_housing")!.packageKey);
    const coilPkg = pkgMap.get(assembly.nodes.find((n) => n.id === "stator_coil_1")!.packageKey);
    const magnetPkg = pkgMap.get(assembly.nodes.find((n) => n.id === "magnet_n1")!.packageKey);
    const nutPkg = pkgMap.get(assembly.nodes.find((n) => n.id === "ball_nut_flange")!.packageKey);

    // X-Ray 透视模式下：铝合金定子外壳归属 skeleton 半透明层，内部铜线圈/磁钢/滚珠螺母归属实体高亮层
    expect(classifyNodeFunctionalLayer(housingPkg)).toBe("skeleton");
    expect(classifyNodeFunctionalLayer(coilPkg)).toBe("actuator");
    expect(classifyNodeFunctionalLayer(magnetPkg)).toBe("actuator");
    expect(classifyNodeFunctionalLayer(nutPkg)).toBe("transmission");

    // 工程包络校核无异枝碰撞干涉，且滑台进给 +50 mm 时转子轴与丝杠均精确旋转 50 * 36 = 1800 deg (5整圈)
    const eng = analyzeAssemblyEngineering(workspace, assembly);
    expect(eng.interferences).toEqual([]);

    const solved = solveArticulatedAssembly(workspace, assembly, {
      commandOverrides: { worktable_carriage: 50 },
    });
    const rotorAngle = solved.coupledControls.find((c) => c.path === "rotor_shaft")?.value;
    const screwAngle = solved.coupledControls.find((c) => c.path === "ball_screw_1610")?.value;
    expect(rotorAngle).toBeCloseTo(1800, 5);
    expect(screwAngle).toBeCloseTo(1800, 5);

    const compiled = compileAssemblyToMujoco(workspace, assembly);
    expect(compiled.stats.equalityCount).toBe(2);
  });
});

describe("L3 两级可回收液体运载火箭全任务剖面与贮箱内脏解剖验证", () => {
  it("1976 标准大气、拉瓦尔喷管海平面→真空比冲爬升与 Summerfield 过膨胀流动分离判据准确生效", () => {
    const sl = evalStandardAtmosphere(0);
    const tropo = evalStandardAtmosphere(11_000);
    const space = evalStandardAtmosphere(130_000);

    expect(sl.pressurePa).toBeCloseTo(101_325, 0);
    expect(sl.tempK).toBeCloseTo(288.15, 2);
    expect(tropo.pressurePa).toBeGreaterThan(22_000);
    expect(tropo.pressurePa).toBeLessThan(23_200);
    expect(space.pressurePa).toBeLessThan(0.02);

    const nominal = simulateL3RocketMission({ stage1ExpansionRatio: 16 });
    const overExpanded = simulateL3RocketMission({ stage1ExpansionRatio: 48 });

    expect(nominal.summary.nozzleFlowSeparationRisk).toBe(false);
    expect(nominal.summary.seaLevelIspS).toBeGreaterThan(275);
    expect(nominal.summary.stage1PeakIspS).toBeGreaterThan(nominal.summary.seaLevelIspS + 22);
    expect(nominal.summary.stage2VacIspS).toBeCloseTo(348, 1);

    // 海平面强行采用 ε=48 大膨胀比喷管时，出口静压低于大气压 35% 触发流动分离告警且海平面比冲受损
    expect(overExpanded.summary.nozzleFlowSeparationRisk).toBe(true);
    expect(overExpanded.summary.seaLevelIspS).toBeLessThan(nominal.summary.seaLevelIspS);
  });

  it("跨声速 Max-Q 节流桶与贮箱环形防晃挡板阻尼对动压及推进剂晃动幅值具有显著抑制作用", () => {
    const throttled = simulateL3RocketMission({ enableMaxQThrottle: true });
    const unthrottled = simulateL3RocketMission({ enableMaxQThrottle: false });
    expect(throttled.summary.maxDynamicPressureKPa).toBeLessThan(
      unthrottled.summary.maxDynamicPressureKPa - 4.0,
    );

    const baffled = simulateL3RocketMission({
      baffleDampingRatio: 0.065,
      jetStreamWindMS: 60,
    });
    const unbaffled = simulateL3RocketMission({
      baffleDampingRatio: 0.004,
      jetStreamWindMS: 60,
    });
    expect(unbaffled.summary.peakSloshAmplitudeMm).toBeGreaterThan(
      baffled.summary.peakSloshAmplitudeMm * 1.45,
    );
  });

  it("完整双飞行器任务闭环：一二级分离、气动热流判据抛整流罩、二级高空加速与一级助推器 Hover-Slam 软着陆", () => {
    const mission = simulateL3RocketMission();

    expect(mission.summary.mecoTimeS).toBeGreaterThan(125);
    expect(mission.summary.mecoAltitudeKm).toBeGreaterThan(52);
    expect(mission.summary.mecoSpeedMS).toBeGreaterThan(1_550);
    expect(mission.summary.fairingJettisonTimeS).not.toBeNull();
    expect(mission.summary.finalStage2AltitudeKm).toBeGreaterThan(145);
    expect(mission.summary.finalStage2SpeedMS).toBeGreaterThan(5_200);

    // 一级助推器完成远地点爬升、三机再入点火与单机闭环 Hover-Slam 软着陆
    expect(mission.summary.boosterApogeeKm).toBeGreaterThan(mission.summary.mecoAltitudeKm + 15);
    expect(mission.summary.boosterLandingStatus).toBe("soft_landed");
    expect(mission.summary.boosterTouchdownSpeedMS).toBeLessThanOrEqual(4.5);
    expect(mission.summary.boosterRemainingPropKg).toBeGreaterThanOrEqual(0);
  });

  it("两级可回收火箭三维装配包含共底隔框、防晃挡板、COPV 氦气瓶、液氧下导流管、涡轮泵与二级 MVac 真空喷管", () => {
    const { workspace, assembly } = buildReusableRocketTemplate();
    expect(inspectMechanicalAssembly(workspace, assembly)).toEqual([]);

    const nodeIds = new Set(assembly.nodes.map((n) => n.id));
    for (const internalId of [
      "common_dome",
      "slosh_baffle_1",
      "slosh_baffle_2",
      "copv_helium_1",
      "copv_helium_2",
      "lox_downcomer",
      "gg_turbopump",
      "mvac_bell",
    ]) {
      expect(nodeIds.has(internalId)).toBe(true);
    }

    const pkgMap = new Map(workspace.packages.map((p) => [packageKey(p), p]));
    const tankShell = pkgMap.get(assembly.nodes.find((n) => n.id === "core_stage")!.packageKey);
    const baffle = pkgMap.get(assembly.nodes.find((n) => n.id === "slosh_baffle_1")!.packageKey);
    const mvac = pkgMap.get(assembly.nodes.find((n) => n.id === "mvac_bell")!.packageKey);

    expect(classifyNodeFunctionalLayer(tankShell)).toBe("skeleton");
    expect(classifyNodeFunctionalLayer(baffle)).toBe("transmission");
    expect(classifyNodeFunctionalLayer(mvac)).toBe("actuator");
  });
});
