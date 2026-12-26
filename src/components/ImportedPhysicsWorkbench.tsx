import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Activity, AlertTriangle, Box, ChevronLeft, ChevronRight, Loader2, Pause, Play, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { ModelBundle } from "@contracts/import-catalog";
import { controlSequenceIssue, IMPORTED_PHYSICS_LIMITS, type ImportedControlStage, type ImportedInitialPose, type ImportedModelInfo, type ImportedPhysics, type ImportedRunSettings, type ImportedSample } from "@contracts/imported-physics";
import { loadImportedPhysics } from "@/lib/imported-physics";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import ImportedStateTrace from "./ImportedStateTrace";
import { ImportedControlEditor, ReferenceReadout, SequencePlayback, type StageDraft } from "./ImportedControlSequence";
import PhysicsScene from "./PhysicsScene";

type RunProps = {
  initialSettings?: ImportedRunSettings; preferredKeyframe?: string; createInitialSettings?: (info: ImportedModelInfo) => ImportedRunSettings;
  onRun?: (settings: ImportedRunSettings) => void;
};
type Props = RunProps & { bundle: ModelBundle; onReady?: (ready: boolean) => void };
type LoadingResult = { bundle: ModelBundle; attempt: number; signal: AbortSignal; engine?: ImportedPhysics; error?: string };
const emptyRun: { samples: ImportedSample[]; sequence?: ImportedControlStage[]; signature?: string } = { samples: [] };
const numberText = (value: number) => String(Number(value.toPrecision(6)));
const selectStyle = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm";
const jointLabels = { hinge: "转动", slide: "移动", ball: "球形", free: "自由" };
type PoseRequest = { name?: string };
type PoseResult = { request: PoseRequest; pose?: ImportedInitialPose; error?: string };

function StateList({ label, channels, values }: {
  label: "位置" | "速度"; channels: { name: string; unit: string }[]; values: number[];
}) {
  return <div className="min-w-0">
    <h4 className="mb-1.5 text-xs font-medium">{label}分量</h4>
    <dl className="surface-inset thin-scrollbar max-h-56 divide-y overflow-y-auto">
      {channels.map((channel, i) => <div key={i} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
        <dt className="min-w-0 break-all text-muted-foreground">{channel.name}</dt>
        <dd className="mono shrink-0"><output aria-label={`${label} ${channel.name}`}>{numberText(values[i])}</output> {channel.unit === "1" ? "无量纲" : channel.unit}</dd>
      </div>)}
    </dl>
  </div>;
}

function checkSettings(settings: ImportedRunSettings, info: ImportedModelInfo, maxDuration: number) {
  if (!settings || !Number.isFinite(settings.durationS) || settings.durationS <= 0 || settings.durationS > maxDuration) {
    return `运行时长须大于零且不超过 ${numberText(maxDuration)} s。`;
  }
  if (!Array.isArray(settings.controls) || settings.controls.length !== info.actuators.length) return "控制值数量与模型执行器不符。";
  if (settings.keyframe !== undefined && !info.keyframes.includes(settings.keyframe)) return `模型中找不到初始关键帧“${settings.keyframe}”。`;
  for (const [i, { name, range, unit }] of info.actuators.entries()) {
    const value = settings.controls[i];
    if (!Number.isFinite(value)) return `请填写执行器“${name}”的有限数值。`;
    if (range && (value < range[0] || value > range[1])) return `执行器“${name}”的控制范围为 ${numberText(range[0])} 至 ${numberText(range[1])} ${unit}。`;
  }
  if (!info.points.some((point) => point.id === settings.pointId)) return "模型中没有该观察点。";
  if (settings.referencePointId !== undefined && !info.points.some((point) => point.id === settings.referencePointId)) return "模型中没有该参考点。";
  return controlSequenceIssue(settings, info.actuators);
}

function RuntimePanel({ engine, reload, initialSettings, preferredKeyframe, createInitialSettings, onRun }: RunProps & { engine: ImportedPhysics; reload: (keyframe?: string, settings?: ImportedRunSettings) => void }) {
  const { info } = engine;
  const maxDuration = Math.min(IMPORTED_PHYSICS_LIMITS.maxDurationS, info.timestepS * IMPORTED_PHYSICS_LIMITS.maxSteps);
  const defaultDuration = Math.min(maxDuration, Math.max(1, info.timestepS));
  const nativePose = useMemo<ImportedInitialPose>(() => ({
    initial: info.initial, controls: info.actuators.map((item) => item.initial), pointsM: info.points.map((point) => point.initialM),
  }), [info]);
  const [restored] = useState(() => {
    let settings = initialSettings;
    if (settings === undefined && createInitialSettings) {
      try { settings = createInitialSettings(info); }
      catch (cause) { return { error: `推荐工况无法加载。${cause instanceof Error ? cause.message : ""} 已采用模型初值。` }; }
    }
    const issue = settings === undefined ? "" : checkSettings(settings, info, maxDuration);
    if (issue) return { error: `${initialSettings === undefined ? "推荐工况无法加载" : "已保存的运行工况无法恢复"}。${issue} 已采用模型初值。` };
    const name = settings === undefined ? preferredKeyframe : settings.keyframe;
    if (name !== undefined && !info.keyframes.includes(name)) return { error: `模型中找不到推荐的初始关键帧“${name}”。已采用模型初值。` };
    return { settings, name, error: "" };
  });
  const [request, setRequest] = useState<PoseRequest>(() => ({ name: restored.name }));
  const [loaded, setLoaded] = useState<PoseResult>(() => ({ request, pose: request.name === undefined ? nativePose : undefined }));
  const queue = useRef(Promise.resolve());
  useEffect(() => {
    let active = true;
    // 一个 Worker 同时只接受一条命令。略过已切走的选择，等待上一条命令完成。
    queue.current = queue.current.then(async () => {
      if (!active) return;
      try {
        const pose = request.name === undefined ? nativePose : await engine.previewKeyframe(request.name);
        if (active) setLoaded((old) => old.request === request && old.pose === pose ? old : { request, pose });
      } catch (cause) {
        if (active) setLoaded({ request, error: cause instanceof Error ? cause.message : "无法读取初始姿态。" });
      }
    });
    return () => { active = false; };
  }, [engine, nativePose, request]);
  const pose = loaded.request === request ? loaded.pose : undefined;
  const poseError = loaded.request === request ? loaded.error : undefined;
  const [duration, setDuration] = useState(String(restored.settings?.durationS ?? defaultDuration));
  const [edited, setEdited] = useState<string[] | null>(() => restored.settings?.controls.map(String) ?? null);
  const [stages, setStages] = useState<StageDraft[]>(() => restored.settings?.sequence?.map((stage) => ({
    time: String(stage.timeS), label: stage.label ?? "", values: stage.controls.map(String),
  })) ?? []);
  const controls = useMemo(() => edited ?? pose?.controls.map(String) ?? [], [edited, pose]);
  const [pointId, setPointId] = useState(restored.settings?.pointId ?? info.points[0]?.id ?? "");
  const [referenceId, setReferenceId] = useState(restored.settings?.referencePointId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(restored.error);
  const [result, setResult] = useState(emptyRun);
  const { samples } = result;
  const [index, setIndex] = useState(0);
  const [rate, setRate] = useState(1);
  const [playFrom, setPlayFrom] = useState<number | null>(null);
  const pointIndex = info.points.findIndex((item) => item.id === pointId);
  const point = info.points[pointIndex];
  const reference = referenceId ? info.points.find((item) => item.id === referenceId) : undefined;
  const sample = samples[index] ?? (pose && { ...pose.initial, pointM: pose.pointsM[pointIndex] ?? pose.initial.pointM });
  const draftSignature = useMemo(() => JSON.stringify([
    duration.trim(),
    controls.map((v) => v.trim()),
    stages.map((s) => [s.time.trim(), s.label.trim(), s.values.map((v) => v.trim())]),
    pointId,
    referenceId,
    request.name ?? "",
  ]), [duration, controls, stages, pointId, referenceId, request.name]);
  const staleRun = samples.length > 0 && result.signature !== draftSignature;
  const alive = useRef(true);
  const recordRun = useRef(onRun);
  useEffect(() => { recordRun.current = onRun; }, [onRun]);
  const reloadOnReset = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (playFrom === null || !samples.length) return;
    let current = playFrom, frame = 0;
    const started = performance.now(), initial = samples[current].timeS;
    function advance(now: number) {
      const time = initial + ((now - started) / 1000) * rate;
      while (current < samples.length - 1 && samples[current + 1].timeS <= time) current++;
      setIndex(current);
      if (current === samples.length - 1) setPlayFrom(null);
      else frame = requestAnimationFrame(advance);
    }
    const pause = () => { if (document.hidden) setPlayFrom(null); };
    document.addEventListener("visibilitychange", pause);
    frame = requestAnimationFrame(advance);
    return () => { cancelAnimationFrame(frame); document.removeEventListener("visibilitychange", pause); };
  }, [playFrom, samples, rate]);

  function clearRun() {
    setResult(emptyRun); setPlayFrom(null); setIndex(0); setError("");
  }
  function markEdited() {
    setPlayFrom(null); setError("");
  }
  function currentSettings(): ImportedRunSettings {
    const settings: ImportedRunSettings = { durationS: Number(duration), controls: controls.map((raw) => raw.trim() ? Number(raw) : NaN), pointId };
    if (referenceId) settings.referencePointId = referenceId;
    if (request.name !== undefined) settings.keyframe = request.name;
    if (stages.length) settings.sequence = stages.map((stage) => ({
      timeS: stage.time.trim() ? Number(stage.time) : NaN, controls: stage.values.map((raw) => raw.trim() ? Number(raw) : NaN),
      ...(stage.label.trim() ? { label: stage.label.trim() } : {}),
    }));
    return settings;
  }
  function reset() {
    if (busy || poseError || reloadOnReset.current) {
      const draft = stages.length ? currentSettings() : undefined;
      reload(request.name, draft && !checkSettings(draft, info, maxDuration) ? draft : undefined);
      return;
    }
    clearRun();
    if (!stages.length) {
      setDuration(String(defaultDuration)); setEdited(null);
    }
  }
  async function run() {
    if (!point || !pose || busy) return;
    setPlayFrom(null);
    setError("");
    const settings = currentSettings();
    const issue = checkSettings(settings, info, maxDuration);
    if (issue) { setError(issue); return; }
    const sig = draftSignature;
    setBusy(true);
    try {
      const next = await engine.run(settings);
      if (!alive.current) return;
      if (!next.length) throw new Error("物理引擎没有返回采样。");
      reloadOnReset.current = false;
      setResult({ samples: next, sequence: settings.sequence, signature: sig });
      if (settings.sequence?.length) {
        setIndex(0);
        if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlayFrom(0);
      } else setIndex(next.length - 1);
      try {
        await recordRun.current?.(settings);
      } catch (cause) {
        if (alive.current) setError(`仿真已完成，保存工况失败。${cause instanceof Error ? cause.message : ""}`);
      }
    } catch (cause) {
      if (alive.current) {
        reloadOnReset.current = true;
        setError(`${cause instanceof Error ? cause.message : "MuJoCo 运行失败。"} 可点“复位”重新加载模型。`);
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  function seek(next: number) {
    setPlayFrom(null);
    setIndex(Math.max(0, Math.min(Math.max(0, samples.length - 1), next)));
  }
  function togglePlay() {
    if (!samples.length) return;
    if (playFrom !== null) { setPlayFrom(null); return; }
    const start = index === samples.length - 1 ? 0 : index;
    setIndex(start); setPlayFrom(start);
  }
  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!samples.length) return;
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === "TEXTAREA" || tag === "SELECT") return;
    if (tag === "INPUT" && (event.target as HTMLInputElement).type !== "range") return;
    if (event.code === "Space" || event.key === " ") {
      if (tag === "BUTTON") return;
      event.preventDefault();
      togglePlay();
      return;
    }
    const delta = event.shiftKey ? 10 : 1;
    if (event.key === "ArrowLeft") { event.preventDefault(); seek(index - delta); }
    else if (event.key === "ArrowRight") { event.preventDefault(); seek(index + delta); }
    else if (event.key === "Home") { event.preventDefault(); seek(0); }
    else if (event.key === "End") { event.preventDefault(); seek(samples.length - 1); }
  }

  return <section
    className="min-w-0 space-y-3 focus-visible:outline-none"
    aria-label="导入模型仿真"
    tabIndex={0}
    onKeyDown={handleKeyDown}
  >
    <div className="robot-stage">
      <div className="surface robot-stage__scene">
        <header>
          <h3><Box />{samples.length ? (staleRun ? "运动轨迹（上次运行）" : "运动轨迹") : "初始姿态"}</h3>
          <span className="text-xs text-muted-foreground">MuJoCo · 步长 {numberText(info.timestepS)} s</span>
        </header>
        <div hidden={!sample}><PhysicsScene geometry={info.geometry} sample={sample ?? (loaded.pose ?? nativePose).initial} trail={samples}
          title="导入模型三维场景" pointName="观察点" coordinateLabel="观察点世界坐标" focus={pose ? JSON.stringify([pointId, request.name]) : undefined} /></div>
        {!sample && <p role="status" className="surface p-4 text-sm text-muted-foreground">{poseError ? "初始姿态未载入。" : "正在读取初始姿态…"}</p>}
        {sample && samples.length > 0 && <div className="space-y-3 border-t px-4 py-3">
          <div className="robot-stage__play">
            <Button size="sm" variant="outline" onClick={togglePlay}>{playFrom !== null ? <><Pause />暂停</> : <><Play />播放</>}</Button>
            <select aria-label="回放倍率" className="h-8 rounded border bg-background px-1.5 text-xs" value={rate} onChange={(event) => {
              setRate(Number(event.target.value));
              if (playFrom !== null) setPlayFrom(index);
            }}>
              {[0.5, 1, 2, 4].map((v) => <option key={v} value={v}>{v}×</option>)}
            </select>
            <Button size="icon-sm" variant="ghost" aria-label="上一帧" title="上一帧 (←)" disabled={index === 0} onClick={() => seek(index - 1)}><ChevronLeft /></Button>
            <Button size="icon-sm" variant="ghost" aria-label="下一帧" title="下一帧 (→)" disabled={index === samples.length - 1} onClick={() => seek(index + 1)}><ChevronRight /></Button>
            <input type="range" aria-label="仿真采样点" aria-valuetext={`${numberText(sample.timeS)} s`}
              min={0} max={samples.length - 1} step={1} value={index} onChange={(event) => seek(event.currentTarget.valueAsNumber)} />
            <output className="mono" aria-label="仿真时间">{numberText(sample.timeS)} / {numberText(samples[samples.length - 1].timeS)} s</output>
          </div>
          {result.sequence?.length ? <SequencePlayback stages={result.sequence} samples={samples} sample={sample} pointName={point?.name ?? pointId}
            referenceName={reference?.name} onSeek={seek} /> :
            <ReferenceReadout sample={sample} first={samples[0]} name={reference?.name} />}
          <p className="text-[11px] text-muted-foreground">快捷键：空格 播放/暂停 · ←/→ 逐帧步进 · 曲线支持点击与拖拽刷选</p>
        </div>}
        {info.warnings.length > 0 && <ul className="space-y-1 border-t px-4 py-2 text-xs leading-5 text-amber-200">{info.warnings.map((item, i) => <li key={i}>{item}</li>)}</ul>}
      </div>

      <form className="surface robot-stage__panel" noValidate onSubmit={(event) => { event.preventDefault(); void run(); }}>
        <header>
          <h3><SlidersHorizontal />运行设置</h3>
          <Button size="sm" type="button" variant="ghost" title={stages.length ? "回到 0 秒并保留当前动作" : "恢复模型初值"} onClick={reset}><RotateCcw />复位</Button>
        </header>
        <div className="robot-stage__body space-y-4">
          <Button className="h-10 w-full" type="submit" disabled={busy || !point || !pose}>
            {busy ? <Loader2 className="animate-spin" /> : <Play />}{busy ? "正在计算" : staleRun ? "按新参数重跑仿真" : "运行仿真"}
          </Button>
          {staleRun && !busy && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <span className="inline-flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-300" />
                <span>路点或控制参数已修改，当前画面与曲线仍为上次结果（待重跑）。</span>
              </span>
            </div>
          )}
          {(error || poseError) && <p className="text-xs leading-5 text-destructive" role="alert">{error || poseError}</p>}
          {info.keyframes.length > 0 && <label className="block"><span className="field-label">初始关键帧</span>
            <select className={selectStyle} aria-label="初始关键帧" disabled={busy} value={request.name ?? ""} onChange={(event) => {
              clearRun(); setEdited(null); setStages([]); setRequest({ name: event.target.value || undefined });
            }}>
              <option value="">模型默认初值</option>{info.keyframes.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
            {stages.length > 0 && <span className="mt-1 block text-[11px] text-muted-foreground">切换初始姿态会改用该姿态的恒定控制。</span>}
          </label>}
          <fieldset disabled={busy || !pose} className="min-w-0 space-y-4">
            <div className="grid grid-cols-[minmax(6rem,34%)_minmax(0,1fr)] gap-3">
            <label className="block"><span className="field-label">运行时长（s）</span>
              <Input aria-label="运行时长（s）" className="mono" type="number" step="any" min={0} max={maxDuration} value={duration}
                onChange={(event) => { markEdited(); setDuration(event.target.value); }} />
            </label>
            <label className="block min-w-0"><span className="field-label">观察点</span>
              <select className={selectStyle} aria-label="观察点" value={pointId} onChange={(event) => { markEdited(); setPointId(event.target.value); }}>
                {info.points.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.kind === "site" ? "标记点" : "刚体"}</option>)}
              </select>
            </label>
            </div>
            {(stages.length > 0 || referenceId) && <label className="block"><span className="field-label">参考点</span>
              <select className={selectStyle} aria-label="参考点" value={referenceId} onChange={(event) => { markEdited(); setReferenceId(event.target.value); }}>
                <option value="">不作对照</option>{info.points.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.kind === "site" ? "标记点" : "刚体"}</option>)}
              </select>
            </label>}
            {info.actuators.length || stages.length ? <ImportedControlEditor actuators={info.actuators} values={controls} stages={stages} duration={duration}
              onValues={(values) => { markEdited(); setEdited(values); }} onStages={(next) => { markEdited(); setStages(next); }} /> :
              <p className="border-t pt-3 text-xs leading-5 text-muted-foreground">
              {info.joints.length ? "模型没有执行器，使用重力、接触和关节约束运行。" : "模型为固定几何，运行可核对各时刻的世界坐标。"}
            </p>}
          </fieldset>
          <p className="text-xs text-muted-foreground">重力 {info.gravity.map(numberText).join("，")} m/s²</p>
        </div>
      </form>
    </div>

    {sample && info.joints.length > 0 && <section className="surface min-w-0 space-y-3 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-semibold"><Activity className="size-4 text-primary" />关节状态</h4>
        <span className="text-xs text-muted-foreground">{samples.length ? `采样时刻 ${numberText(sample.timeS)} s · 共 ${samples.length} 点${staleRun ? "（上次运行）" : ""}` : "当前显示初始状态"}</span>
      </header>
      {samples.length > 0 && <ImportedStateTrace info={info} samples={samples} sample={sample} onSeek={seek} />}
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer py-1">关节类型与范围（{info.joints.length}）</summary>
        <ul className="mt-2 space-y-1">{info.joints.map((joint, i) => <li key={i} className="break-all">
          {joint.name} · {jointLabels[joint.kind]}{joint.range && ` · ${joint.range.map(numberText).join(" 至 ")} ${joint.kind === "slide" ? "m" : "rad"}`}
        </li>)}</ul>
      </details>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <StateList label="位置" channels={info.positions} values={sample.qpos} />
        <StateList label="速度" channels={info.velocities} values={sample.qvel} />
      </div>
    </section>}
  </section>;
}

export default function ImportedPhysicsWorkbench({ bundle, onReady, initialSettings, preferredKeyframe, createInitialSettings, onRun }: Props) {
  const [{ attempt, reset }, setRequest] = useState<{ attempt: number; reset?: { bundle: ModelBundle; keyframe?: string; settings?: ImportedRunSettings } }>({ attempt: 0 });
  const [load, setLoad] = useState<LoadingResult | null>(null);
  const ready = useRef(onReady);
  useEffect(() => { ready.current = onReady; }, [onReady]);
  useEffect(() => {
    const controller = new AbortController();
    let runtime: ImportedPhysics | undefined;
    ready.current?.(false);
    loadImportedPhysics(bundle, controller.signal).then((engine) => {
      if (controller.signal.aborted) { engine.dispose(); return; }
      runtime = engine;
      setLoad({ bundle, attempt, signal: controller.signal, engine });
      ready.current?.(true);
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setLoad({ bundle, attempt, signal: controller.signal, error: cause instanceof Error ? cause.message : "编译器未能读取该模型。" });
      ready.current?.(false);
    });
    return () => { controller.abort(); runtime?.dispose(); };
  }, [bundle, attempt]);
  const result = load?.bundle === bundle && load.attempt === attempt && !load.signal.aborted ? load : undefined;
  const retry = (defaults?: typeof reset) => setRequest((previous) => ({ attempt: previous.attempt + 1, reset: defaults }));
  if (result?.engine) return <RuntimePanel engine={result.engine} reload={(keyframe, settings) => retry({ bundle, keyframe, settings })}
    initialSettings={reset?.bundle === bundle ? reset.settings : initialSettings}
    createInitialSettings={reset?.bundle === bundle ? undefined : createInitialSettings}
    preferredKeyframe={reset?.bundle === bundle ? reset.keyframe : preferredKeyframe} onRun={onRun} />;
  if (result?.error) return <div className="surface space-y-3 p-4">
    <p role="alert" className="break-words text-sm text-destructive">模型编译失败。{result.error}</p>
    <Button size="sm" variant="outline" onClick={() => retry()}><RotateCcw />重新加载</Button>
  </div>;
  return <p role="status" className="surface flex items-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />正在编译模型和资源…</p>;
}
