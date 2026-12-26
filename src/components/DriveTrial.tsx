import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { resolveFeedAxis } from "@contracts/drive-train";
import type { FactoryLayout } from "@contracts/factory";
import { simulateMotorSpin, type MotorSpinSample } from "@contracts/motor-spin";
import { packageKey, type DevicePackage } from "@contracts/twin-device";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { runCncContour, type CncContourResult } from "@/lib/cnc-contour-runtime";
import { runStandaloneMotorAxis, type MotorAxisResult } from "@/lib/modelica-motor-runtime";
import pocket from "../../public/assemblies/cnc-factory/circular-pocket.nc?raw";
import SpinResponse from "./SpinResponse";
import CncContourResults from "./CncContourResults";
import CncCutSetup, { type CutDraft } from "./CncCutSetup";
import MotorAxisResponse from "./MotorAxisResponse";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

type Result =
  | { kind: "motor"; samples: MotorSpinSample[] }
  | { kind: "axis"; response: MotorAxisResult; motor: DevicePackage; target: number; lead: number }
  | { kind: "cnc"; contour: CncContourResult };

export default function DriveTrial({ workspace, root, layout, machining }: {
  workspace: TwinWorkspace; root: DevicePackage; layout?: FactoryLayout;
  machining?: {
    unsaved: boolean;
    onApply: (next: TwinWorkspace, layout: FactoryLayout) => void;
    onFinish: (next: TwinWorkspace, key: string) => void;
    onPreview: (csv: string, name: string, packages: DevicePackage[]) => void;
  };
}) {
  const motor = root.motorPhysics?.kind === "motor";
  const [input, setInput] = useState(motor ? "0.5" : "10");
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cutDraft, setCutDraft] = useState<CutDraft>();
  const active = useRef<AbortController | null>(null);
  const trial = useRef<HTMLElement>(null);
  useEffect(() => { if (result) trial.current?.scrollIntoView({ block: "start" }); }, [result]);
  const program = layout?.resources[0].contourRun?.program;
  useEffect(() => () => active.current?.abort(), []);

  async function run() {
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const key = packageKey(root);
      const value = input.trim() ? Number(input) : NaN;
      if (layout) {
        const contour = await runCncContour(workspace, layout, "cnc", program ?? pocket, controller.signal);
        controller.signal.throwIfAborted();
        setResult({ kind: "cnc", contour });
      } else if (motor) {
        setResult({ kind: "motor", ...simulateMotorSpin(workspace, key, value) });
      } else {
        const axis = resolveFeedAxis(workspace, key, value);
        const response = await runStandaloneMotorAxis(axis.parameters, controller.signal);
        controller.signal.throwIfAborted();
        setResult({ kind: "axis", response, motor: axis.motor, target: value, lead: axis.parameters.leadMmPerRev });
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "试跑失败");
    } finally { setBusy(false); }
  }

  return <>
  {machining && layout && <CncCutSetup workspace={workspace} layout={layout} resource={layout.resources[0]} busy={busy}
    draft={cutDraft} onEdit={draft => { setCutDraft(draft); setError(""); setResult(undefined); }}
    onApply={machining.onApply} onPreview={machining.onPreview} unsaved={machining.unsaved} />}
  <section ref={trial} aria-label="当前装配仿真" className="surface min-w-0 space-y-4 p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 className="break-words font-semibold">{root.model} · {root.revision}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{layout ? program === undefined ? "Modelica · 三层圆槽 G 代码" : "Modelica · 机床已存 G 代码"
          : motor ? "空载恒压阶跃 · 500 ms · q 轴方程数值积分，未接负载和限流控制器" : "Modelica · 丝杠位置阶跃，观察工作台和电机轴反馈"}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {!layout && <label className="flex items-center gap-2 text-sm">{motor ? "q 轴电压 (V)" : "目标位移 (mm)"}
          <Input className="w-24" type="number" step="any" value={input} disabled={busy}
            onChange={e => { setInput(e.target.value); setResult(undefined); setError(""); }} />
        </label>}
        {machining?.unsaved && layout?.resources[0].machining &&
          <Button variant="outline" disabled={busy || !!cutDraft} onClick={() => machining.onApply(workspace, layout)}>保存本次装机</Button>}
        <Button disabled={busy || !!cutDraft || (!!machining?.unsaved && !!layout?.resources[0].machining)} onClick={run}><Play />{busy ? "求解中…" : layout?.resources[0].machining ? "开始切削" :
          layout ? "运行三轴联动" : motor ? "空载试转" : "试跑直线轴"}</Button>
      </div>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {result?.kind === "motor" && <SpinResponse samples={result.samples} />}
    {result?.kind === "axis" && <MotorAxisResponse result={result.response} name={root.model}
      targetMm={result.target} leadMmPerRev={result.lead} motorName={`${result.motor.model} · ${result.motor.revision}`} />}
    {result?.kind === "cnc" && <CncContourResults result={result.contour} showConditions={false}
      onFinish={machining && !machining.unsaved ? { workspace, save: machining.onFinish } : undefined} />}
  </section>
  </>;
}
