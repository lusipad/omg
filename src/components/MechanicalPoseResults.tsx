import { useEffect, useId, useState } from "react";
import { AlertTriangle, Crosshair, Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import type { ResolvedMechanicalAssembly } from "@contracts/mechanical-assembly";
import { compileMechanicalModel, mechanicalJointName, MECHANICAL_OUTPUT_SITE } from "@contracts/mechanical-model";
import type { ImportedSample } from "@contracts/imported-physics";
import { loadImportedPhysics } from "@/lib/imported-physics";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import PhysicsScene from "./PhysicsScene";

type Props = { resolved: ResolvedMechanicalAssembly };
const format = (v: number) => String(Number(v.toFixed(4)));
const formatCoord = (v: number) => (Math.abs(v) < 0.0005 ? "0.00" : v.toFixed(2));

async function solvePoses(resolved: ResolvedMechanicalAssembly, signal: AbortSignal) {
  const engine = await loadImportedPhysics(compileMechanicalModel(resolved), signal);
  try {
    const { info } = engine;
    const output = info.points.findIndex((p) => p.kind === "site" && p.name === MECHANICAL_OUTPUT_SITE);
    if (output < 0) throw new Error("编译后的装配缺少所选的末端接口。");
    const frames: Pick<ImportedSample, "pointM" | "geomPoses" | "qpos">[] = [];
    for (const name of info.keyframes) {
      signal.throwIfAborted();
      const pose = await engine.previewKeyframe(name);
      frames.push({ pointM: pose.pointsM[output], geomPoses: pose.initial.geomPoses, qpos: pose.initial.qpos });
    }
    const last = frames[frames.length - 1];
    if (frames[0].qpos.every((v, i) => v === last.qpos[i])) frames.splice(0, frames.length - 1);
    const coordinates = new Map(info.positions.map((p, i) => [p.name, i]));
    const joints = resolved.nodes.flatMap(({ path, part }, i) => {
      const joint = part.joint;
      if (joint.type === "fixed") return [];
      const index = coordinates.get(mechanicalJointName(i));
      if (index === undefined) throw new Error(`编译后找不到“${path}”的关节输入。`);
      return [
        {
          path,
          index,
          type: joint.type,
          scale: joint.type === "hinge" ? 180 / Math.PI : 1000,
          unit: joint.unit,
          range: joint.range,
        },
      ];
    });
    return { frames, joints, geometry: info.geometry, output: resolved.output, partCount: resolved.nodes.length };
  } finally {
    engine.dispose();
  }
}

type Poses = Awaited<ReturnType<typeof solvePoses>>;

function jointLimitStatus(value: number, range: readonly [number, number]) {
  const span = Math.max(range[1] - range[0], 1e-6);
  const ratio = Math.min(1, Math.max(0, (value - range[0]) / span));
  const margin = Math.min(value - range[0], range[1] - value);
  if (margin <= span * 0.005) {
    return {
      ratio,
      label: "到达限位",
      tone: "border-amber-400/40 bg-amber-500/15 text-amber-200",
      dot: "bg-amber-400",
    };
  }
  if (margin <= span * 0.08) {
    return {
      ratio,
      label: "接近限位",
      tone: "border-sky-400/35 bg-sky-500/12 text-sky-200",
      dot: "bg-sky-400",
    };
  }
  return {
    ratio,
    label: "行程内",
    tone: "border-emerald-400/30 bg-emerald-500/12 text-emerald-200",
    dot: "bg-emerald-400",
  };
}

function PoseReadout({ poses }: { poses: Poses }) {
  const { frames, joints, geometry, output, partCount } = poses;
  const last = frames.length - 1;
  const [index, setIndex] = useState(last);
  const [playing, setPlaying] = useState(false);
  const [jointPath, setJointPath] = useState(joints[0]?.path);
  const slider = useId();
  const joint = joints.find((j) => j.path === jointPath) ?? joints[0];
  const sample = frames[index];
  const start = frames[0];
  const goal = frames[last];
  const percent = last ? (index * 100) / last : 100;

  const dxMm = (sample.pointM[0] - start.pointM[0]) * 1000;
  const dyMm = (sample.pointM[1] - start.pointM[1]) * 1000;
  const dzMm = (sample.pointM[2] - start.pointM[2]) * 1000;
  const travelMm = Math.hypot(dxMm, dyMm, dzMm);

  function seek(next: number) {
    setPlaying(false);
    setIndex(Math.min(last, Math.max(0, next)));
  }

  useEffect(() => {
    if (!playing || index >= last) return;
    const timer = window.setTimeout(() => {
      setIndex(index + 1);
      if (index + 1 === last) setPlaying(false);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [playing, index, last]);

  const currentJointVal = joint ? sample.qpos[joint.index] * joint.scale : 0;
  const limitInfo = joint ? jointLimitStatus(currentJointVal, joint.range) : null;
  const unitSuffix = joint?.unit === "deg" ? "°" : "mm";

  return (
    <>
      {/* 播放与复位控制条 */}
      <div className="surface-inset flex flex-wrap items-center gap-x-3 gap-y-2.5 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant={playing ? "secondary" : "outline"}
            disabled={!last}
            onClick={() => {
              if (!playing && index === last) setIndex(0);
              setPlaying(!playing);
            }}
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {playing ? "暂停" : "回放姿态"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!last || (index === 0 && !playing)}
            onClick={() => seek(0)}
            title="回到起点位姿"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            复位起点
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!last || (index === last && !playing)}
            onClick={() => seek(last)}
            title="跳至目标位姿"
          >
            <SkipForward className="h-3.5 w-3.5" />
            目标位姿
          </Button>
        </div>

        <label htmlFor={slider} className="text-xs text-muted-foreground">
          位姿进度
        </label>
        <input
          id={slider}
          type="range"
          min={0}
          max={100}
          step="any"
          value={percent}
          disabled={!last}
          aria-valuetext={`${format(percent)}%`}
          className="order-last h-5 w-full min-w-0 accent-primary sm:order-none sm:flex-1"
          onChange={(e) => seek(Math.round((e.currentTarget.valueAsNumber * last) / 100))}
          onKeyDown={(e) => {
            if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
            e.preventDefault();
            seek(index + (e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 1));
          }}
        />
        <output htmlFor={slider} aria-label="当前位姿帧" className="mono ml-auto text-xs tabular-nums text-foreground">
          {index + 1} / {frames.length} 帧 · {format(percent)}%
        </output>
      </div>

      {/* 3D 运动学视口 + 结构化坐标与限位读数面板 */}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(17rem,1fr)]">
        <PhysicsScene
          geometry={geometry}
          sample={sample}
          trail={frames}
          title="机械装配三维运动学示意"
          pointName="末端"
          coordinateLabel="当前末端世界坐标"
          unit="mm"
        />

        <div className="surface-inset min-w-0 space-y-4 p-4">
          {/* 自由度与部件状态条 */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
              <Crosshair className="h-3.5 w-3.5 text-primary" />
              末端与关节读数
            </span>
            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              <span className="mono rounded border border-border/80 bg-card px-1.5 py-0.5 tabular-nums text-muted-foreground">
                {partCount} 部件
              </span>
              <span
                className={cn(
                  "mono inline-flex items-center gap-1 rounded border px-1.5 py-0.5 tabular-nums",
                  joints.length > 0
                    ? "border-primary/35 bg-primary/10 text-primary"
                    : "border-border/80 bg-card text-muted-foreground",
                )}
              >
                {joints.length > 0 ? `${joints.length} 自由度` : "0 自由度（固定）"}
              </span>
            </div>
          </div>

          {/* 目标末端世界坐标（保留语义 output + 三轴对齐表格） */}
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <h4 className="text-xs font-semibold text-foreground">目标末端世界坐标</h4>
              <span className="mono text-[10px] tabular-nums text-muted-foreground">
                当前位移 Δ {formatCoord(travelMm)} mm
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(["X", "Y", "Z"] as const).map((axis, axisIdx) => (
                <div key={axis} className="rounded-md border border-border/70 bg-card/70 px-2 py-1.5">
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                    <span>{axis}</span>
                    <span>mm</span>
                  </div>
                  <div className="mono mt-0.5 text-xs font-semibold tabular-nums text-foreground">
                    {formatCoord(goal.pointM[axisIdx] * 1000)}
                  </div>
                </div>
              ))}
            </div>

            <output aria-label="目标末端世界坐标" className="mono block break-words text-[11px] tabular-nums text-muted-foreground">
              X {format(goal.pointM[0] * 1000)} · Y {format(goal.pointM[1] * 1000)} · Z {format(goal.pointM[2] * 1000)} mm
            </output>
            <p className="break-all text-[11px] text-muted-foreground">
              输出接口：<span className="mono text-foreground/85">{output.path} / {output.mount}</span>
            </p>
          </div>

          {/* 观测关节 + 限位进度与状态 */}
          {joint && limitInfo ? (
            <div className="space-y-3 border-t border-border/70 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex min-w-0 flex-1 items-center gap-2 text-xs font-medium text-foreground">
                  <span className="shrink-0">观测关节</span>
                  <select
                    value={joint.path}
                    onChange={(event) => setJointPath(event.target.value)}
                    className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs outline-none focus:border-primary"
                  >
                    {joints.map((j) => (
                      <option key={j.path} value={j.path}>
                        {j.path} · {j.unit === "deg" ? "转动" : "移动"}
                      </option>
                    ))}
                  </select>
                </label>
                <span className={cn("inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[10px] font-medium", limitInfo.tone)}>
                  <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", limitInfo.dot)} />
                  {limitInfo.label}
                </span>
              </div>

              <dl className="grid grid-cols-3 gap-2 text-xs">
                {(
                  [
                    ["起点", start],
                    ["当前", sample],
                    ["目标", goal],
                  ] as const
                ).map(([label, pose]) => {
                  const value = pose.qpos[joint.index] * joint.scale;
                  return (
                    <div
                      key={label}
                      className={cn(
                        "rounded-md border px-2.5 py-2",
                        label === "当前" ? "border-primary/35 bg-primary/[0.08]" : "border-border/70 bg-card/60",
                      )}
                    >
                      <dt className="text-[10px] text-muted-foreground">{label}</dt>
                      <dd className="mono mt-1 break-words text-xs font-semibold tabular-nums text-foreground">
                        <output aria-label={`关节${label}读数`}>
                          {format(value)} {unitSuffix}
                        </output>
                      </dd>
                    </div>
                  );
                })}
              </dl>

              {/* 机械限位条 */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>机械限位</span>
                  <span className="mono tabular-nums">
                    [{format(joint.range[0])}, {format(joint.range[1])}] {unitSuffix}
                  </span>
                </div>
                <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary/80 transition-[width] duration-75"
                    style={{ width: `${(limitInfo.ratio * 100).toFixed(1)}%` }}
                  />
                </div>
              </div>
            </div>
          ) : (
            <p className="border-t border-border/70 pt-3 text-xs text-muted-foreground">
              所有部件均为固定连接，无活动自由度可回放。
            </p>
          )}

          {/* 图例说明 */}
          <div className="border-t border-border/70 pt-3 text-xs leading-5 text-muted-foreground">
            <p>连杆按安装点绘制，符号尺寸用于辨认接口与关节。回放进度表示从合法起点到目标输入的插值比例。</p>
            <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              {[
                ["接口", "#5bdeb0"],
                ["转动关节", "#faa853"],
                ["移动关节", "#63b8fa"],
              ].map(([label, color]) => (
                <span key={label} className="inline-flex items-center gap-1.5">
                  <i aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: color }} />
                  {label}
                </span>
              ))}
            </p>
          </div>
        </div>
      </div>
    </>
  );
}

export default function MechanicalPoseResults({ resolved }: Props) {
  const [outcome, setOutcome] = useState<(Props & ({ poses: Poses } | { error: string })) | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    solvePoses(resolved, controller.signal)
      .then((poses) => {
        if (!controller.signal.aborted) setOutcome({ resolved, poses });
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setOutcome({ resolved, error: cause instanceof Error ? cause.message : "无法计算装配位姿。" });
        }
      });
    return () => controller.abort();
  }, [resolved]);
  const shown = outcome?.resolved === resolved ? outcome : null;

  return (
    <section aria-label="机械装配位姿结果" className="surface min-w-0 space-y-4 p-4 sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h3 className="text-lg font-semibold">装配位姿</h3>
          <span className="mono rounded border border-border/80 bg-background/70 px-2 py-0.5 text-[10px] text-muted-foreground">
            MuJoCo 正运动学
          </span>
        </div>
        {shown && "poses" in shown && (
          <span className="mono text-xs tabular-nums text-muted-foreground">
            {shown.poses.frames.length} 关键帧 · {shown.poses.joints.length} 活动关节
          </span>
        )}
      </header>

      {!shown ? (
        <div role="status" className="space-y-3">
          <Skeleton className="h-11 w-full rounded-md" />
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(17rem,1fr)]">
            <Skeleton className="h-64 w-full rounded-lg opacity-80" />
            <Skeleton className="h-64 w-full rounded-lg opacity-65" />
          </div>
          <p className="text-xs text-muted-foreground">正在编译装配并计算关节位姿…</p>
        </div>
      ) : "error" in shown ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-destructive/35 bg-destructive/10 p-3.5 text-sm text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <p className="min-w-0 flex-1 break-words">{shown.error}</p>
        </div>
      ) : (
        <PoseReadout poses={shown.poses} />
      )}
    </section>
  );
}
