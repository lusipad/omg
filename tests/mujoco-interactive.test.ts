import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import loadMujoco, { type MainModule, type MjModel } from "@mujoco/mujoco";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { compileAssemblyToMujoco } from "../contracts/mujoco-compiler";
import {
  buildFourWheelRoverTemplate,
  buildReusableRocketTemplate,
} from "../contracts/universal-archetypes";
import { createImportedPhysics } from "../src/lib/imported-physics-core";
import { compileImportedModel } from "../src/lib/imported-physics-model";

const activeEngines: Array<{ dispose(): void }> = [];
const models: MjModel[] = [];
let mj: MainModule;

beforeAll(async () => {
  const wasm = await readFile(fileURLToPath(import.meta.resolve("@mujoco/mujoco/mujoco.wasm")));
  mj = await loadMujoco({ wasmBinary: wasm });
}, 20_000);

afterEach(() => {
  for (const eng of activeEngines.splice(0)) eng.dispose();
  for (const model of models.splice(0)) model.delete();
});

async function openCompiled(compiled: ReturnType<typeof compileAssemblyToMujoco>) {
  const model = await compileImportedModel(mj, compiled.bundle);
  models.push(model);
  const engine = createImportedPhysics(mj, model);
  activeEngines.push(engine);
  return { model, engine };
}

describe("MuJoCo 实时在环操控、三维接触力摩擦锥与 IMU 闭环自稳验证", () => {
  it("实时提取轮胎—地面三维接触法向力、切向牵引力与摩擦锥滑移率，并支持定速巡航 PID 爬坡", async () => {
    const { workspace, assembly } = buildFourWheelRoverTemplate();
    const compiled = compileAssemblyToMujoco(workspace, assembly, { arena: "flat_ramp" });
    const { engine } = await openCompiled(compiled);

    const pointId = compiled.recommendedRun.pointId;
    const s0 = engine.liveReset({ pointId });
    expect(s0.timeS).toBe(0);

    let peakContacts = 0;
    let peakNormalSumN = 0;
    let peakTangentN = 0;
    let latest = s0;

    // 模拟 60 Hz 浏览器帧步进 (每帧 8 个 2ms 物理步 = 16ms)，共 160 帧 (2.56 s)
    const zeroControls = new Array<number>(compiled.actuatorMeta.length).fill(0);
    for (let frame = 0; frame < 160; frame++) {
      latest = engine.liveStep({
        steps: 8,
        controls: zeroControls,
        pointId,
        stabilizer: { mode: "cruise_speed", targetSpeedMS: 0.36 },
      });
      const contacts = latest.contacts ?? [];
      peakContacts = Math.max(peakContacts, contacts.length);
      const normalSum = contacts.reduce((acc, c) => acc + c.normalForceN, 0);
      peakNormalSumN = Math.max(peakNormalSumN, normalSum);
      for (const c of contacts) {
        peakTangentN = Math.max(peakTangentN, c.tangentForceN);
        expect(c.frictionRatio).toBeGreaterThanOrEqual(0);
      }
    }

    expect(peakContacts).toBeGreaterThanOrEqual(4);
    expect(peakNormalSumN).toBeGreaterThan(compiled.stats.totalMassKg * 6.5);
    expect(peakTangentN).toBeGreaterThan(0.5);
    // 定速巡航 PID 驱动探索车跨过坡脚稳步爬升
    expect(latest.pointM[0] - s0.pointM[0]).toBeGreaterThan(0.4);
    expect(latest.pointM[2] - s0.pointM[2]).toBeGreaterThan(0.03);
  });

  it("两级可回收矢量火箭：开启 IMU 姿态+定高闭环后可在侧向冲击扰动下自动摆动 TVC 喷管恢复直立悬停", async () => {
    const { workspace, assembly } = buildReusableRocketTemplate();
    const compiled = compileAssemblyToMujoco(workspace, assembly, { arena: "launch_complex" });
    const { engine } = await openCompiled(compiled);
    const pointId = compiled.recommendedRun.pointId;
    const neutralCtrls = new Array<number>(compiled.actuatorMeta.length).fill(0);

    // 1. 闭环 IMU 自稳悬停至 1.0 m，并在第 45..60 帧注入横向阵风冲击力 (沿 TVC 俯仰控制平面 +X)
    const startClosed = engine.liveReset({ pointId });
    let closedSample = startClosed;
    for (let f = 0; f < 180; f++) {
      const gust: [number, number, number] | undefined =
        f >= 45 && f < 60 ? [7.5, 0, 0] : undefined;
      closedSample = engine.liveStep({
        steps: 8,
        controls: neutralCtrls,
        pointId,
        perturbForceWorldN: gust,
        stabilizer: { mode: "attitude_hover", targetAltitudeM: 1.0 },
      });
    }

    // 读取自由基座四元数 (qw, qx, qy, qz) 计算箭体 +Z 轴在世界系竖直分量 u_z = 1 - 2*(qx^2 + qy^2)
    const [qw, qx, qy] = [closedSample.qpos[3]!, closedSample.qpos[4]!, closedSample.qpos[5]!];
    expect(qw).toBeDefined();
    const closedUz = 1 - 2 * (qx * qx + qy * qy);

    // 箭体成功抵御侧风冲击保持近乎垂直直立 (倾角 < 18°, u_z > 0.95)，箭体芯级质心悬停在目标 1.0 m 附近 (整流罩鼻锥顶点高于质心 ~0.36 m)
    expect(closedUz).toBeGreaterThan(0.95);
    expect(closedSample.qpos[2]).toBeGreaterThan(0.75);
    expect(closedSample.qpos[2]).toBeLessThan(1.18);
    expect(closedSample.pointM[2] - startClosed.pointM[2]).toBeGreaterThan(0.65);

    // 2. 对照组：关闭闭环 (仅给恒定垂直开环推力，TVC 摆角固定 0°)，遭遇相同高空侧风气动倾覆力矩后失稳翻滚
    engine.liveReset({ pointId });
    const openHoverCtrls = compiled.actuatorMeta.map((a) =>
      a.mode === "thrust" ? compiled.stats.totalMassKg * 11.5 : 0,
    );
    let openSample = startClosed;
    for (let f = 0; f < 180; f++) {
      const gust: [number, number, number] | undefined =
        f >= 45 && f < 60 ? [7.5, 0, 0] : undefined;
      openSample = engine.liveStep({
        steps: 8,
        controls: openHoverCtrls,
        pointId,
        perturbForceWorldN: gust,
        stabilizer: { mode: "off" },
      });
    }
    const [oqx, oqy] = [openSample.qpos[4]!, openSample.qpos[5]!];
    const openUz = 1 - 2 * (oqx * oqx + oqy * oqy);
    // 开环火箭在侧风气动力矩下大幅倾覆失稳，而 IMU 闭环 TVC 火箭始终保持直立稳定
    expect(closedUz).toBeGreaterThan(openUz + 0.35);
  });
});
