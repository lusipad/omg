import type { ContourPlan } from "@contracts/contour-plan";
import type { MotorAxisParameters } from "@contracts/motor-assembly";
import type { CouplingMode, CuttingInput } from "@contracts/cutting-process";
import { integrateContour } from "./cnc-contour-kernel";

self.onmessage = (event: MessageEvent<{ parameters: MotorAxisParameters[]; plan: ContourPlan; module: WebAssembly.Module;
  input?: CuttingInput; mode?: CouplingMode }>) => {
  try {
    const { parameters, plan, module, input, mode } = event.data;
    const result = integrateContour(parameters, plan, module, undefined, input, mode);
    const cut = result.cutting;
    self.postMessage({ result }, { transfer: cut ? [cut.history.buffer, cut.accuracy.deltaMm.buffer, cut.accuracy.targetMm.buffer] : [] });
  } catch (cause) {
    self.postMessage({ error: cause instanceof Error ? cause.message : "三轴联动求解失败。" });
  }
};
