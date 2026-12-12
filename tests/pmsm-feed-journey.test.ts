import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { factoryMotorMount, resolveMotorAxis } from "../contracts/motor-assembly";
import { parseWorkspace } from "../contracts/twin-simulation";
import { buildFourWheelRoverTemplate } from "../contracts/universal-archetypes";
import cncFactoryProject from "../public/assemblies/cnc-factory/project.twin.json";
import {
  calculateScrewBacklash,
  comparePmsmRunsAtTime,
  DEFAULT_PMSM_SELECTION,
  installCustomMotorIntoCncWorkspace,
  motorAxisSamplesToCsv,
  NATIVE_DASSL_100MS_BY_TAG,
  pmsmRunSignature,
  resolvePmsmFeedAxis,
  roleForCutawayNode,
  togglePmsmPart,
  type PmsmPartSelection,
  type PmsmTrialSnapshot,
} from "../src/lib/pmsm-feed-journey";

const wasmBytes = readFileSync(new URL("../public/modelica/runtime/motor-axis.wasm", import.meta.url));

async function loadMotorRuntime() {
  vi.resetModules();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(wasmBytes))));
  return import("../src/lib/modelica-motor-runtime");
}

afterEach(() => vi.unstubAllGlobals());

describe("伺服与丝杠三段聚焦主线（微观部件 → 宏观进给阶跃）", () => {
  it("按几何轴向间隙与导程估算反向空程和电机空转角", () => {
    const std = calculateScrewBacklash(10, 5);
    expect(std).toMatchObject({
      deadbandUm: 10,
      halfBandUm: 5,
      caution: false,
      verdict: "常规预紧空程",
    });
    expect(std.lostMotionDeg).toBeCloseTo(0.72, 6);
    expect(std.umPerDeg).toBeCloseTo(13.888889, 5);

    const large = calculateScrewBacklash(20, 10);
    expect(large).toMatchObject({
      deadbandUm: 20,
      halfBandUm: 10,
      caution: true,
      verdict: "换向空程偏大",
    });
    expect(large.lostMotionDeg).toBeCloseTo(0.72, 6);

    expect(calculateScrewBacklash(0, 5)).toMatchObject({
      deadbandUm: 0,
      lostMotionDeg: 0,
      caution: false,
      verdict: "理想零间隙配合",
    });
  });

  it("全部 8 种定子、转子、轴承选件组合均可无冲突组装并推导折算惯量占比", () => {
    const stators: PmsmPartSelection["stator"][] = ["S40-STD", "S40-HL"];
    const rotors: PmsmPartSelection["rotor"][] = ["R40-STD", "R40-HI"];
    const bearings: PmsmPartSelection["bearing"][] = ["B08-STD", "B08-HI"];

    let sharedWs = undefined;
    const seenKeys = new Set<string>();
    for (const stator of stators) {
      for (const rotor of rotors) {
        for (const bearing of bearings) {
          const resolved = resolvePmsmFeedAxis({ stator, rotor, bearing }, 10, sharedWs);
          sharedWs = resolved.workspace;
          seenKeys.add(resolved.motorKey);
          expect(resolved.airgapMm).toBeCloseTo(0.5, 6);
          expect(resolved.fluxLinkageWb).toBeCloseTo(0.045, 6);
          expect(resolved.ktNmPerA).toBeCloseTo(0.135, 6);
          expect(resolved.peakTorqueNm).toBeCloseTo(0.54, 6);
        }
      }
    }
    expect(seenKeys.size).toBe(8);

    const std = resolvePmsmFeedAxis(DEFAULT_PMSM_SELECTION, 10);
    const heavyRotor = resolvePmsmFeedAxis(togglePmsmPart(DEFAULT_PMSM_SELECTION, "rotor"), 10);
    expect(std.tableReflectedInertiaKgM2).toBeCloseTo(3.166287e-6, 11);
    expect(std.rotorInertiaSharePct).toBeCloseTo(86.3324, 3);
    expect(heavyRotor.rotorInertiaSharePct).toBeCloseTo(94.9874, 3);

    expect(roleForCutawayNode("stator_coil_3")).toBe("stator");
    expect(roleForCutawayNode("magnet_n1")).toBe("rotor");
    expect(roleForCutawayNode("rear_bearing")).toBe("bearing");
    expect(roleForCutawayNode("worktable_carriage")).toBeNull();
  });

  it("真实 WASM 求解对齐原生 DASSL 100 ms 读数，且同一游标差值可由两次导出 CSV 精确复算", async () => {
    const { runStandaloneMotorAxis } = await loadMotorRuntime();

    async function runSnap(selection: PmsmPartSelection, targetMm: number): Promise<PmsmTrialSnapshot> {
      const { parameters } = resolvePmsmFeedAxis(selection, targetMm);
      const result = await runStandaloneMotorAxis(parameters);
      return {
        signature: pmsmRunSignature(selection, targetMm),
        selection,
        targetMm,
        parameters,
        result,
      };
    }

    const stdSnap = await runSnap(DEFAULT_PMSM_SELECTION, 10);
    const hlSnap = await runSnap({ ...DEFAULT_PMSM_SELECTION, stator: "S40-HL" }, 10);
    const hiRotorSnap = await runSnap({ ...DEFAULT_PMSM_SELECTION, rotor: "R40-HI" }, 10);
    const hiBearingSnap = await runSnap({ ...DEFAULT_PMSM_SELECTION, bearing: "B08-HI" }, 10);
    const zeroSnap = await runSnap(DEFAULT_PMSM_SELECTION, 0);

    for (const [tag, snap] of [
      ["STD-STD-STD", stdSnap],
      ["HL-STD-STD", hlSnap],
      ["STD-HI-STD", hiRotorSnap],
      ["STD-STD-HI", hiBearingSnap],
    ] as const) {
      const ref = NATIVE_DASSL_100MS_BY_TAG[tag]!;
      const s100 = snap.result.samples.find((s) => s.timeMs === 100)!;
      expect(s100.positionMm).toBeCloseTo(ref.positionMm, 5);
      expect(s100.velocityMmS).toBeCloseTo(ref.velocityMmS, 4);
      expect(s100.motorTorqueNm).toBeCloseTo(ref.motorTorqueNm, 5);
    }

    const cmp = comparePmsmRunsAtTime(stdSnap, hiRotorSnap, 100);
    expect(cmp.aligned).toBe(true);
    expect(cmp.timeMs).toBe(100);
    expect(cmp.changes).toEqual(["转子 R40-STD → R40-HI"]);
    expect(cmp.deltaPositionMm).toBeCloseTo(5.68741768 - 6.41533193, 6);

    // 验证《构元整体交互设计》第八节门槛：同一游标读数差值可直接从两次导出的 CSV 复算
    const parseCsvRowAt100 = (csv: string) => {
      const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
      const row = lines.slice(1).map((l) => l.split(",").map(Number)).find((cols) => cols[0] === 100);
      expect(row).toBeDefined();
      return { timeMs: row![0]!, targetMm: row![1]!, positionMm: row![2]! };
    };
    const baseCsv100 = parseCsvRowAt100(motorAxisSamplesToCsv(stdSnap.result.samples, stdSnap.targetMm));
    const curCsv100 = parseCsvRowAt100(motorAxisSamplesToCsv(hiRotorSnap.result.samples, hiRotorSnap.targetMm));
    expect(curCsv100.positionMm - baseCsv100.positionMm).toBeCloseTo(cmp.deltaPositionMm, 10);

    // 零指令在 50 ms 提前到位结束，与 100 ms 游标不强行相减
    const unaligned = comparePmsmRunsAtTime(zeroSnap, stdSnap, 100);
    expect(unaligned.aligned).toBe(false);
    expect(unaligned.baseSample.timeMs).toBe(50);
    expect(unaligned.currentSample.timeMs).toBe(100);
  });

  it("一键进入专业工作台时保留用户原有三维作品，并将自组电机准确装入 CNC-A 的 X 轴", () => {
    const rover = buildFourWheelRoverTemplate();
    const factoryTemplateWs = parseWorkspace(cncFactoryProject);
    const customSelection: PmsmPartSelection = {
      stator: "S40-STD",
      rotor: "R40-HI",
      bearing: "B08-STD",
    };

    const installed = installCustomMotorIntoCncWorkspace(rover.workspace, factoryTemplateWs, customSelection, -10);
    expect(installed.workspace.mechanisms?.map((m) => m.id)).toContain("archetype-four-wheel-rover");

    const mountA = factoryMotorMount(installed.workspace, installed.layout, "cnc-a", "x");
    expect(mountA.motorKey).toBe(installed.motorKey);

    const resolvedAxis = resolveMotorAxis(installed.workspace, installed.layout, "cnc-a", "x");
    const standalone = resolvePmsmFeedAxis(customSelection, -10);
    expect(resolvedAxis.parameters).toEqual(standalone.parameters);
  });
});
