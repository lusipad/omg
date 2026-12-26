import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getDeviceParts, rollupDeviceParts } from "../contracts/device-composition";
import { buildDriveMotor, DQ_SCALE, DRIVE_MOTOR_FIT } from "../contracts/drive-motor";
import { inspectMechanicalAssembly } from "../contracts/mechanical-assembly";
import { resolveServoMotor } from "../contracts/motor-assembly";
import { buildCompleteFromZeroMotorAssembly, deriveEmergentMotorPhysics, MOTOR_ATOM_BLOCK_IDS } from "../contracts/motor-from-zero";
import {
  createZeroBlankSandbox, findBestSnapTarget, placeRootBlockInSandbox, snapBlockOntoAssembly, updateSandboxNode,
} from "../contracts/sandbox-challenges";
import { packageKey } from "../contracts/twin-device";
import { emptyWorkspace, parseWorkspace } from "../contracts/twin-simulation";
import { runMotorSamples } from "../src/lib/modelica-motor-runtime";

const input = { model: "工坊电机", qInductanceH: 0.001 };

describe("六件装配 → 可驱动丝杠轴的电机修订", () => {
  it("按实际画布顺序安装，保留六件、唯一轴承、修订来源和转子输出", () => {
    let { workspace, assembly } = createZeroBlankSandbox();
    for (const block of MOTOR_ATOM_BLOCK_IDS) {
      const slot = findBestSnapTarget(workspace, assembly, block);
      ({ workspace, assembly } = assembly.nodes.length
        ? snapBlockOntoAssembly(workspace, assembly, block, slot!.parentNodeId, slot!.parentMountId)
        : placeRootBlockInSandbox(workspace, assembly, block));
    }
    const before = JSON.stringify(workspace);
    const saved = buildDriveMotor(emptyWorkspace(), workspace, assembly, input);
    const restored = parseWorkspace(JSON.parse(JSON.stringify(saved.workspace)));
    expect(restored.packages).toHaveLength(7);
    expect(JSON.stringify(workspace)).toBe(before);
    const { motor, parameters } = resolveServoMotor(restored, saved.motorKey);
    expect(motor.motorPhysics?.fit).toBe(DRIVE_MOTOR_FIT);
    expect(parameters.bearingCount).toBe(1);
    expect(getDeviceParts(motor)).toHaveLength(6);
    expect(rollupDeviceParts(restored.packages, [{ packageKey: saved.motorKey, quantity: 3 }]))
      .toMatchObject({ complete: true, leafQuantity: "18" });
    if (motor.mechanics?.kind !== "assembly") throw new Error("电机应保留可拆结构");
    const inner = motor.mechanics.assembly;
    expect(inspectMechanicalAssembly(restored, inner)).toEqual([]);
    expect(inner.output).toEqual({ node: "motor_atom_rotor_pm_1", mount: "shaft_tip" });
    for (const node of inner.nodes) {
      const part = restored.packages.find(p => packageKey(p) === node.packageKey)!;
      expect(part.composition?.note).toContain(assembly.nodes.find(n => n.id === node.id)!.packageKey);
    }
    expect(deriveEmergentMotorPhysics(restored, inner)).toEqual(deriveEmergentMotorPhysics(workspace, assembly));
  });

  it("按电磁额定点等效 q 轴，改转子质量后实际求解响应改变且旧修订可重算", async () => {
    const { workspace, assembly } = buildCompleteFromZeroMotorAssembly();
    const analysis = deriveEmergentMotorPhysics(workspace, assembly);
    const saved = buildDriveMotor(emptyWorkspace(), workspace, assembly, input);
    const repeated = buildDriveMotor(saved.workspace, workspace, assembly, input);
    expect(repeated.motorKey).toBe(saved.motorKey);
    expect(repeated.workspace.packages).toEqual(saved.workspace.packages);
    const heavier = updateSandboxNode(workspace, assembly, analysis.rotorNodePath!, { massKg: 0.07 });
    const next = buildDriveMotor(saved.workspace, heavier.workspace, heavier.assembly, input);
    expect(next.motorKey).not.toBe(saved.motorKey);
    const p = resolveServoMotor(next.workspace, saved.motorKey).parameters;
    const h = resolveServoMotor(next.workspace, next.motorKey).parameters;
    expect(p.rotorInertiaKgM2).toBeCloseTo(0.035 * 0.0095 ** 2 / 2, 12);
    expect(h.rotorInertiaKgM2).toBeCloseTo(2 * p.rotorInertiaKgM2, 12);
    const ke = p.polePairs * p.windingTurns * p.windingFactor * p.rotorFluxWb;
    expect(ke).toBeCloseTo(analysis.keVsPerRad * DQ_SCALE, 10);
    const loss = p.bearingViscousNmS * analysis.electricalRatedRpm * Math.PI / 30;
    expect(1.5 * ke * analysis.ratedCurrentA * DQ_SCALE - loss).toBeCloseTo(analysis.ratedTorqueNm, 4);
    const wasm = new WebAssembly.Module(readFileSync(new URL("../public/modelica/runtime/motor-axis.wasm", import.meta.url)));
    const run = (motor: typeof p) => runMotorSamples({
      ...motor, targetMm: 10, leadMmPerRev: 5, tableMassKg: 5, driveReferenceInertiaKgM2: 5e-6,
      currentGainOhm: 8, driveVoltageLimitV: analysis.busVoltageV * DQ_SCALE,
      driveCurrentLimitA: analysis.ratedCurrentA * DQ_SCALE, driveSpeedLimitRpm: analysis.electricalRatedRpm,
    }, wasm);
    const [a, b] = await Promise.all([run(p), run(h)]);
    expect(a.settled && b.settled).toBe(true);
    expect(a.samples.find(s => s.timeMs === 100)!.positionMm).not.toBeCloseTo(b.samples.find(s => s.timeMs === 100)!.positionMm, 4);
  });

  it.each(["includeBearing", "includeWindings", "includePmRotor", "includeHall", "includeEsc"])("缺件时拒绝试算 %s", flag => {
    const { workspace, assembly } = buildCompleteFromZeroMotorAssembly({ [flag]: false });
    expect(() => buildDriveMotor(emptyWorkspace(), workspace, assembly, input)).toThrow(/需要|缺少/);
  });

  it("阻止重复角色、错误安装面和无效电感", () => {
    const { workspace, assembly } = buildCompleteFromZeroMotorAssembly();
    const misplaced = { ...assembly, nodes: assembly.nodes.map(node => node.parent?.mount === "rotor_bore"
      ? { ...node, parent: { ...node.parent, mount: "top" } } : node) };
    expect(() => buildDriveMotor(emptyWorkspace(), workspace, misplaced, input)).toThrow(/转子|安装/);
    const duplicate = snapBlockOntoAssembly(workspace, assembly, "motor_atom_hall", assembly.nodes[0].id, "top");
    expect(() => buildDriveMotor(emptyWorkspace(), duplicate.workspace, duplicate.assembly, input)).toThrow(/霍尔|唯一|一个/);
    expect(() => buildDriveMotor(emptyWorkspace(), workspace, assembly, { ...input, qInductanceH: 0 })).toThrow(/电感/);
  });

  it("绕组必须固定，转子偏心或转轴倾斜时不套用同轴模型", () => {
    const { workspace, assembly } = buildCompleteFromZeroMotorAssembly();
    const moving = updateSandboxNode(workspace, assembly, "motor_atom_windings_1", { jointType: "hinge" });
    expect(() => buildDriveMotor(emptyWorkspace(), moving.workspace, moving.assembly, input)).toThrow(/固定/);
    for (const patch of [{ inputOffsetDeltaMm: [2, 0, 0] as [number, number, number] }, { rotateAxis90: "x" as const }]) {
      const changed = updateSandboxNode(workspace, assembly, "motor_atom_rotor_pm_1", patch);
      expect(() => buildDriveMotor(emptyWorkspace(), changed.workspace, changed.assembly, input)).toThrow(/同轴/);
    }
  });

  it("转子完全移出或三件的轴向重叠不足时要求复位，允许刚好满足额定磁长", () => {
    const { workspace, assembly } = buildCompleteFromZeroMotorAssembly();
    function shifted(id: string, deltaMm: number) {
      const moved = updateSandboxNode(workspace, assembly, id, { inputOffsetDeltaMm: [0, 0, deltaMm] });
      return buildDriveMotor(emptyWorkspace(), moved.workspace, moved.assembly, input);
    }
    expect(() => shifted("motor_atom_rotor_pm_1", 100)).toThrow(/轴向重叠.*复位/);
    expect(() => shifted("motor_atom_rotor_pm_1", -1.2)).toThrow(/轴向重叠.*复位/);
    expect(() => shifted("motor_atom_windings_1", 3)).toThrow(/轴向重叠.*复位/);
    expect(() => shifted("motor_atom_rotor_pm_1", -1.1)).not.toThrow();
  });

  it.each([10, 20])("同轴调整绕组长度为 %i mm 保留可求解的电机", length => {
    const { workspace, assembly } = buildCompleteFromZeroMotorAssembly();
    const changed = updateSandboxNode(workspace, assembly, "motor_atom_windings_1", { primaryLengthMm: length });
    const saved = buildDriveMotor(emptyWorkspace(), changed.workspace, changed.assembly, input);
    const { parameters } = resolveServoMotor(saved.workspace, saved.motorKey);
    expect(parameters.phaseResistanceOhm).toBe(deriveEmergentMotorPhysics(changed.workspace, changed.assembly).phaseResistanceOhm);
  });
});
