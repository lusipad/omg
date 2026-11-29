import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  analyzeAssemblyEngineering,
  detectAssemblyInterferences,
  formatAssemblyKinematicsCppHeader,
  measureAssemblyCaliper,
} from "../contracts/assembly-analysis";
import { buildGantryMillTemplate } from "../contracts/machine-evolution";
import {
  convertSandboxToSystemTwin,
  createChallengeSolution,
  createZeroBlankSandbox,
  placeRootBlockInSandbox,
  snapBlockOntoAssembly,
  updateSandboxNode,
} from "../contracts/sandbox-challenges";
import { requireReadySystem } from "../contracts/system-twin";
import { integrateSystemTwin } from "../src/lib/system-twin-runtime";

const trackingWasmBytes = readFileSync(
  new URL("../public/modelica/runtime/feed-tracking-axis.wasm", import.meta.url),
);

describe("三维装配工程分析：随姿态转动惯量包络、OBB 空间干涉、三维卡尺与多轴闭环桥接", () => {
  it("准确提取三轴机床各直线轴的下级携载子树质量、垂直 Z 轴防坠抱闸需求，并一键转译为 3 轴 Modelica 闭环系统", () => {
    const mill = createChallengeSolution("level-3-cnc-mill");
    const analysis = analyzeAssemblyEngineering(mill.workspace, mill.assembly);
    const slides = analysis.joints.filter((j) => j.jointType === "slide");
    expect(slides.length).toBeGreaterThanOrEqual(3);

    const zSlide = slides.find((j) => Math.abs(j.worldAxis[2]) > 0.8);
    const xySlides = slides.filter((j) => Math.abs(j.worldAxis[2]) < 0.2);
    expect(zSlide).toBeDefined();
    expect(xySlides.length).toBeGreaterThanOrEqual(2);

    // 垂直 Z 轴承受轴向重力负载，必须提示配置断电保持抱闸；水平 X/Y 轴无轴向静态重力
    expect(zSlide!.maxGravityForceN).toBeGreaterThan(3);
    expect(zSlide!.requiresHoldingBrake).toBe(true);
    for (const xy of xySlides) {
      expect(xy.maxGravityForceN).toBeCloseTo(0, 3);
      expect(xy.requiresHoldingBrake).toBe(false);
    }

    // 转译为多轴 Modelica 闭环系统并在真实 WASM 内核中完成三轴同步闭环求解
    const { workspace: sysWs, system } = convertSandboxToSystemTwin(mill.workspace, mill.assembly);
    expect(system.axes.length).toBe(slides.length);
    for (let i = 0; i < slides.length; i++) {
      expect(system.axes[i]!.overrideTableMassKg).toBeCloseTo(slides[i]!.carriedMassKg, 2);
    }

    const trackMod = new WebAssembly.Module(Uint8Array.from(trackingWasmBytes));
    const trace = integrateSystemTwin(requireReadySystem(sysWs, system), trackMod);
    expect(trace.axisSummaries.length).toBe(slides.length);
    expect(trace.axisSummaries.every((s) => s.finalPositionMm > 10)).toBe(true);

    // 龙门双立柱铣床同样可导出完整 C++20 机构运动学与轴荷包络头文件
    const gantry = buildGantryMillTemplate();
    const gantryAnalysis = analyzeAssemblyEngineering(gantry.workspace, gantry.assembly);
    const cpp = formatAssemblyKinematicsCppHeader(gantry.assembly, gantryAnalysis);
    expect(cpp).toContain("struct JointEnvelopeSpec");
    expect(cpp).toContain(".requires_holding_brake = true");
  });

  it("多连杆机械臂按平行轴定理扫描姿态空间，准确捕捉伸展与折叠姿态下的 [J_min, J_max] 惯量变化与重力偏置力矩", () => {
    const arm = createChallengeSolution("level-4-robot-arm");
    const analysis = analyzeAssemblyEngineering(arm.workspace, arm.assembly);
    expect(analysis.joints.length).toBeGreaterThanOrEqual(3);

    // 底座回转关节 (绕 Z 轴)：当大臂/小臂俯仰伸展时，回转半径增大，J_max 显著大于折叠时的 J_min
    const baseYaw = analysis.joints.find(
      (j) => j.jointType === "hinge" && Math.abs(j.worldAxis[2]) > 0.9,
    );
    expect(baseYaw).toBeDefined();
    expect(baseYaw!.maxReflectedInertiaKgM2).toBeGreaterThan(baseYaw!.minReflectedInertiaKgM2 * 1.15);

    // 俯仰肩/肘关节 (绕水平轴)：承受悬臂重力矩，必须标记需要抱闸
    const pitchJoint = analysis.joints.find(
      (j) => j.jointType === "hinge" && Math.abs(j.worldAxis[2]) < 0.2,
    );
    expect(pitchJoint).toBeDefined();
    expect(pitchJoint!.maxGravityTorqueNm).toBeGreaterThan(0.1);
    expect(pitchJoint!.requiresHoldingBrake).toBe(true);
  });

  it("三维两点工程卡尺随关节位移实时更新中心距与法向夹角，且 15 轴 OBB 干涉检测能准确识别非相邻零件穿模", () => {
    const blank = createZeroBlankSandbox();
    const root = placeRootBlockInSandbox(blank.workspace, blank.assembly, "beam_2080");
    const slide = snapBlockOntoAssembly(root.workspace, root.assembly, "slide_x", root.addedNodeId, "top");
    const plate = snapBlockOntoAssembly(slide.workspace, slide.assembly, "table_plate", slide.addedNodeId, "carriage_top");

    // 正常吸附拼装零干涉误报
    expect(detectAssemblyInterferences(plate.workspace, plate.assembly)).toEqual([]);

    // 卡尺测量底座与滑台工作台板距离：当滑台沿 +X 移动 60 mm 时，ΔX 精确增加 60 mm
    const cal0 = measureAssemblyCaliper(plate.workspace, plate.assembly, root.addedNodeId, plate.addedNodeId);
    const calMoved = measureAssemblyCaliper(plate.workspace, plate.assembly, root.addedNodeId, plate.addedNodeId, {
      commands: { [slide.addedNodeId]: 60 },
    });
    expect(cal0).not.toBeNull();
    expect(calMoved).not.toBeNull();
    expect(calMoved!.deltaMm[0] - cal0!.deltaMm[0]).toBeCloseTo(60, 2);
    expect(cal0!.normalAngleDeg).toBeCloseTo(0, 1);

    // 将工作台板绕 X 旋转 90° 后，局部 Z 法向夹角变为 90°
    const rotated = updateSandboxNode(plate.workspace, plate.assembly, plate.addedNodeId, { rotateAxis90: "x" });
    const calRot = measureAssemblyCaliper(rotated.workspace, rotated.assembly, root.addedNodeId, plate.addedNodeId);
    expect(calRot!.normalAngleDeg).toBeCloseTo(90, 1);

    // 在底座顶面再同位塞入一块大立柱（与滑台下级工作台板在空间上互相穿模），OBB SAT 准确检出干涉深度
    const obstacle = snapBlockOntoAssembly(plate.workspace, plate.assembly, "column_4080", root.addedNodeId, "pos_y");
    const shifted = updateSandboxNode(obstacle.workspace, obstacle.assembly, obstacle.addedNodeId, {
      nudgeMm: [0, -55, 20],
    });
    const collisions = detectAssemblyInterferences(shifted.workspace, shifted.assembly);
    expect(collisions.length).toBeGreaterThanOrEqual(1);
    expect(collisions[0]!.penetrationMm).toBeGreaterThan(5);
  });
});
