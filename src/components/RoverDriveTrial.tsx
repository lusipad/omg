import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { ArrowLeft, Bookmark, ChevronDown, Pause, Play, SlidersHorizontal, X } from "lucide-react";
import type { ImportedModelInfo, ImportedRunSettings, ImportedSample } from "@contracts/imported-physics";
import type { CompiledMujocoResult } from "@contracts/mujoco-compiler";
import { Button } from "@/components/ui/button";
import "./FocusedBench.css";
import { ROVER_WHEEL_POSITIONS } from "@/lib/rover-wheel-drive";
import PhysicsScene from "./PhysicsScene";

interface Props {
  compiled?: CompiledMujocoResult;
  model?: ImportedModelInfo;
  lastRun?: ImportedRunSettings;
  samples?: ImportedSample[];
  status: "loading" | "ready" | "error";
  error: string;
  frame: number;
  playing: boolean;
  fixedBase: boolean;
  onRun: (settings: ImportedRunSettings) => void;
  onRetry: () => void;
  onTogglePlay: () => void;
  onSeek: (frame: number) => void;
  onBack: () => void;
  onFullArena: () => void;
}

const wheelNames = new Map<string, string>(ROVER_WHEEL_POSITIONS.map(({ id, label }) => [id, label]));
const durationS = 2.4;

export default function RoverDriveTrial({ compiled, model, lastRun, samples = [], status, error, frame, playing, fixedBase,
  onRun, onRetry, onTogglePlay, onSeek, onBack, onFullArena }: Props) {
  const sliderId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const [target, setTarget] = useState(10);
  const [pinned, setPinned] = useState<{ speed: number; displacementMm: number; wheelCount: number } | null>(null);
  const wheels = compiled?.actuatorMeta.filter((a) => a.mode === "velocity" && a.unit === "rad/s" && wheelNames.has(a.nodePath)) ?? [];
  const min = Math.ceil(Math.max(0, ...wheels.map((wheel) => wheel.range[0])));
  const max = wheels.length ? Math.floor(Math.min(...wheels.map((wheel) => wheel.range[1]))) : 0;
  const speed = Math.max(min, Math.min(max, target));
  const point = model?.points.find((candidate) => candidate.kind === "body" && candidate.name === "body_chassis");
  const first = samples[0], last = samples.at(-1);
  const sample = samples[Math.min(frame, samples.length - 1)] ?? (model && point ? { ...model.initial, pointM: point.initialM } : undefined);
  const lastSpeed = wheels.length && first ? lastRun?.controls[wheels[0].index] : undefined;
  const changed = lastSpeed !== undefined && speed !== lastSpeed;
  const currentDisplacementMm = first && last ? (last.pointM[0] - first.pointM[0]) * 1000 : null;
  const machinedMassKg = compiled?.stats.machinedMassKg;
  const pinnedIsCurrent =
    pinned !== null &&
    lastSpeed !== undefined &&
    currentDisplacementMm !== null &&
    pinned.speed === lastSpeed &&
    pinned.wheelCount === wheels.length &&
    Math.abs(pinned.displacementMm - currentDisplacementMm) < 0.05;
  const driveIssue = !compiled ? "" : !wheels.length ? "当前底盘没有驱动轮。回到拼装，给至少一个轮位接入驱动。" :
    fixedBase ? "当前底盘已固定。请在完整仿真工具中切换为自由基座，再试轮速。" :
    model && !point ? "未找到底盘观测点。请返回拼装检查底盘。" : "";
  const busy = status === "loading";

  function runTrial() {
    if (!compiled || !point || driveIssue || busy) return;
    const controls = compiled.actuatorMeta.map(() => 0);
    for (const wheel of wheels) controls[wheel.index] = speed;
    onRun({ controls, durationS, pointId: point.id });
  }

  return (
    <section aria-labelledby="rover-trial-title" className="focused-scroll">
      <div className="focused-wrap focused-trial-wrap">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 text-sm max-sm:mb-1 max-sm:text-xs">
          <button type="button" onClick={onBack} className="inline-flex min-h-10 items-center gap-2 text-muted-foreground hover:text-foreground"><ArrowLeft size={16} /> 返回拼装</button>
          <button type="button" onClick={onFullArena} className="inline-flex min-h-10 items-center gap-2 text-muted-foreground hover:text-primary"><SlidersHorizontal size={15} /> 完整仿真工具</button>
        </div>
        <div className="focused-bench focused-trial">
          <div className="focused-trial__grid">
            <div className="focused-trial__controls">
              <div>
                <p className="focused-bench__kicker">底盘试车 · 轮速与位移</p>
                <h2 id="rover-trial-title" ref={heading} tabIndex={-1}>调高轮速，车会走多远？</h2>
                <p className="text-sm leading-relaxed text-muted-foreground">{wheels.length ? `给当前 ${wheels.length} 个驱动轮同一转速，观察 ${durationS} 秒后底盘朝坡台方向（世界 X 轴）的净位移。` : "试车将测量底盘朝坡台方向的净位移。"}</p>
              </div>
              {driveIssue ? (
                <div role="status" className="space-y-2.5 rounded-md border border-amber-400/30 bg-amber-500/5 p-3 text-sm text-amber-200">
                  <p>{driveIssue}</p>
                  {!wheels.length && (
                    <Button size="sm" variant="outline" onClick={onBack}>
                      <ArrowLeft size={14} /> 返回拼装接入驱动轮
                    </Button>
                  )}
                </div>
              ) : (
                <div>
                  <label htmlFor={sliderId} className="flex items-baseline justify-between gap-2 text-sm font-medium">驱动轮目标角速度 <span className="mono text-2xl font-semibold text-primary">{speed} <small>rad/s</small></span></label>
                  <input id={sliderId} type="range" className="focused-slider" style={{ "--fill": `${max > min ? (speed - min) / (max - min) * 100 : 0}%` } as CSSProperties} min={min} max={max} step="1" value={speed} disabled={!model || busy} aria-valuetext={`${speed} 弧度每秒`} onChange={(e) => setTarget(Number(e.target.value))} />
                  <div className="mono flex justify-between text-xs text-muted-foreground" aria-hidden="true"><span>{min}</span><span>{max} rad/s</span></div>
                </div>
              )}
              {error && <p role="alert" className="break-words text-sm text-amber-200">{error}</p>}
              {error && compiled ? <Button className="self-start" onClick={onRetry}>重新加载试车模型</Button> :
                !driveIssue && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="lg" className="min-h-11" disabled={busy || !model || !point} onClick={runTrial}>
                      <Play size={15} /> {busy ? model ? "正在试跑…" : "正在加载底盘…" : changed ? "按当前轮速再跑一次" : "开始试跑"}
                    </Button>
                    {currentDisplacementMm !== null && lastSpeed !== undefined && !changed && !pinnedIsCurrent && (
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11"
                        onClick={() => setPinned({ speed: lastSpeed, displacementMm: currentDisplacementMm, wheelCount: wheels.length })}
                      >
                        <Bookmark size={14} /> {pinned ? "更新对照" : "固定为对照"}
                      </Button>
                    )}
                    {pinned && (
                      <button
                        type="button"
                        onClick={() => setPinned(null)}
                        className="inline-flex min-h-9 items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                      >
                        <X size={13} /> 取消对照
                      </button>
                    )}
                  </div>
                )}
              <div role="status" className="border-t pt-4">
                <p className="text-xs text-muted-foreground">{first && last ? `${changed ? "上次试跑" : "本次试跑"} · ${lastSpeed} rad/s · X 净位移` : "底盘 X 净位移"}</p>
                <p className="mono mt-1 text-3xl font-semibold text-foreground">{currentDisplacementMm !== null ? `${currentDisplacementMm.toFixed(1)} mm` : <span className="font-sans text-base font-medium">等待首次试跑</span>}</p>
                {compiled && machinedMassKg !== undefined && (
                  <div className="mt-2 space-y-1 text-xs leading-5 text-muted-foreground">
                    <p>整车 {compiled.stats.totalMassKg.toFixed(6)} kg · 加工件合计 {(machinedMassKg * 1000).toFixed(3)} g</p>
                    {first && last && <p className="font-mono text-emerald-300">世界 Y 净位移 {Number(((last.pointM[1] - first.pointM[1]) * 1e6).toFixed(3))} µm</p>}
                  </div>
                )}
                {pinned && currentDisplacementMm !== null && lastSpeed !== undefined && (
                  <div className="mt-2.5 rounded-md border bg-background/65 p-2.5 text-xs">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-sky-300">对照（{pinned.wheelCount} 驱 · {pinned.speed} rad/s）</span>
                      <span className="mono font-medium text-sky-200">{pinned.displacementMm.toFixed(1)} mm</span>
                    </div>
                    {pinnedIsCurrent ? (
                      <p className="mt-1 text-[11px] text-muted-foreground">已固定为对照基准。调高或调低轮速再跑一次即可对比 X 净位移差值。</p>
                    ) : (
                      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2 border-t pt-1">
                        <span className="text-foreground">净位移差（本次 − 对照）</span>
                        <span className="mono font-semibold text-primary">
                          {currentDisplacementMm - pinned.displacementMm > 0 ? "+" : ""}
                          {(currentDisplacementMm - pinned.displacementMm).toFixed(1)} mm
                        </span>
                      </div>
                    )}
                  </div>
                )}
                {changed && <p className="mt-2 text-xs text-amber-200">上次 {lastSpeed} rad/s，本次 {speed} rad/s，待试跑。上方保留上次已完成读数。</p>}
              </div>
            </div>
            <div className="focused-trial__view">
              {model && sample ? <PhysicsScene title="爬坡车底盘试跑" pointName="底盘原点" coordinateLabel="底盘世界坐标" geometry={model.geometry} sample={sample} trail={samples} unit="mm" /> :
                <div className="grid min-h-40 place-items-center p-4 text-sm text-muted-foreground">{busy ? "正在准备试车场景…" : "等待底盘模型"}</div>}
              {samples.length > 1 && <div className="flex items-center gap-2 pt-2">
                <Button size="sm" variant="ghost" onClick={onTogglePlay} aria-label={playing ? "暂停回放" : "播放回放"}>{playing ? <Pause /> : <Play />}</Button>
                <input className="focused-slider min-w-0 flex-1" style={{ "--fill": `${Math.min(1, frame / (samples.length - 1)) * 100}%` } as CSSProperties}
                  type="range" aria-label="试车回放时间" min={0} max={samples.length - 1} value={Math.min(frame, samples.length - 1)} onChange={(e) => onSeek(Number(e.target.value))} />
                <span className="mono text-xs text-muted-foreground">{sample?.timeS.toFixed(2)} s</span>
              </div>}
            </div>
          </div>
          <details className="focused-bench__details">
            <summary><SlidersHorizontal size={14} /> 试车条件与计算依据 <ChevronDown size={14} /></summary>
            <div className="focused-bench__evidence focused-bench__notes space-y-2">
              <p>每次试跑从同一装配位姿起步。MuJoCo 使用模型的接触材料和固定 10° 坡台，按轮速指令计算运动。首页的坡度与摩擦系数用于静力估算。</p>
              {compiled && <p>已接入{wheels.map((wheel) => wheelNames.get(wheel.nodePath)).join("、") || "零个驱动轮"}。模型总质量 {compiled.stats.totalMassKg.toFixed(machinedMassKg ? 6 : 3)} kg。{model && `积分步长 ${(model.timestepS * 1000).toFixed(2)} ms。`}</p>}
              {machinedMassKg !== undefined && <p>加工件按余料净重、质心和惯量参与运动，碰撞按板件外包络。Y 净位移取底盘原点的世界 Y 坐标终值减初值，微米读数仅用于仿真对比。</p>}
              <p>净位移取底盘刚体原点的世界 X 坐标之差，向坡台方向为正。{first && last && `本次从 ${(first.pointM[0] * 1000).toFixed(1)} mm 到 ${(last.pointM[0] * 1000).toFixed(1)} mm，共 ${samples.length} 个样本。`}</p>
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}
