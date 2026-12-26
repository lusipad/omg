import { readFile } from "node:fs/promises";
import loadMujoco from "@mujoco/mujoco";
import { Matrix4, Quaternion } from "three";
import { describe, expect, it } from "vitest";
import { analyzeAssemblyEngineering } from "../contracts/assembly-analysis";
import { machinedInertia } from "../contracts/machined-inertia";
import { mountMachinedPart } from "../contracts/machined-mount";
import { createMachinedPart } from "../contracts/machined-part";
import { configureMachining } from "../contracts/machining";
import { DEFAULT_CUT, STOCK_BLANKS, type MachinedRecord } from "../contracts/machining-spec";
import { compileAssemblyToMujoco } from "../contracts/mujoco-compiler";
import { deriveAssemblyPhysicsModel } from "../contracts/physics-explainer";
import { attachCustomPackageToSandbox, convertSandboxToSystemTwin, createZeroBlankSandbox } from "../contracts/sandbox-challenges";
import { requireReadySystem } from "../contracts/system-twin";
import { buildPrimitivePartPackage } from "../contracts/twin-device";
import { parseWorkspace } from "../contracts/twin-simulation";
import { buildFourWheelRoverTemplate } from "../contracts/universal-archetypes";
import { createImportedPhysics } from "../src/lib/imported-physics-core";
import { compileImportedModel } from "../src/lib/imported-physics-model";
import { integrateSystemTwin } from "../src/lib/system-twin-runtime";
import { cuttingMachine } from "./cnc-cut-fixture";

const cnc = cuttingMachine();
const job = configureMachining(cnc.workspace, cnc.layout, "cnc", DEFAULT_CUT);
const source = { machineKey: cnc.cncKey, layoutId: job.layout.id, resourceId: "cnc" };

// 75 × 60 × 10 铝板，切去中心在 (20, ±14, 3) mm 的 30 × 20 × 4 长方体。
function plate(side: number) {
  const record: MachinedRecord = {
    ...DEFAULT_CUT, ...source, program: "G1 Z-4 F120",
    heightsMm: Array.from({ length: 150 * 120 }, (_, i) => {
      const x = i % 150 * 0.5 + 0.25 - 37.5, y = Math.floor(i / 150) * 0.5 + 0.25 - 30;
      return Math.abs(x - 20) < 15 && Math.abs(y - side * 14) < 10 ? -4 : 0;
    }),
  };
  const { workspace, partKey } = createMachinedPart(job.workspace, "偏心座板", record);
  return { workspace: parseWorkspace(JSON.parse(JSON.stringify(workspace))), partKey, record };
}

describe("下游机器使用实际加工面的质量分布", () => {
  it("网格柱积分等于整板减去偏心矩形槽的解析惯量，包含非对角项", () => {
    const cut = machinedInertia(plate(1).record);
    const blank = 75 * 60 * 10 * 2.7e-6, removed = 30 * 20 * 4 * 2.7e-6;
    const reduced = blank * removed / (blank - removed);
    expect(cut.massKg).toBeCloseTo(blank - removed, 12);
    [20, 14, 3].forEach((r, i) => expect(cut.centerMm[i]).toBeCloseTo(-r * removed / (blank - removed), 10));
    const moment = (a: number, b: number, r: number) => (blank * a ** 2 - removed * b ** 2) / 12 - reduced * r ** 2;
    const x = moment(75, 30, 20), y = moment(60, 20, 14), z = moment(10, 4, 3);
    [y + z, x + z, x + y, reduced * 20 * 14, reduced * 20 * 3, reduced * 14 * 3].forEach((v, i) =>
      expect(cut.inertiaKgM2[i]).toBeCloseTo(v * 1e-6, 14));
  });

  it("均匀面铣的薄板不被估算下限改重，单件基准装配使用实际底面和净重", () => {
    const stock = STOCK_BLANKS.find(s => s.thicknessMm === 6 && s.material.name === "聚甲醛")!;
    const settings = { ...DEFAULT_CUT, stockKey: stock.key };
    const { workspace } = configureMachining(cnc.workspace, cnc.layout, "cnc", settings);
    const cut = { ...source, ...settings, program: "G1 Z-5.875 F120", heightsMm: Array<number>(150 * 120).fill(-5.875) };
    const { massKg, centerMm, inertiaKgM2 } = machinedInertia(cut);
    expect(massKg).toBeCloseTo(75 * 60 * 0.125 * 1.41e-6, 12);
    expect(centerMm).toEqual([0, 0, -5.875 / 2]);
    expect(inertiaKgM2[0]).toBeCloseTo(massKg * (60 ** 2 + 0.125 ** 2) / 12e6, 15);
    const part = createMachinedPart(workspace, "薄板", cut);
    const mounted = mountMachinedPart(part.workspace, part.partKey, createZeroBlankSandbox());
    const report = analyzeAssemblyEngineering(mounted.workspace, mounted.assembly);
    const physics = deriveAssemblyPhysicsModel(mounted.workspace, mounted.assembly, mounted.addedNodeId);
    expect(report.totalMassKg).toBe(massKg);
    expect(physics.selectedNodeMath?.massKg).toBe(massKg);
    expect(report.comMm[2]).toBeCloseTo(0.125 / 2, 12);
    expect(physics.comMm).toEqual(report.comMm);
    expect(convertSandboxToSystemTwin(mounted.workspace, mounted.assembly).system.axes[0].overrideTableMassKg).toBe(massKg);
  });

  it("斜轴的载荷估算随质心、姿态和转动惯量变化", () => {
    const blank = createZeroBlankSandbox();
    const pivot = attachCustomPackageToSandbox(blank.workspace, blank.assembly, buildPrimitivePartPackage({
      model: "斜轴安装台", primitive: { shape: "box", widthMm: 20, depthMm: 20, heightMm: 10 },
      joint: { type: "hinge", unit: "deg", axis: [1, 1, 0], range: [-5, 5] },
    }));
    const baseJ = analyzeAssemblyEngineering(pivot.workspace, pivot.assembly).joints[0].maxReflectedInertiaKgM2;
    for (const side of [-1, 1]) {
      const part = plate(side);
      const mounted = mountMachinedPart(part.workspace, part.partKey, pivot, pivot.addedNodeId);
      const report = analyzeAssemblyEngineering(mounted.workspace, mounted.assembly);
      const physics = deriveAssemblyPhysicsModel(mounted.workspace, mounted.assembly);
      expect(physics.comMm).toEqual(report.comMm);
      const { massKg, centerMm: [x, y, z], inertiaKgM2: [ix, iy, , ixy] } = machinedInertia(part.record);
      const arm = Math.abs(x - y) / Math.SQRT2, height = z + 10;
      const projected = (ix + iy) / 2 + ixy;
      const expectedJ = baseJ + projected + massKg * (arm ** 2 + height ** 2) * 1e-6;
      expect(report.joints[0].maxReflectedInertiaKgM2).toBeCloseTo(expectedJ, 12);
      const angle = 5 * Math.PI / 180;
      const gTorque = massKg * 9.81 * (arm * Math.cos(angle) + height * Math.sin(angle)) * 0.001;
      expect(report.joints[0].maxGravityTorqueNm).toBeCloseTo(gTorque, 4);
    }
  });

  it("仅携带加工件的直线轴按整条移动子树的净重转入系统仿真", async () => {
    const blank = createZeroBlankSandbox();
    const primitive = { shape: "box", widthMm: 20, depthMm: 20, heightMm: 10 } as const;
    const base = attachCustomPackageToSandbox(blank.workspace, blank.assembly, buildPrimitivePartPackage({ model: "底座", primitive }));
    const slide = buildPrimitivePartPackage({ model: "轻滑台", primitive, joint: { type: "slide", unit: "mm", axis: [1, 0, 0], range: [0, 70] } });
    const first = attachCustomPackageToSandbox(base.workspace, base.assembly, slide, base.addedNodeId, "top");
    const second = attachCustomPackageToSandbox(first.workspace, first.assembly, slide, base.addedNodeId, "bottom");
    const part = plate(1);
    const mounted = mountMachinedPart(part.workspace, part.partKey, second, first.addedNodeId);
    const report = analyzeAssemblyEngineering(mounted.workspace, mounted.assembly);
    const net = machinedInertia(part.record).massKg;
    expect(report.totalMassKg).toBeCloseTo(0.075 + net, 12);
    expect(report.joints[0].carriedMassKg).toBeCloseTo(0.025 + net, 12);
    const { system, workspace } = convertSandboxToSystemTwin(mounted.workspace, mounted.assembly);
    expect(system.axes[0].overrideTableMassKg).toBeCloseTo(0.025 + net, 12);
    expect(system.axes[1].overrideTableMassKg).toBe(0.2);
    const wasm = await readFile(new URL("../public/modelica/runtime/feed-tracking-axis.wasm", import.meta.url));
    const result = integrateSystemTwin(requireReadySystem(workspace, system), new WebAssembly.Module(Uint8Array.from(wasm)));
    expect(result.axisSummaries).toHaveLength(2);
    expect(result.axisSummaries[0].finalPositionMm).not.toBeCloseTo(result.axisSummaries[1].finalPositionMm, 9);
  });

  it("左右镜像成品保持同质量，MuJoCo 编译后可重建惯量张量且仿真行驶轨迹不同", async () => {
    const mj = await loadMujoco({ wasmBinary: await readFile(new URL(import.meta.resolve("@mujoco/mujoco/mujoco.wasm"))) });
    const rover = buildFourWheelRoverTemplate();
    async function run(side: number) {
      const part = plate(side);
      const mounted = mountMachinedPart(part.workspace, part.partKey, rover, "top_deck");
      const analysis = analyzeAssemblyEngineering(mounted.workspace, mounted.assembly);
      const compiled = compileAssemblyToMujoco(mounted.workspace, mounted.assembly, { arena: "flat_ramp" });
      const model = await compileImportedModel(mj, compiled.bundle);
      try {
        const id = mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, "body_" + mounted.addedNodeId);
        expect(id).toBeGreaterThan(0);
        const expected = machinedInertia(part.record);
        expect(compiled.stats.machinedMassKg).toBeCloseTo(expected.massKg, 12);
        expect(model.body_mass[id]).toBeCloseTo(expected.massKg, 12);
        expect(compiled.stats.totalMassKg).toBeCloseTo(mj.mj_getTotalmass(model), 9);
        expected.centerMm.forEach((v, i) => expect(model.body_ipos[id * 3 + i]).toBeCloseTo(v * 0.001, 12));
        // MuJoCo 保存主惯量和主轴旋转，回到局部板坐标逐项核对。
        const q = model.body_iquat, j = model.body_inertia, k = id * 4, n = id * 3;
        const rotation = new Matrix4().makeRotationFromQuaternion(new Quaternion(q[k + 1], q[k + 2], q[k + 3], q[k]));
        const tensor = rotation.clone().multiply(new Matrix4().makeScale(j[n], j[n + 1], j[n + 2])).multiply(rotation.transpose());
        [0, 5, 10, 4, 8, 9].forEach((idx, i) => expect(tensor.elements[idx]).toBeCloseTo(expected.inertiaKgM2[i], 10));
        const engine = createImportedPhysics(mj, model);
        expect(engine.info.warnings).toEqual([]);
        const frames = engine.run(compiled.recommendedRun);
        return { mass: mj.mj_getTotalmass(model), com: analysis.comMm, y: frames.at(-1)!.pointM[1] };
      } finally { model.delete(); }
    }
    const a = await run(-1), b = await run(1);
    expect(a.mass).toBeCloseTo(b.mass, 12);
    expect(a.com[1]).toBeGreaterThan(b.com[1]);
    expect(Math.abs(a.y - b.y)).toBeGreaterThan(1e-7);
  }, 20_000);
});
