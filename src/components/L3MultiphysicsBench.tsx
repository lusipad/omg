import { useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Eye, Flame, Gauge, Play, RotateCcw, Thermometer, Wind, Zap } from "lucide-react";
import {
  DEFAULT_L3_PMSM_PARAMS,
  simulateL3PmsmServoDrive,
  type L3PmsmParams,
  type PmsmCommandProfileKind,
} from "@contracts/l3-pmsm-servodrive";
import {
  DEFAULT_L3_ROCKET_PARAMS,
  simulateL3RocketMission,
  type L3RocketParams,
} from "@contracts/l3-rocket-mission";
import { Button } from "@/components/ui/button";
import "./L3MultiphysicsBench.css";


export type L3BenchDomain = "pmsm" | "rocket";

export interface L3MultiphysicsBenchProps {
  initialDomain?: L3BenchDomain;
  onInspect3DCutaway: (domain: L3BenchDomain) => void;
  onSimulate3DMujoco: (domain: L3BenchDomain) => void;
}

interface ChartSeries {
  readonly label: string;
  readonly color: string;
  readonly values: readonly number[];
  readonly dashed?: boolean;
}

function MultiTraceChart({
  title, unit, times, cursorIdx, series, onSeek,
}: {
  title: string;
  unit: string;
  times: readonly number[];
  cursorIdx: number;
  series: readonly ChartSeries[];
  onSeek?: (fraction: number) => void;
}) {
  const draggingRef = useRef(false);
  let minV = Infinity;
  let maxV = -Infinity;
  for (const s of series) {
    for (const v of s.values) {
      minV = Math.min(v, minV);
      maxV = Math.max(v, maxV);
    }
  }
  if (!Number.isFinite(minV) || !Number.isFinite(maxV)) {
    minV = 0;
    maxV = 1;
  }
  const pad = maxV - minV < 1e-6 ? 1 : (maxV - minV) * 0.08;
  minV -= pad;
  maxV += pad;
  const n = Math.max(1, times.length - 1);
  const toY = (v: number) => (maxV - v) / (maxV - minV) * 200;
  const time = times[cursorIdx] ?? 0;
  const formatTick = (v: number) => Number(v.toPrecision(4)).toString();

  function seekFromPointer(el: HTMLDivElement, clientX: number) {
    if (!onSeek) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    onSeek(frac);
  }

  return (
    <figure className="trace-chart min-w-0" aria-label={title}>
      <figcaption className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{title} <span className="font-normal text-muted-foreground">({unit})</span></h3>
        <span className="mono text-[13px] font-semibold text-primary tabular-nums">{time.toFixed(3)} s</span>
      </figcaption>
      <div className="my-3 flex flex-wrap gap-x-5 gap-y-1 text-xs">
        {series.map((s) => (
          <span key={s.label} className="inline-flex items-center gap-2">
            <span className="inline-block w-4 border-t-2" style={{ borderColor: s.color, borderStyle: s.dashed ? "dashed" : "solid" }} />
            <span className="text-muted-foreground">{s.label}</span>
            <span className="mono font-medium tabular-nums">{Number(s.values[cursorIdx]?.toFixed(3))}</span>
          </span>
        ))}
      </div>
      <div
        className={`trace-chart__plot ${onSeek ? "trace-chart__plot--interactive" : ""}`}
        tabIndex={onSeek ? 0 : undefined}
        role={onSeek ? "slider" : undefined}
        aria-label={onSeek ? `${title}多物理场时间游标，支持按住拖拽与方向键微调` : undefined}
        aria-valuemin={onSeek ? 0 : undefined}
        aria-valuemax={onSeek ? n : undefined}
        aria-valuenow={onSeek ? cursorIdx : undefined}
        aria-valuetext={onSeek ? `${time.toFixed(3)} 秒` : undefined}
        onPointerDown={
          onSeek
            ? (e) => {
                if (e.button !== 0) return;
                draggingRef.current = true;
                e.currentTarget.setPointerCapture?.(e.pointerId);
                seekFromPointer(e.currentTarget, e.clientX);
              }
            : undefined
        }
        onPointerMove={
          onSeek
            ? (e) => {
                if (!draggingRef.current) return;
                seekFromPointer(e.currentTarget, e.clientX);
              }
            : undefined
        }
        onPointerUp={
          onSeek
            ? (e) => {
                draggingRef.current = false;
                if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }
            : undefined
        }
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        onKeyDown={
          onSeek
            ? (e) => {
                const stepSize = e.shiftKey ? 10 : 1;
                if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
                  e.preventDefault();
                  onSeek(Math.max(0, cursorIdx - stepSize) / n);
                } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
                  e.preventDefault();
                  onSeek(Math.min(n, cursorIdx + stepSize) / n);
                } else if (e.key === "Home") {
                  e.preventDefault();
                  onSeek(0);
                } else if (e.key === "End") {
                  e.preventDefault();
                  onSeek(1);
                }
              }
            : undefined
        }
      >
        {[0, 0.5, 1].map((fraction) => (
          <span className="trace-chart__tick mono" key={fraction} style={{ top: `${fraction * 100}%` }}>
            {formatTick(maxV - (maxV - minV) * fraction)}
          </span>
        ))}
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
          {minV < 0 && maxV > 0 && (
            <line x1={0} y1={toY(0)} x2={1000} y2={toY(0)} stroke="#8594ab" strokeDasharray="4 3" />
          )}
          {series.map((s) => (
            <polyline key={s.label} fill="none" stroke={s.color}
              strokeWidth={2} vectorEffect="non-scaling-stroke" strokeDasharray={s.dashed ? "5 4" : undefined}
              points={s.values.map((v, i) => `${(i / n * 1000).toFixed(1)},${toY(v).toFixed(1)}`).join(" ")} />
          ))}
        </svg>
        <div className="trace-chart__cursor" style={{ left: `${cursorIdx / n * 100}%` }}>
          {series.map((s) => <i key={s.label} style={{ top: `${toY(s.values[cursorIdx]) / 2}%`, background: s.color }} />)}
        </div>
      </div>
      <div className="trace-chart__time mono">
        <span>0 s</span>
        <span>{((times.at(-1) ?? 0) / 2).toFixed(2)} s</span>
        <span>{(times.at(-1) ?? 0).toFixed(2)} s</span>
      </div>
    </figure>
  );
}

const PMSM_PROFILE_LABELS: Record<PmsmCommandProfileKind, string> = {
  high_speed_step: "高速定位阶跃",
  circle_reversal: "正弦换向",
  low_speed_creep: "微进给 · 1.8 mm/s",
  heavy_overload_s3: "S3 往复重载",
};

const views = {
  position: { title: "位置", unit: "mm" },
  error: { title: "传动误差", unit: "μm" },
  current: { title: "电流", unit: "A" },
  modulation: { title: "调制比", unit: "%" },
  temperature: { title: "温度", unit: "°C" },
};

type ServoView = keyof typeof views;

const presets: { name: string; view: ServoView; params: L3PmsmParams }[] = [
  { name: "低压限速", view: "modulation", params: { ...DEFAULT_L3_PMSM_PARAMS, dcBusVoltageV: 175, enableFluxWeakening: false } },
  { name: "低压弱磁", view: "current", params: { ...DEFAULT_L3_PMSM_PARAMS, dcBusVoltageV: 175, enableFluxWeakening: true } },
  { name: "换向背隙", view: "error", params: { ...DEFAULT_L3_PMSM_PARAMS, profile: "circle_reversal", durationS: 1, backlashHalfUm: 28 } },
  { name: "S3 重载温升", view: "temperature", params: { ...DEFAULT_L3_PMSM_PARAMS, profile: "heavy_overload_s3",
    durationS: 1.8, currentLimitA: 12.5, externalLoadForceN: 240, initialTempC: 55, thermalTimeAccel: 420 } },
];

const sliders = [
  { key: "dcBusVoltageV", label: "直流母线电压", unit: "V", min: 48, max: 540, step: 1 },
  { key: "currentLimitA", label: "相电流限幅", unit: "A", min: 3, max: 16, step: 0.1 },
  { key: "backlashHalfUm", label: "丝杠半背隙", unit: "μm", min: 0, max: 50, step: 1 },
  { key: "staticFrictionN", label: "导轨静摩擦力", unit: "N", min: 5, max: 120, step: 1 },
  { key: "externalLoadForceN", label: "轴向外部阻力", unit: "N", min: 0, max: 360, step: 10 },
  { key: "coggingTorqueNm", label: "齿槽转矩幅值", unit: "N·m", min: 0, max: 0.12, step: 0.004 },
] as const;

const focusByProfile: Record<PmsmCommandProfileKind, { parameter: typeof sliders[number]["key"]; view: ServoView }> = {
  high_speed_step: { parameter: "dcBusVoltageV", view: "modulation" },
  circle_reversal: { parameter: "backlashHalfUm", view: "error" },
  low_speed_creep: { parameter: "staticFrictionN", view: "position" },
  heavy_overload_s3: { parameter: "externalLoadForceN", view: "temperature" },
};


function tempToColor(tempC: number): string {
  const ratio = Math.max(0, Math.min(1, (tempC - 25) / 125));
  const r = Math.round(180 + 75 * ratio);
  const g = Math.round(135 - 95 * ratio);
  const b = Math.round(45 - 30 * ratio);
  return `rgb(${r}, ${g}, ${b})`;
}

export default function L3MultiphysicsBench({
  initialDomain = "pmsm",
  onInspect3DCutaway,
  onSimulate3DMujoco,
}: L3MultiphysicsBenchProps) {
  const [domain, setDomain] = useState<L3BenchDomain>(initialDomain);
  const [pmsmParams, setPmsmParams] = useState<L3PmsmParams>(DEFAULT_L3_PMSM_PARAMS);
  const [rocketParams, setRocketParams] = useState<L3RocketParams>(DEFAULT_L3_ROCKET_PARAMS);
  const [cursorFrac, setCursorFrac] = useState(0.65);
  const [view, setView] = useState<ServoView>(focusByProfile[DEFAULT_L3_PMSM_PARAMS.profile].view);


  const pmsmResult = useMemo(() => simulateL3PmsmServoDrive(pmsmParams), [pmsmParams]);
  const rocketResult = useMemo(() => simulateL3RocketMission(rocketParams), [rocketParams]);
  const pmsmModified = JSON.stringify(pmsmParams) !== JSON.stringify(DEFAULT_L3_PMSM_PARAMS);
  const rocketModified = JSON.stringify(rocketParams) !== JSON.stringify(DEFAULT_L3_ROCKET_PARAMS);
  const pmsmPeakErrFrac = useMemo(() => {
    const list = pmsmResult.samples;
    if (list.length < 2) return 0;
    let best = 0;
    let maxErr = -1;
    for (let i = 0; i < list.length; i++) {
      const e = Math.abs(list[i].transmissionErrorUm);
      if (e > maxErr) {
        maxErr = e;
        best = i;
      }
    }
    return best / (list.length - 1);
  }, [pmsmResult.samples]);
  const rocketEndS = Math.max(1, rocketResult.samples.at(-1)?.timeS ?? 1);

  const pmsmIdx = Math.min(
    pmsmResult.samples.length - 1,
    Math.max(0, Math.round(cursorFrac * (pmsmResult.samples.length - 1))),
  );
  const rocketIdx = Math.min(
    rocketResult.samples.length - 1,
    Math.max(0, Math.round(cursorFrac * (rocketResult.samples.length - 1))),
  );

  const curPmsm = pmsmResult.samples[pmsmIdx] ?? pmsmResult.samples[0]!;
  const curRocket = rocketResult.samples[rocketIdx] ?? rocketResult.samples[0]!;
  const { samples, summary } = pmsmResult;
  const selected = focusByProfile[pmsmParams.profile].parameter;
  const traces: Record<ServoView, () => ChartSeries[]> = {
    position: () => [
      { label: "指令", color: "#b5c6da", values: samples.map(s => s.commandPosMm), dashed: true },
      { label: "滑台", color: "#ff8247", values: samples.map(s => s.loadActualPosMm) },
    ],
    error: () => [{ label: "滑台与电机折算位置差", color: "#ff9359", values: samples.map(s => s.transmissionErrorUm) }],
    current: () => [
      { label: "转矩电流 i_q", color: "#7dd3fc", values: samples.map(s => s.iqA) },
      { label: "弱磁电流 i_d", color: "#ffa472", values: samples.map(s => s.idA), dashed: true },
    ],
    modulation: () => [{ label: "SVPWM", color: "#7dd3fc", values: samples.map(s => s.voltageModulationRatio * 100) }],
    temperature: () => [
      { label: "铜绕组", color: "#ff8247", values: samples.map(s => s.windingTempC) },
      { label: "定子铁芯", color: "#a0adbf", values: samples.map(s => s.statorTempC) },
      { label: "转子磁钢", color: "#7dd3fc", values: samples.map(s => s.magnetTempC), dashed: true },
    ],
  };

  function slider({ key, label, unit, min, max, step }: typeof sliders[number]) {
    return (
      <label key={key} className="block">
        <span className="flex items-baseline justify-between gap-2">
          {label}
          <span className="mono text-sm font-semibold text-primary">{key === "backlashHalfUm" ? "±" : ""}{pmsmParams[key]} {unit}</span>
        </span>
        <input type="range" min={min} max={max} step={step} aria-label={label} aria-valuetext={`${pmsmParams[key]} ${unit}`}
          className="block h-7 w-full cursor-pointer" value={pmsmParams[key]}
          onChange={e => setPmsmParams({ ...pmsmParams, [key]: e.currentTarget.valueAsNumber })} />
      </label>
    );
  }

  return (
    <div className="coupled-bench flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 rounded-lg border bg-card p-1" role="tablist" aria-label="多物理场模型">
          <Button size="sm" role="tab" aria-selected={domain === "pmsm"} variant={domain === "pmsm" ? "default" : "ghost"}
            className="gap-1.5 text-xs" onClick={() => setDomain("pmsm")}>
            <Zap className="size-3.5" /> 伺服与丝杠
          </Button>
          <Button size="sm" role="tab" aria-selected={domain === "rocket"} variant={domain === "rocket" ? "default" : "ghost"}
            className="gap-1.5 text-xs" onClick={() => setDomain("rocket")}>
            <Flame className="size-3.5" /> 火箭任务
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" className="text-xs" onClick={() => onInspect3DCutaway(domain)}>
            <Eye className="size-3.5" /> 查看三维结构
          </Button>
          <Button size="sm" variant="outline" className="text-xs" onClick={() => onSimulate3DMujoco(domain)}>
            <Play className="size-3.5" /> 刚体仿真
          </Button>
        </div>
      </header>

      {domain === "pmsm" ? (
        <div className="servo-analysis">
          <aside className="surface servo-analysis__controls">
            <div className="servo-analysis__key">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-base font-semibold">伺服工况</h2>
                <button type="button" className="inline-flex min-h-8 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => { setPmsmParams(DEFAULT_L3_PMSM_PARAMS); setView(focusByProfile[DEFAULT_L3_PMSM_PARAMS.profile].view); }}>
                  <RotateCcw size={14} /> 复位
                </button>
              </div>
              <select aria-label="伺服指令轨迹工况" className="mb-3 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                value={pmsmParams.profile}
                onChange={(e) => {
                  const profile = e.currentTarget.value as PmsmCommandProfileKind;
                  setPmsmParams({ ...pmsmParams, profile });
                  setView(focusByProfile[profile].view);
                }}>
                {Object.entries(PMSM_PROFILE_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
              {sliders.filter(s => s.key === selected).map(slider)}
              <p className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>调节后实时重算，仅作用于本页。</span>
                {pmsmModified && <span className="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">参数已调整</span>}
              </p>
            </div>
            <div className="servo-analysis__more">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-semibold">预设工况</h3>
                <span className="text-xs text-muted-foreground">选用会替换参数</span>
              </div>
              <div className="mb-5 grid grid-cols-2 gap-2">
                {presets.map(preset => {
                  const active = JSON.stringify(preset.params) === JSON.stringify(pmsmParams);
                  return <Button key={preset.name} size="sm" variant="outline"
                    className="h-9 px-1 text-xs aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
                    aria-pressed={active}
                    onClick={() => { setPmsmParams(preset.params); setView(preset.view); }}>
                    {preset.name}
                  </Button>;
                })}
              </div>
              <label className="mb-4 flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-md border px-3">
                弱磁扩速
                <input type="checkbox" className="size-4 accent-primary" checked={pmsmParams.enableFluxWeakening}
                  onChange={e => setPmsmParams({ ...pmsmParams, enableFluxWeakening: e.currentTarget.checked })} />
              </label>
              <div className="space-y-2.5">{sliders.filter(s => s.key !== selected).map(slider)}</div>
            </div>
          </aside>

          <div className="servo-analysis__data">
            <section className="surface servo-analysis__chart">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">仿真响应</h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setCursorFrac(0)}>起点</Button>
                  <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setCursorFrac(pmsmPeakErrFrac)}>峰值误差</Button>
                  <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setCursorFrac(1)}>终点</Button>
                  <span className="text-xs text-muted-foreground">拖拽曲线或方向键 (Shift+←/→ 快进)</span>
                </div>
              </div>
              <div role="group" aria-label="选择观察量" className="servo-analysis__views">
                {(Object.keys(views) as ServoView[]).map(key => (
                  <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>{views[key].title}</button>
                ))}
              </div>
              <MultiTraceChart title={views[view].title} unit={views[view].unit} times={samples.map(s => s.timeS)} cursorIdx={pmsmIdx}
                series={traces[view]()} onSeek={setCursorFrac} />
              <dl className="servo-analysis__values">
                <div><dt>峰值转速</dt><dd>{summary.peakSpeedRpm} rpm</dd></div>
                <div><dt>最大传动误差</dt><dd>{summary.maxTransmissionErrorUm} μm</dd></div>
                <div><dt>绕组终温</dt><dd>{summary.finalWindingTempC} °C</dd></div>
              </dl>
              <div className="flex flex-wrap items-baseline justify-between gap-1 text-xs text-muted-foreground">
                <span>热模型时间倍率 ×{pmsmParams.thermalTimeAccel}</span>
                <span className={summary.voltageSaturated ? "text-amber-300" : ""}>
                  {summary.voltageSaturated ? "电压饱和" : "峰值调制比"} {summary.maxVoltageModulationPct}%
                </span>
                {summary.irreversibleDemagRisk && <span role="status" className="inline-flex items-center gap-1 text-rose-300">
                  <AlertTriangle size={14} /> 模型提示磁钢退磁风险
                </span>}
              </div>
            </section>

            {/* Interactive Scrubbed Cross-Section Anatomy + Nut Backlash Magnifier */}
            <div className="surface servo-analysis__anatomy">
              <div className="flex min-w-0 flex-col items-center justify-center">
                <div className="mb-1 flex w-full flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-foreground">电机剖面 · 10 极 12 槽</span>
                  <span className="mono text-[10px] text-muted-foreground">t = {curPmsm.timeS.toFixed(3)} s</span>
                </div>
                <svg viewBox="-70 -70 140 140" className="size-32" aria-label="电机定转子示意" role="img">
                  {/* Finned Aluminum Outer Frame */}
                  <circle cx={0} cy={0} r={62} fill="#212731" stroke="#475569" strokeWidth={2} />
                  {/* Laminated Silicon Steel Stator Core */}
                  <circle cx={0} cy={0} r={53} fill="#334155" stroke="#64748b" strokeWidth={1.2} />
                  {/* 12 Concentrated Copper Coils colored by live T_w */}
                  {Array.from({ length: 12 }, (_, idx) => {
                    const ang = (idx * Math.PI) / 6;
                    const cx = 41 * Math.cos(ang);
                    const cy = 41 * Math.sin(ang);
                    return (
                      <circle
                        key={idx}
                        cx={cx}
                        cy={cy}
                        r={6.5}
                        fill={tempToColor(curPmsm.windingTempC)}
                        stroke="#fde68a"
                        strokeWidth={0.7}
                      />
                    );
                  })}
                  {/* Airgap */}
                  <circle cx={0} cy={0} r={31} fill="#0b0d10" />
                  {/* Rotating Rotor Iron + 10 NdFeB Magnet Poles */}
                  <g transform={`rotate(${((curPmsm.motorEquivPosMm / Math.max(1, pmsmParams.screwLeadMm)) * 360) % 360})`}>
                    <circle cx={0} cy={0} r={24} fill="#475569" stroke="#94a3b8" strokeWidth={1} />
                    {Array.from({ length: 10 }, (_, k) => {
                      const deg = k * 36;
                      return (
                        <rect
                          key={k}
                          x={-4}
                          y={-28.5}
                          width={8}
                          height={4.5}
                          rx={1}
                          transform={`rotate(${deg})`}
                          fill={k % 2 === 0 ? "#ef4444" : "#38bdf8"}
                        />
                      );
                    })}
                    <circle cx={0} cy={0} r={9} fill="#cbd5e1" />
                  </g>
                </svg>
                <div className="mt-1 flex w-full flex-wrap justify-center gap-x-3 text-[11px] text-muted-foreground">
                  <span>绕组 {curPmsm.windingTempC}°C</span>
                  <span>Rₛ {curPmsm.activeResistanceOhm} Ω</span>
                  <span>ψₘ {curPmsm.activeFluxWb} Wb</span>
                </div>
              </div>

              <div className="flex min-w-0 flex-col justify-between gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-foreground">
                    <Thermometer className="size-3.5 text-primary" />
                    丝杠传力示意
                  </span>
                  <span className="mono text-[11px] text-sky-300">
                    轴向力 {curPmsm.screwAxialForceN} N · 传动误差 {curPmsm.transmissionErrorUm} μm
                  </span>
                </div>

                {/* Magnified Nut-Flank Backlash Visualization */}
                <svg viewBox="0 0 420 72" className="h-auto max-h-24 w-full" role="img" aria-label="丝杠传力示意">
                  <rect x={8} y={28} width={404} height={16} fill="#334155" rx={3} />
                  {/* Left & Right Nut Flanks */}
                  <rect x={150} y={10} width={16} height={52} fill="#ca8a04" rx={2} />
                  <rect x={254} y={10} width={16} height={52} fill="#ca8a04" rx={2} />
                  <text x={210} y={14} textAnchor="middle" fill="#94a3b8" fontSize={9}>
                    背隙 ±{pmsmParams.backlashHalfUm} μm
                  </text>
                  {/* Ball / Thread Tooth shifted by normalized delta */}
                  {(() => {
                    const normShift =
                      pmsmParams.backlashHalfUm > 0
                        ? Math.max(-1.25, Math.min(1.25, -curPmsm.transmissionErrorUm / pmsmParams.backlashHalfUm))
                        : Math.max(-1.25, Math.min(1.25, -curPmsm.transmissionErrorUm / 12));
                    const ballX = 210 + normShift * 34;
                    const inDeadzone = Math.abs(curPmsm.screwAxialForceN) < 0.5 && pmsmParams.backlashHalfUm > 0;
                    return (
                      <g>
                        <circle
                          cx={ballX}
                          cy={36}
                          r={13}
                          fill={inDeadzone ? "#f43f5e" : "#10b981"}
                          stroke="#f8fafc"
                          strokeWidth={1.2}
                        />
                        <text x={210} y={67} textAnchor="middle" fill={inDeadzone ? "#fda4af" : "#6ee7b7"} fontSize={13}>
                          {inDeadzone
                            ? "轴向力接近零"
                            : "滚珠接触"}
                        </text>
                      </g>
                    );
                  })()}
                </svg>

                <div className="mono flex flex-wrap justify-between gap-1 text-[11px] text-muted-foreground">
                  <span>半背隙 ±{pmsmParams.backlashHalfUm} μm</span>
                  <span>i_d {curPmsm.idA} A · i_q {curPmsm.iqA} A</span>
                </div>
              </div>
            </div>

            <details className="surface px-4 text-sm">
              <summary className="cursor-pointer py-4 font-medium">完整统计与模型范围</summary>
              <dl className="servo-analysis__values">
                <div><dt>峰值电流</dt><dd>{summary.peakPhaseCurrentA} A</dd></div>
                <div><dt>峰值转矩</dt><dd>{summary.peakEmTorqueNm} N·m</dd></div>
                <div><dt>换向突跳</dt><dd>{summary.reversalQuadrantGlitchUm} μm</dd></div>
                <div><dt>磁钢终温</dt><dd>{summary.finalMagnetTempC} °C</dd></div>
                <div><dt>铜阻变化</dt><dd>{summary.copperResistanceRisePct}%</dd></div>
                <div><dt>磁链衰减</dt><dd>{summary.magnetFluxDeratingPct}%</dd></div>
              </dl>
              <p className="pb-4 text-xs leading-6 text-muted-foreground">本页采用独立伺服与丝杠模型。传动误差为滑台位置减去电机折算位置。温升受热时间倍率影响，三维模型配置独立，以上读数均为仿真值。</p>
            </details>
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto lg:grid-cols-[19rem_minmax(0,1fr)] lg:overflow-hidden max-lg:[&>*]:overflow-visible">
          {/* LEFT: Rocket Parameter & Mission Controls */}
          <aside className="surface flex flex-col gap-3 overflow-y-auto p-3 text-xs">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">典型航天飞行物理对比实验</span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={() => setRocketParams(DEFAULT_L3_ROCKET_PARAMS)}
                >
                  <RotateCcw className="size-3" /> 复位
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-auto py-1.5 text-[11px]"
                  onClick={() => setRocketParams(DEFAULT_L3_ROCKET_PARAMS)}
                >
                  标准入轨+一级回收
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-auto py-1.5 text-[11px]"
                  onClick={() =>
                    setRocketParams({
                      ...DEFAULT_L3_ROCKET_PARAMS,
                      baffleDampingRatio: 0.004,
                      jetStreamWindMS: 62,
                    })
                  }
                >
                  拆防晃挡板+急流风切
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-auto py-1.5 text-[11px]"
                  onClick={() =>
                    setRocketParams({
                      ...DEFAULT_L3_ROCKET_PARAMS,
                      enableMaxQThrottle: false,
                    })
                  }
                >
                  关闭 Max-Q 节流桶
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-auto py-1.5 text-[11px]"
                  onClick={() =>
                    setRocketParams({
                      ...DEFAULT_L3_ROCKET_PARAMS,
                      stage1ExpansionRatio: 46,
                    })
                  }
                >
                  过大喷管海平面分离
                </Button>
              </div>
            </div>

            <div className="space-y-2 border-t pt-2.5">
              <label className="flex items-center justify-between gap-2 rounded border bg-background/50 px-2.5 py-1.5">
                <span>跨声速 Max-Q 自动推力节流桶</span>
                <input
                  type="checkbox"
                  checked={rocketParams.enableMaxQThrottle}
                  onChange={(e) => setRocketParams((prev) => ({ ...prev, enableMaxQThrottle: e.target.checked }))}
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">贮箱防晃挡板阻尼比 ζ_baffle</span>
                  <span className="mono font-medium">{rocketParams.baffleDampingRatio.toFixed(3)}</span>
                </div>
                <input
                  type="range"
                  min={0.003}
                  max={0.12}
                  step={0.003}
                  className="w-full accent-primary"
                  value={rocketParams.baffleDampingRatio}
                  onChange={(e) => setRocketParams((prev) => ({ ...prev, baffleDampingRatio: Number(e.target.value) }))}
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">12 km 对流层顶急流风切变</span>
                  <span className="mono font-medium">{rocketParams.jetStreamWindMS} m/s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={85}
                  step={2}
                  className="w-full accent-primary"
                  value={rocketParams.jetStreamWindMS}
                  onChange={(e) => setRocketParams((prev) => ({ ...prev, jetStreamWindMS: Number(e.target.value) }))}
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">一级喷管面积膨胀比 ε_1 = A_e/A_t</span>
                  <span className="mono font-medium">{rocketParams.stage1ExpansionRatio}</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={55}
                  step={1}
                  className="w-full accent-primary"
                  value={rocketParams.stage1ExpansionRatio}
                  onChange={(e) => setRocketParams((prev) => ({ ...prev, stage1ExpansionRatio: Number(e.target.value) }))}
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">一级回收预留推进剂比例</span>
                  <span className="mono font-medium">{(rocketParams.recoveryReserveFraction * 100).toFixed(1)}%</span>
                </div>
                <input
                  type="range"
                  min={0.04}
                  max={0.15}
                  step={0.005}
                  className="w-full accent-primary"
                  value={rocketParams.recoveryReserveFraction}
                  onChange={(e) =>
                    setRocketParams((prev) => ({ ...prev, recoveryReserveFraction: Number(e.target.value) }))
                  }
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">入轨有效载荷质量</span>
                  <span className="mono font-medium">{(rocketParams.payloadMassKg / 1000).toFixed(1)} t</span>
                </div>
                <input
                  type="range"
                  min={2000}
                  max={22000}
                  step={500}
                  className="w-full accent-primary"
                  value={rocketParams.payloadMassKg}
                  onChange={(e) => setRocketParams((prev) => ({ ...prev, payloadMassKg: Number(e.target.value) }))}
                />
              </label>
            </div>

            <div className="rounded border border-primary/25 bg-primary/[0.06] p-2.5 text-[11px] leading-relaxed text-muted-foreground">
              <div className="mb-1 font-semibold text-foreground">真实火箭绝不是刚体恒力质点：</div>
              起飞后超过 <strong>88% 总质量</strong>以每秒近 2.7 吨速率喷出，质心与晃动频率剧烈漂移；海平面大气背压压制喷管膨胀，而若在海平面强行使用真空大面积比喷管（<span className="mono">P_e/P_a &lt; 0.35</span>），激波将侵入喷管内壁引发危险侧向载荷！
            </div>
          </aside>

          {/* RIGHT: Rocket Dual-Vehicle Trajectory, Tank Slosh Cutaway & Telemetry */}
          <div className="flex min-h-0 flex-col gap-2.5 overflow-y-auto pr-0.5">
            {/* Summary KPI Strip */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
              <div className="surface p-2.5">
                <div className="text-[10px] text-muted-foreground">Max-Q 峰值动压</div>
                <div className="mono mt-0.5 text-sm font-semibold text-foreground">
                  {rocketResult.summary.maxDynamicPressureKPa} kPa
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">
                  t={rocketResult.summary.maxQTimeS}s · h={rocketResult.summary.maxQAltitudeKm}km
                </div>
              </div>

              <div className="surface p-2.5">
                <div className="text-[10px] text-muted-foreground">海平面 → 真空比冲 Isp</div>
                <div className="mono mt-0.5 text-sm font-semibold text-foreground">
                  {rocketResult.summary.seaLevelIspS} → {rocketResult.summary.stage2VacIspS} s
                </div>
                <div className="mt-0.5 text-[10px]">
                  {rocketResult.summary.nozzleFlowSeparationRisk ? (
                    <span className="inline-flex items-center gap-0.5 text-rose-400">
                      <AlertTriangle className="size-3" /> Summerfield 喷管分离告警
                    </span>
                  ) : (
                    <span className="text-emerald-300">一级高空峰值 {rocketResult.summary.stage1PeakIspS} s</span>
                  )}
                </div>
              </div>

              <div className="surface p-2.5">
                <div className="text-[10px] text-muted-foreground">MECO 一二级分离点</div>
                <div className="mono mt-0.5 text-sm font-semibold text-foreground">
                  {rocketResult.summary.mecoAltitudeKm} km · {rocketResult.summary.mecoSpeedMS} m/s
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">
                  T+{rocketResult.summary.mecoTimeS}s · 抛罩 T+{rocketResult.summary.fairingJettisonTimeS ?? "--"}s
                </div>
              </div>

              <div className="surface p-2.5">
                <div className="text-[10px] text-muted-foreground">二级入轨高度 / 速度</div>
                <div className="mono mt-0.5 text-sm font-semibold text-sky-300">
                  {rocketResult.summary.finalStage2AltitudeKm} km · {rocketResult.summary.finalStage2SpeedMS} m/s
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">MVac (ε=165) 真空推进</div>
              </div>

              <div className="surface p-2.5">
                <div className="text-[10px] text-muted-foreground">液氧最大晃动 / TVC 摆角</div>
                <div className="mono mt-0.5 text-sm font-semibold text-amber-300">
                  {rocketResult.summary.peakSloshAmplitudeMm} mm · {rocketResult.summary.peakTvcGimbalDeg}°
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">Qα 峰值 {rocketResult.summary.maxQAlphaKPaDeg} kPa·°</div>
              </div>

              <div className="surface p-2.5">
                <div className="text-[10px] text-muted-foreground">一级助推器回收结局</div>
                <div className="mono mt-0.5 text-sm font-semibold text-foreground">
                  {rocketResult.summary.boosterLandingStatus === "soft_landed" ? (
                    <span className="inline-flex items-center gap-1 text-emerald-300">
                      <CheckCircle2 className="size-3.5" /> 软着陆 ({rocketResult.summary.boosterTouchdownSpeedMS} m/s)
                    </span>
                  ) : rocketResult.summary.boosterLandingStatus === "hard_landing" ? (
                    <span className="text-rose-400">硬着陆损毁 ({rocketResult.summary.boosterTouchdownSpeedMS} m/s)</span>
                  ) : (
                    <span className="text-amber-300">再入下降中</span>
                  )}
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">
                  余油 {rocketResult.summary.boosterRemainingPropKg} kg · 远地点 {rocketResult.summary.boosterApogeeKm} km
                </div>
              </div>
            </div>

            {/* Dual-Vehicle Flight Profile + Live Internal Tank Slosh Cutaway */}
            <div className="surface grid grid-cols-1 gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_15rem]">
              <div className="flex flex-col justify-between gap-2 rounded border bg-background/60 p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1.5 font-semibold text-foreground">
                    <Wind className="size-3.5 text-primary" />
                    双飞行器空间剖面图（二级入轨爬升轨 + 一级助推器再入点火与 Hover-Slam 回收轨）
                  </span>
                  <span className="mono text-[10px] text-sky-300">
                    T+{curRocket.timeS}s · {curRocket.phase} / 助推器: {curRocket.boosterPhase}
                  </span>
                </div>

                {(() => {
                  const maxX = Math.max(400, ...rocketResult.samples.map((s) => Math.max(s.downrangeKm, s.boosterDownrangeKm)));
                  const maxZ = Math.max(160, ...rocketResult.samples.map((s) => Math.max(s.altitudeKm, s.boosterAltitudeKm)));
                  const mapX = (km: number) => 38 + (km / maxX) * 445;
                  const mapY = (km: number) => 126 - (km / maxZ) * 110;
                  const upperPts = rocketResult.samples
                    .map((s) => `${mapX(s.downrangeKm).toFixed(1)},${mapY(s.altitudeKm).toFixed(1)}`)
                    .join(" ");
                  const boosterPts = rocketResult.samples
                    .map((s) => `${mapX(s.boosterDownrangeKm).toFixed(1)},${mapY(s.boosterAltitudeKm).toFixed(1)}`)
                    .join(" ");

                  return (
                    <svg viewBox="0 0 500 142" className="h-36 w-full">
                      <rect x={38} y={12} width={445} height={114} fill="rgba(10,18,24,0.65)" rx={4} />
                      {/* Karman line 100 km */}
                      <line
                        x1={38}
                        y1={mapY(100)}
                        x2={483}
                        y2={mapY(100)}
                        stroke="rgba(56,189,248,0.25)"
                        strokeDasharray="4 3"
                      />
                      <text x={42} y={mapY(100) - 3} fill="#38bdf8" fontSize={8.5}>
                        100 km 卡门线 (近真空边界)
                      </text>
                      {/* Booster Recovery Trajectory */}
                      <polyline fill="none" stroke="#f59e0b" strokeWidth={1.8} strokeDasharray="3 2" points={boosterPts} />
                      {/* Stage 2 Orbital Trajectory */}
                      <polyline fill="none" stroke="#10b981" strokeWidth={2} points={upperPts} />
                      {/* Current Markers */}
                      <circle cx={mapX(curRocket.boosterDownrangeKm)} cy={mapY(curRocket.boosterAltitudeKm)} r={4} fill="#f59e0b" />
                      <circle cx={mapX(curRocket.downrangeKm)} cy={mapY(curRocket.altitudeKm)} r={4.5} fill="#10b981" stroke="#fff" strokeWidth={1} />
                      <text x={38} y={138} fill="#94a3b8" fontSize={9}>
                        发射台 0 km
                      </text>
                      <text x={483} y={138} textAnchor="end" fill="#94a3b8" fontSize={9}>
                        水平航程 {maxX.toFixed(0)} km
                      </text>
                    </svg>
                  );
                })()}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-muted-foreground">
                    拖动时间轴或在下方任意曲线上拖拽刷选
                    {rocketModified && <span className="ml-2 rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">参数已调整</span>}
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[10px]" onClick={() => setCursorFrac(rocketResult.summary.maxQTimeS / rocketEndS)}>
                      Max-Q ({rocketResult.summary.maxQTimeS}s)
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[10px]" onClick={() => setCursorFrac(rocketResult.summary.mecoTimeS / rocketEndS)}>
                      MECO ({rocketResult.summary.mecoTimeS}s)
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[10px]" onClick={() => setCursorFrac(1)}>
                      终点
                    </Button>
                  </div>
                </div>
                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-muted-foreground">任务时间游标</span>
                    <span className="mono text-foreground">
                      全箭/二级质量 {curRocket.vehicleMassTon} t · 质心 X_cg = {curRocket.cgFromBaseM} m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.002}
                    aria-label="火箭任务时间游标"
                    className="w-full accent-primary"
                    value={cursorFrac}
                    onChange={(e) => setCursorFrac(Number(e.target.value))}
                  />
                </label>
              </div>

              {/* Live Internal Propellant Level & Slosh Wave Schematic */}
              <div className="flex flex-col items-center justify-between rounded border bg-background/60 p-2.5">
                <div className="flex w-full items-center justify-between text-[11px]">
                  <span className="flex items-center gap-1 font-medium text-foreground">
                    <Gauge className="size-3.5 text-primary" /> 贮箱液位与晃动剖面
                  </span>
                  <span className="mono text-[10px] text-amber-300">{curRocket.sloshDisplacementMm} mm</span>
                </div>

                <svg viewBox="-45 -80 90 165" className="h-40 w-28">
                  {/* Stage 2 Tank */}
                  <rect x={-16} y={-72} width={32} height={32} rx={3} fill="#1e293b" stroke="#94a3b8" strokeWidth={1.2} />
                  <rect
                    x={-14.5}
                    y={-41 - 29 * (curRocket.stage2PropPct / 100)}
                    width={29}
                    height={29 * (curRocket.stage2PropPct / 100)}
                    fill="rgba(56,189,248,0.65)"
                  />
                  {/* Stage 1 Tank */}
                  <rect x={-18} y={-34} width={36} height={92} rx={3} fill="#1e293b" stroke="#94a3b8" strokeWidth={1.3} />
                  {/* Sloshing LOX Fill */}
                  {(() => {
                    const h1 = 88 * (curRocket.stage1PropPct / 100);
                    const yTop = 56 - h1;
                    const waveTilt = Math.max(-7, Math.min(7, curRocket.sloshDisplacementMm * 0.08));
                    return (
                      <g>
                        <polygon
                          points={`-16.5,56 16.5,56 16.5,${(yTop - waveTilt).toFixed(1)} -16.5,${(yTop + waveTilt).toFixed(1)}`}
                          fill="rgba(16,185,129,0.62)"
                        />
                        {/* Ring Baffles */}
                        <line x1={-18} y1={-6} x2={-11} y2={-6} stroke="#eab308" strokeWidth={2} />
                        <line x1={11} y1={-6} x2={18} y2={-6} stroke="#eab308" strokeWidth={2} />
                        <line x1={-18} y1={22} x2={-11} y2={22} stroke="#eab308" strokeWidth={2} />
                        <line x1={11} y1={22} x2={18} y2={22} stroke="#eab308" strokeWidth={2} />
                      </g>
                    );
                  })()}
                  {/* Gimbaled TVC Nozzle + Exhaust Plume */}
                  <g transform={`translate(0, 58) rotate(${-curRocket.tvcGimbalDeg * 2.2})`}>
                    <polygon points="-5,0 5,0 9,12 -9,12" fill="#cbd5e1" />
                    {(curRocket.thrustKN > 1 || curRocket.boosterThrustKN > 1) && (
                      <polygon points="-7,12 7,12 0,26" fill="#fb923c" opacity={0.85} />
                    )}
                  </g>
                </svg>

                <div className="flex w-full justify-between text-[10px] text-muted-foreground">
                  <span>一级余量: {curRocket.stage1PropPct}%</span>
                  <span>二级余量: {curRocket.stage2PropPct}%</span>
                </div>
              </div>
            </div>

            {/* 3 Multi-Channel Rocket Telemetry Charts */}
            <MultiTraceChart
              title="双飞行器速度与高度演化 (一二级分离与助推器制动下降)"
              unit="10×km / 100×m/s"
              times={rocketResult.samples.map((s) => s.timeS)}
              cursorIdx={rocketIdx}
              onSeek={setCursorFrac}
              series={[
                { label: "二级高度 (km)", color: "#10b981", values: rocketResult.samples.map((s) => s.altitudeKm) },
                { label: "助推器高度 (km)", color: "#f59e0b", values: rocketResult.samples.map((s) => s.boosterAltitudeKm), dashed: true },
                { label: "二级速度 (/25 m/s)", color: "#38bdf8", values: rocketResult.samples.map((s) => s.speedMS / 25) },
              ]}
            />

            <MultiTraceChart
              title="跨声速动压 q、喷管有效比冲 Isp(h) 与 Max-Q 节流指令"
              unit="kPa / % / Isp÷4"
              times={rocketResult.samples.map((s) => s.timeS)}
              cursorIdx={rocketIdx}
              onSeek={setCursorFrac}
              series={[
                { label: "动压 q (kPa)", color: "#f43f5e", values: rocketResult.samples.map((s) => s.dynamicPressureKPa) },
                { label: "节流指令 (%)", color: "#a78bfa", values: rocketResult.samples.map((s) => s.throttlePct), dashed: true },
                { label: "有效比冲 Isp/4", color: "#38bdf8", values: rocketResult.samples.map((s) => s.activeIspS / 4) },
              ]}
            />

            <MultiTraceChart
              title="贮箱液氧横向晃动幅值、TVC 矢量喷管摆角与轴向过载"
              unit="mm / 10×deg / 10×g"
              times={rocketResult.samples.map((s) => s.timeS)}
              cursorIdx={rocketIdx}
              onSeek={setCursorFrac}
              series={[
                { label: "液氧晃动位移 (mm)", color: "#fb923c", values: rocketResult.samples.map((s) => s.sloshDisplacementMm) },
                { label: "TVC 摆角 ×10 (deg)", color: "#38bdf8", values: rocketResult.samples.map((s) => s.tvcGimbalDeg * 10) },
                { label: "轴向过载 ×10 (g)", color: "#10b981", values: rocketResult.samples.map((s) => s.axialAccelG * 10), dashed: true },
              ]}
            />
          </div>
        </div>
      )}
    </div>
  );
}
