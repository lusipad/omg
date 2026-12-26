import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { CLAMP_PRESSURE_MPA, fixtureTrial, resolveControl, resolveFixture, resolveFrame } from "@contracts/cnc-hardware";
import { readRating, resolveComponentParts, resolveDriver, resolveGuide, resolveScrew, testDriverCurrent, type WorkshopKind } from "@contracts/machine-parts";
import { MILO_STOCK } from "@contracts/milo-stock";
import { runSpindle } from "@contracts/spindle-run";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import SpinResponse from "./SpinResponse";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const trials = {
  screw: ["匀速进给", "转速 (rpm)", "120", "假定丝杠匀速、无滑移，计算 1 秒内的直线位移。"],
  guide: ["导轨滑行", "推力 (N)", "5", "仅移动四只滑块及滚珠、刮片。由静止出发，忽略摩擦，行程扣除每根轨上两个滑块的长度。"],
  driver: ["电流阶跃", "目标电流 (A)", "4", "外置驱动器控制供电和电流，电机上的 FOC 板负责换相。单件试算使用 1 Ω、1 mH 负载。"],
  spindle: ["主轴空载试转", "q 轴电压 (V)", "0.5", "从静止起转 500 ms。计入轴芯、夹头、拉杆和支承，未计切削反力。"],
  frame: ["床身静刚度", "轴向载荷 (N)", "100", "按教学刚度做线弹性静力估算。假设四只支脚均匀受力，各轴采用相同的等效刚度。"],
  fixture: ["气动夹紧", "气压 (MPa)", String(CLAMP_PRESSURE_MPA), "假定单侧夹爪直推，气压和流量恒定，忽略摩擦与泄漏。理想推力不代表夹持安全。"],
  control: ["脉冲与进给", "丝杠导程 (mm/转)", "5", "按直驱丝杠计算指令分辨率与脉冲频率允许的进给上限。未计电机、驱动器和机械限制。"],
};

function calculate(workspace: TwinWorkspace, key: string, kind: WorkshopKind, value: number, stockWidthMm: number) {
  if (!Number.isFinite(value)) throw new Error("请填写有效的试算输入。");
  if (kind === "spindle") {
    const run = runSpindle(workspace, key, value);
    return <>
      <p>整头 {run.massKg.toFixed(5)} kg · 附加惯量 {run.inertiaKgM2.toExponential(3)} kg·m² · 支承阻尼 {run.dampingNmS.toExponential(2)} N·m·s/rad</p>
      {run.motorMassAssumed && <p className="text-amber-300">电机质量采用教学假设 {run.motorMassKg} kg。</p>}
      <SpinResponse name="主轴空载试转" samples={run.samples} />
    </>;
  }
  if (kind === "screw") {
    const { leadMmPerRev } = resolveScrew(workspace, key);
    const feed = value * leadMmPerRev;
    return <p>导程 {leadMmPerRev} mm/转 · 进给 {feed.toFixed(2)} mm/min · 1 秒位移 {(feed / 60).toFixed(3)} mm</p>;
  }
  if (kind === "guide") {
    const { movingMassKg, travelMm } = resolveGuide(workspace, key);
    const acceleration = Math.abs(value) / movingMassKg;
    const distance = 0.5 * acceleration * 0.1 ** 2 * 1000;
    return <p>移动件 {movingMassKg.toFixed(5)} kg · 行程 {travelMm} mm · {distance > travelMm
      ? "100 ms 内触及行程边界" : `100 ms 位移 ${(Math.sign(value) * distance).toFixed(2)} mm`}</p>;
  }
  if (kind === "frame") {
    const { stiffnessNPerMm, travelMm } = resolveFrame(workspace, key);
    const { bed, column, feet } = resolveComponentParts(workspace, key, kind);
    const [bedK, columnK, footK] = [bed, column, feet].map(part => readRating(part, "stiffnessNPerMm", "N/mm"));
    return <>
      <p>四脚并联 4 × {footK} = {4 * footK} N/mm，与床身 {bedK} N/mm、立柱 {columnK} N/mm 串联。</p>
      <p>等效刚度 {stiffnessNPerMm.toFixed(2)} N/mm · {value} N 载荷下位移 {(value / stiffnessNPerMm * 1000).toFixed(3)} μm</p>
      <p>X / Y / Z 行程 {travelMm.join(" / ")} mm</p>
    </>;
  }
  if (kind === "fixture") {
    const fixture = resolveFixture(workspace, key);
    const run = fixtureTrial(fixture, value, stockWidthMm);
    return <>
      <p>可夹持宽度 {fixture.openingMm - fixture.strokeMm}–{fixture.openingMm} mm · 毛坯宽 {stockWidthMm} mm · 夹爪合拢 {run.distanceMm} mm</p>
      <p>缸径 {fixture.boreMm} mm · 气压 {run.pressureMPa} MPa · 理想推力 {run.forceN.toFixed(2)} N</p>
      <p>阀流量 {fixture.flowCm3S} cm³/s · 合拢时间 {run.timeMs.toFixed(2)} ms · 线圈 {fixture.coilV} V · 夹具质量 {fixture.massKg.toFixed(3)} kg</p>
    </>;
  }
  if (kind === "control") {
    if (value <= 0) throw new Error("丝杠导程必须为正数。");
    const { pulseHz, pulsesPerRev, rpm, voltageV } = resolveControl(workspace, key);
    return <>
      <p>控制器脉冲上限 {pulseHz} Hz · 每转 {pulsesPerRev} 脉冲 · 指令分辨率 {(value / pulsesPerRev * 1000).toFixed(3)} μm/脉冲</p>
      <p>进给上限 {rpm} rpm × {value} mm/转 = {(rpm * value).toFixed(2)} mm/min · 柜内电源 {voltageV} V</p>
    </>;
  }
  const driver = resolveDriver(workspace, key);
  const response = testDriverCurrent(driver, value);
  return <p>电压上限 {driver.driveVoltageLimitV.toFixed(2)} V · 限幅后指令 {response.commandA} A · 1 ms 电流 {response.currentAt1ms.toFixed(3)} A · 稳态 {response.steadyA.toFixed(3)} A</p>;
}

export default function PartTrial({ workspace, componentKey, kind, stockWidthMm = MILO_STOCK.heightMm }: {
  workspace: TwinWorkspace; componentKey: string; kind: WorkshopKind; stockWidthMm?: number;
}) {
  const [title, label, initial, hint] = trials[kind];
  const [input, setInput] = useState(initial);
  const [result, setResult] = useState<React.ReactNode>(null);
  const trial = useRef<HTMLElement>(null);
  useEffect(() => { if (result) trial.current?.scrollIntoView({ block: "nearest" }); }, [result]);
  return <section ref={trial} aria-label="部件试算" className="surface min-w-0 space-y-3 p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1 basis-60">
        <h3 className="font-semibold">{title}</h3>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{hint}</p>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm">{label}
          <Input className="w-24" type="number" step="any" value={input} onChange={e => { setInput(e.target.value); setResult(null); }} />
        </label>
        <Button onClick={() => {
          try { setResult(calculate(workspace, componentKey, kind, input.trim() ? Number(input) : NaN, stockWidthMm)); }
          catch (cause) { setResult(<p role="alert" className="text-destructive">{(cause as Error).message}</p>); }
        }}><Play />试算</Button>
      </div>
    </div>
    {result && <div role="status" className="space-y-3 break-words border-t pt-3 text-sm">{result}</div>}
  </section>;
}
