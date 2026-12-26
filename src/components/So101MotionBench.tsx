import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Activity, AlertTriangle, Box, ChevronLeft, ChevronRight, Info, Loader2, Pause, Play, Plus, RotateCcw, SkipBack, SlidersHorizontal, Trash2 } from "lucide-react";
import { SO101_JOINTS, parseSo101Motion, type So101Sample, type So101Waypoint } from "@contracts/so101";
import { loadSo101Physics } from "@/lib/so101-physics";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import So101Scene from "./So101Scene";
import So101Trace from "./So101Trace";
import "./RobotWorkbench.css";

type Frame = { id: number; time: string; angles: string[] };
type Physics = Awaited<ReturnType<typeof loadSo101Physics>>;
const noTrail: So101Sample[] = [];
const numberFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2, useGrouping: false });
const display = (value: number) => numberFormat.format(Math.abs(value) < 0.005 ? 0 : value);

function frameInputs(motion: So101Waypoint[]): Frame[] {
  return motion.map((frame, id) => ({ id, time: String(frame.timeS), angles: frame.anglesDeg.map(String) }));
}

function framesSignature(rows: Frame[]) {
  return JSON.stringify(rows.map((r) => [r.time.trim(), r.angles.map((a) => a.trim())]));
}

function parsedFrames(rows: Frame[]) {
  for (const [index, row] of rows.entries()) {
    if (!row.time.trim()) throw new Error(`请填写第 ${index + 1} 帧的到达时间。`);
    const empty = row.angles.findIndex((angle) => !angle.trim());
    if (empty !== -1) throw new Error(`请填写第 ${index + 1} 帧的${SO101_JOINTS[empty].label}角度。`);
  }
  return parseSo101Motion(rows.map((row) => ({ timeS: Number(row.time), anglesDeg: row.angles.map(Number) })));
}

function errorText(cause: unknown) {
  return cause instanceof Error ? cause.message : "动作处理失败，请检查关键帧后重试。";
}

export default function So101MotionBench({ waypoints, onChange }: {
  waypoints: So101Waypoint[]; onChange: (next: So101Waypoint[]) => void;
}) {
  const [rows, setRows] = useState(() => frameInputs(waypoints));
  const nextId = useRef(rows.length);
  const [physics, setPhysics] = useState<Physics | null>(null);
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [runError, setRunError] = useState("");
  const [samples, setSamples] = useState<So101Sample[]>(noTrail);
  const [runSignature, setRunSignature] = useState("");
  const [index, setIndex] = useState(0);
  const [joint, setJoint] = useState(0);
  const [allJoints, setAllJoints] = useState(false);
  const [editing, setEditing] = useState(true);
  const [rate, setRate] = useState(1);
  const [playback, setPlayback] = useState<{ from: number } | null>(null);
  const sample = samples[index] ?? physics?.initial;
  const last = samples.length - 1;
  const lastTime = Number(rows.at(-1)?.time ?? 0);
  const currentSignature = useMemo(() => framesSignature(rows), [rows]);
  const staleRun = samples.length > 0 && runSignature !== currentSignature;

  useEffect(() => {
    let active = true;
    loadSo101Physics().then((runtime) => {
      if (active) setPhysics(runtime);
    }).catch((cause) => { if (active) setLoadError(errorText(cause)); });
    return () => { active = false; };
  }, [retry]);

  useEffect(() => {
    if (!playback || !samples.length) return;
    let current = playback.from;
    const origin = performance.now(), initialTime = samples[current].timeS;
    let request = 0;
    function tick(now: number) {
      const targetTime = initialTime + ((now - origin) / 1000) * rate;
      while (current < samples.length - 1 && samples[current + 1].timeS <= targetTime) current++;
      setIndex(current);
      if (current === samples.length - 1) setPlayback(null);
      else request = requestAnimationFrame(tick);
    }
    const onHidden = () => { if (document.hidden) setPlayback(null); };
    document.addEventListener("visibilitychange", onHidden);
    request = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(request); document.removeEventListener("visibilitychange", onHidden); };
  }, [samples, playback, rate]);

  function edit(next: Frame[]) {
    setRows(next);
    setPlayback(null);
    setRunError("");
    try {
      onChange(parsedFrames(next));
      setError("");
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  function changeValue(rowId: number, axis: number, value: string) {
    edit(rows.map((row) => {
      if (row.id !== rowId) return row;
      return axis === -1 ? { ...row, time: value } : { ...row, angles: row.angles.map((angle, i) => i === axis ? value : angle) };
    }));
  }

  function run() {
    if (!physics) return;
    try {
      const motion = parsedFrames(rows);
      const next = physics.run(motion);
      if (!next.length) throw new Error("物理引擎未返回采样，请重新运行动作。");
      setSamples(next);
      setRunSignature(framesSignature(rows));
      setIndex(0);
      setEditing(false);
      setPlayback(window.matchMedia("(prefers-reduced-motion: reduce)").matches ? null : { from: 0 });
      setRunError("");
    } catch (cause) {
      setPlayback(null); setRunError(errorText(cause));
    }
  }

  function play(from: number) {
    setIndex(from);
    setPlayback({ from });
  }

  function seek(next: number) {
    setPlayback(null);
    setIndex(Math.max(0, Math.min(Math.max(0, last), next)));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!samples.length) return;
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === "TEXTAREA" || tag === "SELECT") return;
    if (tag === "INPUT" && (event.target as HTMLInputElement).type !== "range") return;
    if (event.code === "Space" || event.key === " ") {
      if (tag === "BUTTON") return;
      event.preventDefault();
      if (playback) setPlayback(null);
      else play(index === last ? 0 : index);
      return;
    }
    const delta = event.shiftKey ? 10 : 1;
    if (event.key === "ArrowLeft") { event.preventDefault(); seek(index - delta); }
    else if (event.key === "ArrowRight") { event.preventDefault(); seek(index + delta); }
    else if (event.key === "Home") { event.preventDefault(); seek(0); }
    else if (event.key === "End") { event.preventDefault(); seek(last); }
  }

  const axis = SO101_JOINTS[joint];
  const isGripper = axis.id === "gripper";
  const showResponse = !editing && samples.length > 0 && sample;

  return <section
    className="robot-stage focus-visible:outline-none"
    aria-label="SO-101 动作工作台"
    tabIndex={0}
    onKeyDown={handleKeyDown}
  >
    <div className="surface robot-stage__scene">
      <header>
        <h3><Box />机械臂与末端轨迹</h3>
        <span className="text-xs text-muted-foreground">
          {samples.length ? `MuJoCo · ${samples.length} 个采样点${staleRun ? "（上次轨迹）" : ""}` : "初始姿态 · 标定零位"}
        </span>
      </header>
      {physics && sample ? <So101Scene geometry={physics.geometry} sample={sample} trail={samples} />
        : <div className="engineering-grid grid min-h-56 place-content-center gap-3 rounded-md border p-5 text-center">
          {loadError ? <>
            <p role="alert" className="break-words text-sm text-destructive">{loadError}</p>
            <Button size="sm" variant="outline" className="mx-auto" onClick={() => { setLoadError(""); setRetry((value) => value + 1); }}><RotateCcw />重试加载物理模型</Button>
          </> : <p role="status" className="flex items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />正在加载 MuJoCo 物理引擎和机械臂模型…</p>}
        </div>}
      {samples.length > 0 && sample && <div className="border-t p-3 space-y-2">
        <div className="robot-stage__play">
          <Button size="sm" variant="secondary" onClick={() => playback ? setPlayback(null) : play(index === last ? 0 : index)}>
            {playback ? <><Pause />暂停</> : <><Play />播放</>}
          </Button>
          <Button size="sm" variant="outline" aria-label="从头回放" title="从头回放" onClick={() => play(0)}>
            <SkipBack /><span className="max-lg:sr-only">重播</span>
          </Button>
          <select aria-label="回放倍率" className="h-8 rounded border bg-background px-1.5 text-xs" value={rate} onChange={(event) => {
            setRate(Number(event.target.value));
            if (playback) setPlayback({ from: index });
          }}>
            {[0.5, 1, 2, 4].map((v) => <option key={v} value={v}>{v}×</option>)}
          </select>
          <Button size="icon-sm" variant="ghost" aria-label="上一帧" title="上一帧 (←)" disabled={index === 0} onClick={() => seek(index - 1)}><ChevronLeft /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="下一帧" title="下一帧 (→)" disabled={index === last} onClick={() => seek(index + 1)}><ChevronRight /></Button>
          <input aria-label="回放时间" aria-valuetext={`${display(sample.timeS)} 秒`} type="range" min={0} max={last} step={1} value={index}
            onChange={(event) => seek(Number(event.target.value))} />
          <output className="mono" aria-label="当前回放时间">{display(sample.timeS)} / {display(samples[last].timeS)} s</output>
        </div>
        <p className="text-[11px] text-muted-foreground">
          读数口径：工具点固定在夹爪本体；活动夹片开合不改变工具点坐标，请观察夹爪关节角。快捷键：空格 播放/暂停 · ←/→ 逐帧步进。
        </p>
      </div>}
    </div>

    <div className="surface robot-stage__panel">
      <header>
        <h3><SlidersHorizontal />动作控制</h3>
        <Button onClick={run} disabled={!physics || Boolean(error)}><Play />{staleRun ? "按新路点重跑" : "运行动作"}</Button>
      </header>
      <div className="robot-stage__body space-y-4">
        {staleRun && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <span className="inline-flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-300" />
              <span>关键帧已修改，当前轨迹仍为上次运行结果（待重跑）。</span>
            </span>
            <Button size="sm" variant="secondary" disabled={!physics || Boolean(error)} onClick={run}>
              <Play />重新运行
            </Button>
          </div>
        )}
        <label className="flex items-center gap-4 text-sm">
          <span className="shrink-0">观察关节</span>
          <select aria-label="观察关节" value={joint} onChange={(event) => setJoint(Number(event.target.value))}
            className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2">
            {SO101_JOINTS.map((item, i) => <option key={item.id} value={i}>{item.label}</option>)}
          </select>
        </label>
        {isGripper && (
          <p className="flex items-start gap-1.5 rounded-md border border-primary/30 bg-primary/10 px-2.5 py-2 text-xs leading-5 text-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <span>SO-101 工具点固定在夹爪本体；仅转动活动夹片时，请以本关节角度（°）判断开合幅度。</span>
          </p>
        )}
        {samples.length > 0 && <div className="grid grid-cols-2 gap-1 rounded-lg border bg-background p-1">
          <Button size="sm" variant={editing ? "secondary" : "ghost"} aria-pressed={editing} onClick={() => { setEditing(true); setPlayback(null); }}>
            编辑关键帧
          </Button>
          <Button size="sm" variant={editing ? "ghost" : "secondary"} aria-pressed={!editing} onClick={() => setEditing(false)}>
            <Activity />关节响应{staleRun ? "（旧）" : ""}
          </Button>
        </div>}
        {(error || runError) && <p role="alert" className="text-sm text-destructive">{error || runError}</p>}
        {showResponse ? <>
          <output aria-label="关节采样读数" className="robot-stage__readout">
            <span>指令<strong>{display(sample.targetDeg[joint])}°</strong></span>
            <span>反馈<strong>{display(sample.positionDeg[joint])}°</strong></span>
            <span>速度<strong>{display(sample.velocityDegS[joint])} °/s</strong></span>
          </output>
          <So101Trace samples={samples} joint={joint} sample={sample} onSeek={seek} />
        </> : <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
            <h4>动作关键帧 · {rows.length} 帧</h4>
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input type="checkbox" checked={allJoints} onChange={(event) => setAllJoints(event.target.checked)} />全部关节
            </label>
          </div>
          <p className="text-[13px] leading-5 text-muted-foreground">{allJoints
            ? "从标定零位静止起步。五个臂关节和夹爪开合均以度表示。"
            : `设置${axis.label}的目标角，范围 ${axis.minDeg}° 至 ${axis.maxDeg}°。其余关节沿用各帧设定。`}</p>
          <div className="thin-scrollbar max-h-80 space-y-2 overflow-y-auto">
            {!allJoints && <div aria-hidden="true" className="grid grid-cols-[1.5rem_1fr_1fr_2rem] gap-2 text-xs text-muted-foreground">
              <span>帧</span><span>到达（s）</span><span>目标角（°）</span>
            </div>}
            {rows.map((row, i) => <fieldset key={row.id} className={allJoints
              ? "grid min-w-0 grid-cols-2 items-end gap-2 rounded-lg border p-3"
              : "grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)_minmax(0,1fr)_2rem] items-center gap-2"}>
              <legend className="sr-only">关键帧 {i + 1}</legend>
              <div className="mono self-center text-xs text-primary">{allJoints && "关键帧 "}{String(i + 1).padStart(2, "0")}</div>
              <label className="min-w-0">{allJoints && <span className="field-label">到达（s）</span>}
                <Input aria-label={`关键帧 ${i + 1} 到达时间`} type="number" min="0" max="20" step="any" className="mono px-2" value={row.time} onChange={(event) => changeValue(row.id, -1, event.target.value)} />
              </label>
              {SO101_JOINTS.map((item, j) => (allJoints || j === joint) && <label key={item.id} className="min-w-0">
                {allJoints && <span className="field-label">{item.label}（°）</span>}
                <Input aria-label={`关键帧 ${i + 1} ${item.label}`} title={`${item.minDeg}° 至 ${item.maxDeg}°`} type="number" min={item.minDeg} max={item.maxDeg} step="any"
                  className="mono px-2" value={row.angles[j]} onChange={(event) => changeValue(row.id, j, event.target.value)} />
              </label>)}
              <Button size="icon-sm" variant="ghost" className="text-muted-foreground hover:text-destructive" aria-label={`删除关键帧 ${i + 1}`} disabled={rows.length === 1}
                onClick={() => edit(rows.filter((item) => item.id !== row.id))}><Trash2 /></Button>
            </fieldset>)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={rows.length >= 20 || lastTime >= 20 || !Number.isFinite(lastTime)} onClick={() => {
              const previous = rows[rows.length - 1];
              edit([...rows, { id: nextId.current++, time: String(Math.min(20, Math.round((lastTime + 1) * 100) / 100)), angles: [...previous.angles] }]);
            }}><Plus />新增关键帧</Button>
            <span className="text-xs text-muted-foreground">最多 20 帧，末帧在 20 s 内。</span>
          </div>
          <p className="border-t pt-3 text-xs leading-5 text-muted-foreground">从 0 s 起算。运行后对照{axis.label}的角度和速度，点击或拖拽曲线同步查看 3D 姿态。</p>
        </>}
      </div>
    </div>
  </section>;
}
