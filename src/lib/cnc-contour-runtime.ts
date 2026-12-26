import { resolveIndependentContourAxes } from "@contracts/cnc-contour";
import type { CncHardware } from "@contracts/cnc-hardware";
import type { CouplingMode, CuttingInput } from "@contracts/cutting-process";
import { cuttingSpindleParameters } from "@contracts/cutting-spindle";
import { planContourProgram, type ContourPlan } from "@contracts/contour-plan";
import { getDeviceParts } from "@contracts/device-composition";
import type { FactoryLayout } from "@contracts/factory";
import { workshopKind } from "@contracts/machine-parts";
import type { MotorAxisParameters } from "@contracts/motor-assembly";
import { runSpindle } from "@contracts/spindle-run";
import { packageKey, type ContourProfile, type DevicePackage } from "@contracts/twin-device";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import registry from "../../public/modelica/contour-library.json";
import manifest from "../../public/modelica/runtime/contour-axis.json";
import cutManifest from "../../public/modelica/runtime/cut-feed-axis.json";
import cutRegistry from "../../public/modelica/cut-feed-library.json";
import { integrateContour, type ContourNumerics } from "./cnc-contour-kernel";
import { loadModelicaModule } from "./modelica-runtime";

export type { CncContourSample } from "./cnc-contour-kernel";
type DeviceIdentity = Pick<DevicePackage, "manufacturer" | "model" | "revision">;
export interface CncContourResult extends ContourNumerics {
  program: string; plan: ContourPlan; machineName: string; machineRevision: string;
  motors: DeviceIdentity[]; motor?: DeviceIdentity;
  spindle?: DeviceIdentity & ReturnType<typeof runSpindle> & { zMovingMassKg: number };
  setup?: { hardware: CncHardware; profile: ContourProfile; movingMassKg: number[] };
  feedParameters?: MotorAxisParameters[];
}
function runAxes(parameters: MotorAxisParameters[], plan: ContourPlan, module: WebAssembly.Module, signal?: AbortSignal,
  input?: CuttingInput, mode: CouplingMode = "coupled") {
  signal?.throwIfAborted();
  if (typeof Worker === "undefined") return Promise.resolve(integrateContour(parameters, plan, module, signal, input, mode));
  return new Promise<ContourNumerics>((resolve, reject) => {
    const worker = new Worker(new URL("./contour.worker.ts", import.meta.url), { type: "module" });
    function close() { worker.terminate(); signal?.removeEventListener("abort", abort); }
    function abort() { close(); reject(signal?.reason ?? new DOMException("仿真已取消", "AbortError")); }
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ result: ContourNumerics } | { error: string }>) => {
      close();
      if ("result" in event.data) resolve(event.data.result);
      else reject(new Error(event.data.error));
    };
    worker.onerror = e => { close(); reject(new Error(e.message || "三轴仿真线程无法启动。")); };
    try { worker.postMessage({ parameters, plan, module, input, mode }); }
    catch (cause) { close(); reject(cause); }
  });
}

function loadCutFeed(signal?: AbortSignal) {
  return loadModelicaModule("cut-feed-axis.wasm", cutManifest, { id: cutRegistry.assembly.id, version: cutRegistry.version }, signal);
}

export async function runCncContour(workspace: TwinWorkspace, layout: FactoryLayout, resourceId: string, program: string, signal?: AbortSignal): Promise<CncContourResult> {
  signal?.throwIfAborted();
  const bound = resolveIndependentContourAxes(workspace, layout, resourceId);
  const plan = planContourProgram(program, bound.contour);
  const spindleKey = getDeviceParts(bound.root).find(part => part.id === "spindle")?.packageKey;
  const head = spindleKey && workspace.packages.find(pkg => packageKey(pkg) === spindleKey);
  const spindle = !bound.machining && head && workshopKind(head) === "spindle" ? {
    manufacturer: head.manufacturer, model: head.model, revision: head.revision,
    zMovingMassKg: bound.axes[2].parameters.tableMassKg, ...runSpindle(workspace, packageKey(head)),
  } : undefined;
  const input: CuttingInput | undefined = bound.machining && {
    job: { ...bound.resource.machining!, machineKey: bound.resource.packageKey, layoutId: layout.id, resourceId, program },
    jawThicknessMm: bound.hardware.fixture!.jawThicknessMm,
    spindle: cuttingSpindleParameters(workspace, bound.components.spindle!, bound.machining.rpm, bound.machining.tool.inertiaKgM2),
  };
  const module = input ? await loadCutFeed(signal)
    : await loadModelicaModule("contour-axis.wasm", manifest, { id: registry.assembly.id, version: registry.version }, signal);
  const feedParameters = bound.axes.map(axis => axis.parameters);
  const trace = await runAxes(feedParameters, plan, module, signal, input);
  signal?.throwIfAborted();
  const motors = bound.axes.map(({ motor: { manufacturer, model, revision } }) => ({ manufacturer, model, revision }));
  const { frame, fixture, control } = bound.hardware;
  const setup = (frame || fixture || control) && {
    hardware: bound.hardware, profile: bound.contour, movingMassKg: bound.movingMassKg,
  };
  return { ...trace, plan, program, machineName: bound.resource.name, machineRevision: bound.root.revision,
    motors, motor: bound.commonMotorKey ? motors[0] : undefined, ...(spindle && { spindle }), ...(setup && { setup }), ...(input && { feedParameters }) };
}

/** 仍按各自轨迹独立扫掠。参考试算不生成可入库的加工记录。 */
export async function compareCncLoads(result: CncContourResult, signal?: AbortSignal) {
  const { cutting, feedParameters, plan } = result;
  if (!cutting || !feedParameters) throw new Error("请先完成一次带载加工。");
  const module = await loadCutFeed(signal);
  const fixed = await runAxes(feedParameters, plan, module, signal, cutting.input, "fixed");
  const light = await runAxes(feedParameters, plan, module, signal, cutting.input, "mass-only");
  signal?.throwIfAborted();
  function difference(a: ContourNumerics, b: ContourNumerics) {
    const peak = (key: "actualMm" | "axisCurrentA" | "axisTorqueNm") => [0, 1, 2].map(k =>
      a.samples.reduce((max, s, i) => Math.max(max, Math.abs(s[key][k] - b.samples[i][key][k])), 0));
    return { positionMm: peak("actualMm"), currentA: peak("axisCurrentA"), torqueNm: peak("axisTorqueNm") };
  }
  function summary({ cutting: cut }: ContourNumerics) {
    return { removedVolumeMm3: cut!.removedVolumeMm3, massKg: cut!.massKg, rmsMm: cut!.accuracy.rmsMm,
      excessVolumeMm3: cut!.accuracy.excessVolumeMm3, gougeVolumeMm3: cut!.accuracy.gougeVolumeMm3 };
  }
  return { fixed: summary(fixed), massOnly: summary(light), coupled: summary(result),
    mass: difference(light, fixed), force: difference(result, light), total: difference(result, fixed) };
}

export function contourTraceCsv(result: CncContourResult) {
  const columns = ["time_s", "line", "mode", ...["command_mm", "actual_mm", "command_mm_s", "actual_mm_s", "error_mm"]
    .flatMap(metric => ["x", "y", "z"].map(axis => axis + "_" + metric)), "tip_error_mm"];
  if (result.cutting) columns.push("spindle_rpm", "q_current_A", "cut_torque_Nm", "cut_power_W", "removal_rate_mm3_s", "removed_mm3",
    "x_force_N", "y_force_N", "z_force_N", "stock_mass_kg", "y_moving_mass_kg", "x_current_A", "y_current_A", "z_current_A",
    "x_motor_torque_Nm", "y_motor_torque_Nm", "z_motor_torque_Nm", "cut_energy_J");
  const rows = result.samples.map((s, i) => {
    const load = result.cutting?.samples[i];
    const row = [s.timeS, s.line ?? "", s.mode ?? "", ...s.commandMm, ...s.actualMm,
      ...s.commandVelocityMmS, ...s.actualVelocityMmS, ...s.followingErrorMm, s.errorMm];
    if (load) row.push(load.rpm, load.currentA, load.torqueNm, load.powerW, load.rateMm3S, load.removedVolumeMm3,
      ...load.forceN, load.stockMassKg, load.yMovingMassKg, ...s.axisCurrentA, ...s.axisTorqueNm, load.energyJ);
    return row.join(",");
  });
  return [columns.join(","), ...rows].join("\r\n") + "\r\n";
}
