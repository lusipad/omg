import { describe, expect, it } from "vitest";
import { snapModuleOntoAssembly, encapsulateUserModule } from "../contracts/machine-evolution";
import {
  exportMechanicalBundle,
  inspectMechanicalAssembly,
  installMechanicalBundle,
  parseMechanicalAssembly,
} from "../contracts/mechanical-assembly";
import {
  buildCompleteFromZeroMotorAssembly,
  classifyMotorAtomRole,
  deriveEmergentMotorPhysics,
  encapsulateMotorAsDevicePackage,
  evaluateFromZeroMotorLabSteps,
  FROM_ZERO_MOTOR_LAB_DEF,
  MOTOR_ATOM_BLOCK_IDS,
  placeMotorAtomRoot,
  resolveAssemblyEmergentMotors,
  resolveNodeEmergentMotor,
  SANDBOX_MOTOR_ATOM_BLOCKS,
  snapMotorAtomBlock,
} from "../contracts/motor-from-zero";
import { compileAssemblyToMujoco } from "../contracts/mujoco-compiler";
import { primitivePartSchema } from "../contracts/primitive-parts";
import {
  createZeroBlankSandbox,
  placeRootBlockInSandbox,
  SANDBOX_BLOCKS,
  snapBlockOntoAssembly,
} from "../contracts/sandbox-challenges";
import { buildPrimitivePartPackage, packageKey, parseDevicePackage } from "../contracts/twin-device";
import { installPackage } from "../contracts/twin-simulation";

describe("Layer 1 从 0 造无刷电机：电磁原子积木、涌现物理方程与子总成封装", () => {
  it("定义完整的 6 类电机原子积木，几何合法且不会将普通结构件或整机预制电机误判为电机原子", () => {
    expect(SANDBOX_MOTOR_ATOM_BLOCKS).toHaveLength(6);
    expect(SANDBOX_MOTOR_ATOM_BLOCKS.map((b) => b.id)).toEqual([...MOTOR_ATOM_BLOCK_IDS]);

    for (const block of SANDBOX_MOTOR_ATOM_BLOCKS) {
      expect(primitivePartSchema.safeParse(block.spec).success).toBe(true);
      const pkg = buildPrimitivePartPackage({
        manufacturer: "构元电机原子库",
        model: block.name,
        revision: "T1",
        primitive: block.spec,
        joint: block.defaultJoint,
        extraOutputs: block.extraOutputs,
        behavior: block.behavior,
      });
      expect(classifyMotorAtomRole(`${block.id}_1`, block.name, pkg)).not.toBeNull();
    }

    const rotorBlock = SANDBOX_MOTOR_ATOM_BLOCKS.find((b) => b.id === "motor_atom_rotor_pm")!;
    expect(rotorBlock.category).toBe("motion");
    expect(rotorBlock.defaultJointMode).toBe("velocity");
    expect(rotorBlock.defaultJoint).toEqual({
      type: "hinge",
      axis: [0, 0, 1],
      unit: "deg",
      range: [-36000, 36000],
    });
    expect(rotorBlock.extraOutputs?.some((o) => o.id === "shaft_tip")).toBe(true);

    // Non-motor standard sandbox blocks must NOT false-positive as motor atoms
    for (const nonAtomId of [
      "gimbal_yoke",
      "tank_cylinder",
      "table_plate",
      "bldc_motor",
      "hub_motor_y",
      "limit_switch",
      "pump_impeller",
      "passive_blade",
    ]) {
      const stdBlock = SANDBOX_BLOCKS.find((b) => b.id === nonAtomId)!;
      const pkg = buildPrimitivePartPackage({
        model: stdBlock.name,
        primitive: stdBlock.spec,
        joint: stdBlock.defaultJoint,
      });
      expect(classifyMotorAtomRole(`${nonAtomId}_1`, stdBlock.name, pkg)).toBeNull();
    }
  });

  it("缺少紫铜绕组时电枢电流 I=0，洛伦兹力 F=B·I·L=0，转矩与转速严格归零", () => {
    const { workspace, assembly } = buildCompleteFromZeroMotorAssembly({
      includeWindings: false,
    });
    expect(inspectMechanicalAssembly(workspace, assembly)).toEqual([]);

    const physics = deriveEmergentMotorPhysics(workspace, assembly);
    expect(physics.hasStator).toBe(true);
    expect(physics.hasPmRotor).toBe(true);
    expect(physics.hasWindings).toBe(false);
    expect(physics.operational).toBe(false);
    expect(physics.ktNmPerA).toBe(0);
    expect(physics.keVsPerRad).toBe(0);
    expect(physics.phaseResistanceOhm).toBe(0);
    expect(physics.stallTorqueNm).toBe(0);
    expect(physics.ratedTorqueNm).toBe(0);
    expect(physics.noLoadOmegaRadS).toBe(0);
    expect(physics.ratedOmegaRadS).toBe(0);
    expect(physics.ratedPowerW).toBe(0);
    expect(physics.reason).toContain("F = B·I·L = 0");
  });

  it("缺少永磁转子或缺少硅钢定子时气隙主磁通 Φ_m=0，全部机电输出严格归零", () => {
    const noRotor = buildCompleteFromZeroMotorAssembly({ includePmRotor: false });
    const pNoRotor = deriveEmergentMotorPhysics(noRotor.workspace, noRotor.assembly);
    expect(pNoRotor.hasPmRotor).toBe(false);
    expect(pNoRotor.magneticFluxWb).toBe(0);
    expect(pNoRotor.ktNmPerA).toBe(0);
    expect(pNoRotor.keVsPerRad).toBe(0);
    expect(pNoRotor.stallTorqueNm).toBe(0);
    expect(pNoRotor.noLoadOmegaRadS).toBe(0);
    expect(pNoRotor.ratedOmegaRadS).toBe(0);
    expect(pNoRotor.ratedTorqueNm).toBe(0);
    expect(pNoRotor.operational).toBe(false);
    expect(pNoRotor.rotorNodePath).toBeNull();
    expect(pNoRotor.reason).toContain("Φ_m = 0");

    // Missing stator core (open-air magnetic path)
    const zero = createZeroBlankSandbox();
    const rOnly = placeMotorAtomRoot(zero.workspace, zero.assembly, "motor_atom_rotor_pm");
    const rWithCoil = snapMotorAtomBlock(rOnly.workspace, rOnly.assembly, "motor_atom_windings");
    const rWithEsc = snapMotorAtomBlock(rWithCoil.workspace, rWithCoil.assembly, "motor_atom_esc");
    const pNoStator = deriveEmergentMotorPhysics(rWithEsc.workspace, rWithEsc.assembly);
    expect(pNoStator.hasStator).toBe(false);
    expect(pNoStator.ktNmPerA).toBe(0);
    expect(pNoStator.ratedOmegaRadS).toBe(0);
    expect(pNoStator.operational).toBe(false);
    expect(pNoStator.reason).toContain("Φ_m = 0");
  });

  it("具备定子+绕组+永磁转子但缺少电子换相时：K_t > 0 但锁死在单相磁平衡角 (ω_rated = 0)", () => {
    const noComm = buildCompleteFromZeroMotorAssembly({
      includeHall: false,
      includeEsc: false,
    });
    const pNoComm = deriveEmergentMotorPhysics(noComm.workspace, noComm.assembly);
    expect(pNoComm.hasStator).toBe(true);
    expect(pNoComm.hasWindings).toBe(true);
    expect(pNoComm.hasPmRotor).toBe(true);
    expect(pNoComm.ktNmPerA).toBeGreaterThan(0.015);
    expect(pNoComm.keVsPerRad).toBe(pNoComm.ktNmPerA);
    expect(pNoComm.hasCommutation).toBe(false);
    expect(pNoComm.commutated).toBe(false);
    expect(pNoComm.operational).toBe(false);
    expect(pNoComm.noLoadOmegaRadS).toBe(0);
    expect(pNoComm.ratedOmegaRadS).toBe(0);
    expect(pNoComm.ratedTorqueNm).toBe(0);
    expect(pNoComm.reason).toContain("90°");

    // Hall sensor alone without ESC power bridge still cannot commutate current
    const hallOnly = buildCompleteFromZeroMotorAssembly({
      includeHall: true,
      includeEsc: false,
    });
    const pHallOnly = deriveEmergentMotorPhysics(hallOnly.workspace, hallOnly.assembly);
    expect(pHallOnly.ktNmPerA).toBeGreaterThan(0.015);
    expect(pHallOnly.commutated).toBe(false);
    expect(pHallOnly.operational).toBe(false);
    expect(pHallOnly.ratedOmegaRadS).toBe(0);
  });

  it("轴承降额与完整 6 原子电机对比：缺轴承仍可旋转但效率与转速显著惩罚；完整电机效率 ~0.88 且参数随电压与几何真实响应", () => {
    const complete = buildCompleteFromZeroMotorAssembly();
    expect(inspectMechanicalAssembly(complete.workspace, complete.assembly)).toEqual([]);

    const nominal = deriveEmergentMotorPhysics(complete.workspace, complete.assembly);
    expect(nominal.operational).toBe(true);
    expect(nominal.commutated).toBe(true);
    expect(nominal.commutationMode).toBe("hall_foc");
    expect(nominal.busVoltageV).toBe(24);
    expect(nominal.ktNmPerA).toBeGreaterThan(0.02);
    expect(nominal.keVsPerRad).toBeCloseTo(nominal.ktNmPerA, 5);
    expect(nominal.phaseResistanceOhm).toBeGreaterThan(0.08);
    expect(nominal.phaseResistanceOhm).toBeLessThan(0.6);
    expect(nominal.ratedOmegaRadS).toBeGreaterThanOrEqual(18);
    expect(nominal.ratedOmegaRadS).toBeLessThanOrEqual(28);
    expect(nominal.noLoadOmegaRadS).toBeGreaterThan(nominal.ratedOmegaRadS);
    expect(nominal.electricalRatedRpm).toBeGreaterThan(5000);
    expect(nominal.stallTorqueNm).toBeGreaterThan(nominal.ratedTorqueNm);
    expect(nominal.ratedTorqueNm).toBeGreaterThan(0.2);
    expect(nominal.ratedPowerW).toBeGreaterThan(140);
    expect(nominal.efficiency).toBeCloseTo(0.88, 1);
    expect(nominal.rotorNodePath).toBe("motor_atom_rotor_pm_1");
    expect(nominal.warnings).toHaveLength(0);

    // Sensorless ESC (no Hall) runs operational with mild derating
    const sensorless = buildCompleteFromZeroMotorAssembly({ includeHall: false, includeEsc: true });
    const pSensorless = deriveEmergentMotorPhysics(sensorless.workspace, sensorless.assembly);
    expect(pSensorless.operational).toBe(true);
    expect(pSensorless.commutationMode).toBe("esc_sensorless");
    expect(pSensorless.efficiency).toBeLessThan(nominal.efficiency);
    expect(pSensorless.warnings.some((w) => w.includes("无感"))).toBe(true);

    // Missing bearing: spins at derated speed & efficiency with radial eccentricity warning
    const noBearing = buildCompleteFromZeroMotorAssembly({ includeBearing: false });
    const pNoBearing = deriveEmergentMotorPhysics(noBearing.workspace, noBearing.assembly);
    expect(pNoBearing.operational).toBe(true);
    expect(pNoBearing.frictionLossFactor).toBeGreaterThan(nominal.frictionLossFactor * 4);
    expect(pNoBearing.efficiency).toBeLessThan(nominal.efficiency - 0.2);
    expect(pNoBearing.ratedOmegaRadS).toBeLessThan(nominal.ratedOmegaRadS);
    expect(pNoBearing.ratedTorqueNm).toBeLessThan(nominal.ratedTorqueNm);
    expect(pNoBearing.warnings.some((w) => w.includes("偏心"))).toBe(true);

    // Bus voltage scaling: 12V halves speed compared to 24V
    const at12V = deriveEmergentMotorPhysics(complete.workspace, complete.assembly, { busVoltageV: 12 });
    expect(at12V.electricalNoLoadRpm).toBeCloseTo(nominal.electricalNoLoadRpm / 2, -1);
    expect(at12V.ratedOmegaRadS).toBeLessThan(nominal.ratedOmegaRadS * 0.6);

    // Geometry responsiveness: longer stator stack increases magnetic active length => higher K_t
    const statorNode = complete.assembly.nodes.find((n) => n.id === "motor_atom_stator_1")!;
    const origStatorPkg = complete.workspace.packages.find((p) => packageKey(p) === statorNode.packageKey)!;
    const longerStatorPkg = parseDevicePackage({
      ...origStatorPkg,
      revision: "LONG",
      primitive: {
        shape: "tube",
        outerRadiusMm: 18,
        innerRadiusMm: 11,
        lengthMm: 27,
        axis: "z",
        finish: "steel",
      },
    });
    const longerCoilNode = complete.assembly.nodes.find((n) => n.id === "motor_atom_windings_1")!;
    const origCoilPkg = complete.workspace.packages.find((p) => packageKey(p) === longerCoilNode.packageKey)!;
    const longerCoilPkg = parseDevicePackage({
      ...origCoilPkg,
      revision: "LONG",
      primitive: {
        shape: "tube",
        outerRadiusMm: 15.5,
        innerRadiusMm: 10.5,
        lengthMm: 24,
        axis: "z",
        finish: "brass",
      },
    });
    const wsLong = installPackage(installPackage(complete.workspace, longerStatorPkg), longerCoilPkg);
    const asmLong = parseMechanicalAssembly({
      ...complete.assembly,
      nodes: complete.assembly.nodes.map((n) =>
        n.id === statorNode.id
          ? { ...n, packageKey: packageKey(longerStatorPkg) }
          : n.id === longerCoilNode.id
            ? { ...n, packageKey: packageKey(longerCoilPkg) }
            : n,
      ),
    });
    const pLong = deriveEmergentMotorPhysics(wsLong, asmLong);
    expect(pLong.ktNmPerA).toBeGreaterThan(nominal.ktNmPerA * 1.3);
  });

  it("封装后的自造无刷电机 DevicePackage 保留涌现物理，并可直接驱动火箭涡轮泵叶轮与四驱车轮", () => {
    const built = buildCompleteFromZeroMotorAssembly();
    const encapZ = encapsulateMotorAsDevicePackage(built.workspace, built.assembly, {
      model: "自造电泵无刷电机",
      shaftAxis: "z",
    });

    // Build a Rocket turbopump stage driven by the user-encapsulated motor package!
    const zero = createZeroBlankSandbox();
    const sTank = placeRootBlockInSandbox(zero.workspace, zero.assembly, "tank_cylinder");
    const sYoke = snapBlockOntoAssembly(sTank.workspace, sTank.assembly, "gimbal_yoke", sTank.addedNodeId, "bottom");

    let rocketWs = installPackage(sYoke.workspace, encapZ.motorPackage);
    for (const dep of encapZ.workspace.packages) {
      rocketWs = installPackage(rocketWs, dep);
    }

    const motorNodeId = "user_bldc_1";
    const rocketWithMotor = parseMechanicalAssembly({
      ...sYoke.assembly,
      baseMobility: "free",
      nodes: [
        ...sYoke.assembly.nodes,
        {
          id: motorNodeId,
          label: "自造电泵无刷电机",
          packageKey: encapZ.motorPackageKey,
          parent: { node: sYoke.addedNodeId, mount: "pump_bay" },
          explodeStep: 2,
        },
      ],
    });

    // Attach impeller onto encapsulated motor's `out` (= rotor's `shaft_tip`), plus gimbal servo + Laval nozzle
    const sImpeller = snapBlockOntoAssembly(rocketWs, rocketWithMotor, "pump_impeller", motorNodeId, "out");
    const sServo = snapBlockOntoAssembly(sImpeller.workspace, sImpeller.assembly, "gimbal_servo", sYoke.addedNodeId, "bottom");
    const sNozzle = snapBlockOntoAssembly(sServo.workspace, sServo.assembly, "laval_nozzle", sServo.addedNodeId, "bottom");

    expect(inspectMechanicalAssembly(sNozzle.workspace, sNozzle.assembly)).toEqual([]);

    // Recursive emergent physics inspection across the full rocket assembly
    const rocketMotorPhysics = deriveEmergentMotorPhysics(sNozzle.workspace, sNozzle.assembly);
    expect(rocketMotorPhysics.operational).toBe(true);
    expect(rocketMotorPhysics.rotorNodePath).toBe(`${motorNodeId}/motor_atom_rotor_pm_1`);
    expect(rocketMotorPhysics.efficiency).toBeCloseTo(0.88, 1);

    // Node-level resolver for mujoco-compiler / physics-explainer
    const resolved = resolveNodeEmergentMotor(
      sNozzle.workspace,
      encapZ.motorPackage,
      motorNodeId,
      "自造电泵无刷电机",
    );
    expect(resolved).not.toBeNull();
    expect(resolved!.sourceKind).toBe("encapsulated_package");
    expect(resolved!.operational).toBe(true);
    expect(resolved!.rotorNodePath).toBe(`${motorNodeId}/motor_atom_rotor_pm_1`);
    expect(resolved!.jointAxis).toEqual([0, 0, 1]);
    expect(resolved!.mujocoActuator.ctrlRangeRadS[1]).toBeGreaterThan(20);
    expect(resolved!.mujocoActuator.forceRangeNm[1]).toBeGreaterThanOrEqual(16);

    // End-to-end MuJoCo compilation: impeller sits on spinning rotor shaft so pump_speed thruster is ACTIVE!
    const compiled = compileAssemblyToMujoco(sNozzle.workspace, sNozzle.assembly);
    expect(compiled.motorCouplings).toHaveLength(1);
    expect(compiled.motorCouplings[0]!.active).toBe(true);
    expect(compiled.motorCouplings[0]!.motorPath).toBe(`${motorNodeId}/motor_atom_rotor_pm_1`);

    // Also verify standard exportMechanicalBundle roundtrip preserves emergent motor detection
    const bundle = exportMechanicalBundle(built.workspace, built.assembly, {
      manufacturer: "构元工坊",
      model: "导出无刷电机包",
      revision: "B1",
    });
    const importedWs = installMechanicalBundle(zero.workspace, bundle);
    const rootPkg = importedWs.packages.find((p) => packageKey(p) === bundle.rootKey)!;
    const resolvedExported = resolveNodeEmergentMotor(importedWs, rootPkg, "imported_motor_1");
    expect(resolvedExported?.operational).toBe(true);

    // Verify Y-axis wheel hub motor encapsulation AND incomplete motor lockup detection
    const encapY = encapsulateMotorAsDevicePackage(built.workspace, built.assembly, {
      model: "自造轮毂电机Y",
      shaftAxis: "y",
    });
    const resolvedY = resolveNodeEmergentMotor(encapY.workspace, encapY.motorPackage, "wheel_motor_fl");
    expect(resolvedY?.operational).toBe(true);
    expect(resolvedY?.jointAxis).toEqual([0, 1, 0]);

    const broken = buildCompleteFromZeroMotorAssembly({ includeEsc: false });
    const encapBroken = encapsulateMotorAsDevicePackage(broken.workspace, broken.assembly, {
      model: "未装电调半成品电机",
    });
    const resolvedBroken = resolveNodeEmergentMotor(
      encapBroken.workspace,
      encapBroken.motorPackage,
      "broken_motor_1",
    );
    expect(resolvedBroken?.operational).toBe(false);
    expect(resolvedBroken?.commutated).toBe(false);
    expect(resolvedBroken?.mujocoActuator.forceRangeNm).toEqual([0, 0]);

    // Verify grafted CustomModuleRecord clusters (e.g. coaxial twin motors grafted onto yoke)
    const modRecord = encapsulateUserModule(built.workspace, built.assembly, "自造旋翼电机模块");
    const heli0 = createZeroBlankSandbox();
    const hYoke = placeRootBlockInSandbox(heli0.workspace, heli0.assembly, "gimbal_yoke");
    const hM1 = snapModuleOntoAssembly(hYoke.workspace, hYoke.assembly, modRecord, hYoke.addedNodeId, "pump_bay");
    const hM2 = snapModuleOntoAssembly(hM1.workspace, hM1.assembly, modRecord, hYoke.addedNodeId, "top");
    const clusters = resolveAssemblyEmergentMotors(hM2.workspace, hM2.assembly);
    expect(clusters).toHaveLength(2);
    expect(clusters.every((c) => c.operational && c.sourceKind === "assembly_cluster")).toBe(true);
  });

  it("从 0 造电机五步引导实验 (evaluateFromZeroMotorLabSteps) 随零件逐件装配推进直至封装完成", () => {
    expect(FROM_ZERO_MOTOR_LAB_DEF.id).toBe("lab-motor");

    const zero = createZeroBlankSandbox();
    const s0 = evaluateFromZeroMotorLabSteps(zero.workspace, zero.assembly);
    expect(s0).toHaveLength(5);
    expect(s0.every((s) => !s.done)).toBe(true);
    expect(s0[0]!.suggestedBlockId).toBe("motor_atom_stator");

    const a1 = placeMotorAtomRoot(zero.workspace, zero.assembly, "motor_atom_stator");
    const sAfterStator = evaluateFromZeroMotorLabSteps(a1.workspace, a1.assembly);
    expect(sAfterStator[0]!.done).toBe(false);
    expect(sAfterStator[0]!.suggestedBlockId).toBe("motor_atom_bearing");

    const a2 = snapMotorAtomBlock(a1.workspace, a1.assembly, "motor_atom_bearing");
    expect(evaluateFromZeroMotorLabSteps(a2.workspace, a2.assembly)[0]!.done).toBe(true);

    const a3 = snapMotorAtomBlock(a2.workspace, a2.assembly, "motor_atom_windings");
    expect(evaluateFromZeroMotorLabSteps(a3.workspace, a3.assembly)[1]!.done).toBe(true);

    const a4 = snapMotorAtomBlock(a3.workspace, a3.assembly, "motor_atom_rotor_pm");
    const sAfterRotor = evaluateFromZeroMotorLabSteps(a4.workspace, a4.assembly);
    expect(sAfterRotor[2]!.done).toBe(true);
    expect(sAfterRotor[3]!.done).toBe(false);
    expect(sAfterRotor[3]!.suggestedBlockId).toBe("motor_atom_hall");

    const a5 = snapMotorAtomBlock(a4.workspace, a4.assembly, "motor_atom_hall");
    const sAfterHall = evaluateFromZeroMotorLabSteps(a5.workspace, a5.assembly);
    expect(sAfterHall[3]!.done).toBe(false);
    expect(sAfterHall[3]!.suggestedBlockId).toBe("motor_atom_esc");

    const a6 = snapMotorAtomBlock(a5.workspace, a5.assembly, "motor_atom_esc");
    const sReadyEncap = evaluateFromZeroMotorLabSteps(a6.workspace, a6.assembly);
    expect(sReadyEncap.slice(0, 4).every((s) => s.done)).toBe(true);
    expect(sReadyEncap[4]!.done).toBe(false);
    expect(sReadyEncap[4]!.action?.kind).toBe("encapsulate_engine");

    const encapsulated = encapsulateMotorAsDevicePackage(a6.workspace, a6.assembly);
    const sFinal = evaluateFromZeroMotorLabSteps(encapsulated.workspace, a6.assembly);
    expect(sFinal.every((s) => s.done)).toBe(true);
  });
});
