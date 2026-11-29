import { useMemo, useState } from "react";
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
  title,
  unit,
  times,
  cursorIdx,
  series,
}: {
  title: string;
  unit: string;
  times: readonly number[];
  cursorIdx: number;
  series: readonly ChartSeries[];
}) {
  const w = 560;
  const h = 128;
  const padL = 44;
  const padR = 12;
  const padT = 14;
  const padB = 20;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  let minV = Infinity;
  let maxV = -Infinity;
  for (const s of series) {
    for (const v of s.values) {
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }
  if (!Number.isFinite(minV) || !Number.isFinite(maxV)) {
    minV = 0;
    maxV = 1;
  }
  if (Math.abs(maxV - minV) < 1e-6) {
    minV -= 1;
    maxV += 1;
  } else {
    const pad = (maxV - minV) * 0.08;
    minV -= pad;
    maxV += pad;
  }

  const n = Math.max(1, times.length - 1);
  const toX = (i: number) => padL + (i / n) * plotW;
  const toY = (v: number) => padT + (1 - (v - minV) / (maxV - minV)) * plotH;
  const cursorX = toX(Math.min(n, Math.max(0, cursorIdx)));
  const zeroInView = minV < 0 && maxV > 0;

  return (
    <div className="rounded border bg-background/55 p-2.5">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-foreground">
          {title} <span className="text-muted-foreground">({unit})</span>
        </span>
        <div className="flex flex-wrap items-center gap-2.5">
          {series.map((s) => {
            const curVal = s.values[cursorIdx] ?? 0;
            return (
              <span key={s.label} className="inline-flex items-center gap-1 text-[10px]">
                <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
                <span className="text-muted-foreground">{s.label}:</span>
                <span className="mono font-medium text-foreground">{Number(curVal.toFixed(2))}</span>
              </span>
            );
          })}
        </div>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="h-28 w-full select-none overflow-visible">
        <rect x={padL} y={padT} width={plotW} height={plotH} fill="rgba(12,22,19,0.55)" rx={3} />
        {[0, 0.5, 1].map((frac) => {
          const y = padT + frac * plotH;
          const val = maxV - frac * (maxV - minV);
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(148,163,184,0.14)" strokeWidth={1} />
              <text x={padL - 4} y={y + 3} textAnchor="end" fill="#94a3b8" fontSize={9}>
                {Math.abs(val) >= 100 ? val.toFixed(0) : val.toFixed(1)}
              </text>
            </g>
          );
        })}
        {zeroInView && (
          <line
            x1={padL}
            y1={toY(0)}
            x2={w - padR}
            y2={toY(0)}
            stroke="rgba(226,232,240,0.28)"
            strokeDasharray="3 3"
            strokeWidth={1}
          />
        )}
        {series.map((s) => {
          const pts = s.values.map((v, idx) => `${toX(idx).toFixed(1)},${toY(v).toFixed(1)}`).join(" ");
          return (
            <polyline
              key={s.label}
              fill="none"
              stroke={s.color}
              strokeWidth={1.75}
              strokeDasharray={s.dashed ? "4 3" : undefined}
              points={pts}
            />
          );
        })}
        <line x1={cursorX} y1={padT} x2={cursorX} y2={padT + plotH} stroke="#38bdf8" strokeWidth={1.2} strokeDasharray="2 2" />
        <text x={padL} y={h - 4} fill="#94a3b8" fontSize={9}>
          0 s
        </text>
        <text x={w - padR} y={h - 4} textAnchor="end" fill="#94a3b8" fontSize={9}>
          {(times.at(-1) ?? 0).toFixed(2)} s
        </text>
      </svg>
    </div>
  );
}

const PMSM_PROFILE_LABELS: Record<PmsmCommandProfileKind, string> = {
  high_speed_step: "高速定位阶跃 (反电势与弱磁边界)",
  circle_reversal: "正弦过象限换向 (丝杠背隙突起)",
  low_speed_creep: "1.8 mm/s 微进给 (Stribeck 爬行与齿槽脉动)",
  heavy_overload_s3: "S3 往复重载切削 (铜损温升与磁钢退磁)",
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

  const pmsmResult = useMemo(() => simulateL3PmsmServoDrive(pmsmParams), [pmsmParams]);
  const rocketResult = useMemo(() => simulateL3RocketMission(rocketParams), [rocketParams]);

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

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {/* Subheader: Domain Selector + 3D Cutaway Bridge */}
      <div className="surface flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="L3 多物理场旗舰对象">
          <Button
            size="sm"
            role="tab"
            aria-selected={domain === "pmsm"}
            variant={domain === "pmsm" ? "default" : "outline"}
            className="h-8 gap-1.5 text-xs"
            onClick={() => setDomain("pmsm")}
          >
            <Zap className="size-3.5" />
            <span>永磁同步伺服电机 + 非理想丝杠 (9状态耦合)</span>
          </Button>
          <Button
            size="sm"
            role="tab"
            aria-selected={domain === "rocket"}
            variant={domain === "rocket" ? "default" : "outline"}
            className="h-8 gap-1.5 text-xs"
            onClick={() => setDomain("rocket")}
          >
            <Flame className="size-3.5" />
            <span>两级可回收液体火箭全剖面任务 (气动/热力/晃动/回收)</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            className="h-8 gap-1.5 text-xs"
            onClick={() => onInspect3DCutaway(domain)}
          >
            <Eye className="size-3.5 text-primary" />
            <span>三维透视爆炸解剖 (X-Ray)</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-xs"
            onClick={() => onSimulate3DMujoco(domain)}
          >
            <Play className="size-3.5 text-primary" />
            <span>送入 MuJoCo 刚体场</span>
          </Button>
        </div>
      </div>

      {domain === "pmsm" ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 overflow-y-auto md:grid-cols-[19rem_minmax(0,1fr)] md:overflow-hidden">
          {/* LEFT: PMSM Parameter & Scenario Controls */}
          <aside className="surface flex flex-col gap-3 overflow-y-auto p-3 text-xs">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">典型工业非线性工况预设</span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={() => setPmsmParams(DEFAULT_L3_PMSM_PARAMS)}
                >
                  <RotateCcw className="size-3" /> 复位
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-auto py-1.5 text-[11px]"
                  onClick={() =>
                    setPmsmParams({
                      ...DEFAULT_L3_PMSM_PARAMS,
                      profile: "high_speed_step",
                      dcBusVoltageV: 175,
                      enableFluxWeakening: false,
                    })
                  }
                >
                  母线电压饱和限速
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-auto py-1.5 text-[11px]"
                  onClick={() =>
                    setPmsmParams({
                      ...DEFAULT_L3_PMSM_PARAMS,
                      profile: "high_speed_step",
                      dcBusVoltageV: 175,
                      enableFluxWeakening: true,
                    })
                  }
                >
                  负 id 弱磁扩速对比
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-auto py-1.5 text-[11px]"
                  onClick={() =>
                    setPmsmParams({
                      ...DEFAULT_L3_PMSM_PARAMS,
                      profile: "circle_reversal",
                      durationS: 1.0,
                      backlashHalfUm: 28,
                    })
                  }
                >
                  过象限丝杠背隙突起
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-auto py-1.5 text-[11px]"
                  onClick={() =>
                    setPmsmParams({
                      ...DEFAULT_L3_PMSM_PARAMS,
                      profile: "heavy_overload_s3",
                      durationS: 1.8,
                      currentLimitA: 12.5,
                      externalLoadForceN: 240,
                      initialTempC: 55,
                      thermalTimeAccel: 420,
                    })
                  }
                >
                  S3 重载温升退磁
                </Button>
              </div>
            </div>

            <div className="space-y-2 border-t pt-2.5">
              <label className="block space-y-1">
                <span className="text-[11px] text-muted-foreground">指令轨迹工况</span>
                <select
                  aria-label="伺服指令轨迹工况"
                  className="h-8 w-full rounded border bg-background px-2 text-xs"
                  value={pmsmParams.profile}
                  onChange={(e) =>
                    setPmsmParams((prev) => ({ ...prev, profile: e.target.value as PmsmCommandProfileKind }))
                  }
                >
                  {Object.entries(PMSM_PROFILE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center justify-between gap-2 rounded border bg-background/50 px-2.5 py-1.5">
                <span>自动注入负 d 轴电流弱磁扩速</span>
                <input
                  type="checkbox"
                  checked={pmsmParams.enableFluxWeakening}
                  onChange={(e) => setPmsmParams((prev) => ({ ...prev, enableFluxWeakening: e.target.checked }))}
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">逆变器直流母线电压 V_dc</span>
                  <span className="mono font-medium">{pmsmParams.dcBusVoltageV} V</span>
                </div>
                <input
                  type="range"
                  min={48}
                  max={540}
                  step={2}
                  className="w-full accent-primary"
                  value={pmsmParams.dcBusVoltageV}
                  onChange={(e) => setPmsmParams((prev) => ({ ...prev, dcBusVoltageV: Number(e.target.value) }))}
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">相电流矢量限幅 I_max</span>
                  <span className="mono font-medium">{pmsmParams.currentLimitA.toFixed(1)} A</span>
                </div>
                <input
                  type="range"
                  min={3}
                  max={16}
                  step={0.2}
                  className="w-full accent-primary"
                  value={pmsmParams.currentLimitA}
                  onChange={(e) => setPmsmParams((prev) => ({ ...prev, currentLimitA: Number(e.target.value) }))}
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">丝杠螺母半背隙 b (总间隙 2b)</span>
                  <span className="mono font-medium">±{pmsmParams.backlashHalfUm} μm</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={50}
                  step={1}
                  className="w-full accent-primary"
                  value={pmsmParams.backlashHalfUm}
                  onChange={(e) => setPmsmParams((prev) => ({ ...prev, backlashHalfUm: Number(e.target.value) }))}
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">导轨静摩擦力 F_s (Stribeck 爬行源)</span>
                  <span className="mono font-medium">{pmsmParams.staticFrictionN} N</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={120}
                  step={1}
                  className="w-full accent-primary"
                  value={pmsmParams.staticFrictionN}
                  onChange={(e) => setPmsmParams((prev) => ({ ...prev, staticFrictionN: Number(e.target.value) }))}
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">轴向外部切削阻力 F_load</span>
                  <span className="mono font-medium">{pmsmParams.externalLoadForceN} N</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={360}
                  step={10}
                  className="w-full accent-primary"
                  value={pmsmParams.externalLoadForceN}
                  onChange={(e) => setPmsmParams((prev) => ({ ...prev, externalLoadForceN: Number(e.target.value) }))}
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">10极12槽齿槽转矩脉动幅值</span>
                  <span className="mono font-medium">{pmsmParams.coggingTorqueNm.toFixed(3)} N·m</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.12}
                  step={0.004}
                  className="w-full accent-primary"
                  value={pmsmParams.coggingTorqueNm}
                  onChange={(e) => setPmsmParams((prev) => ({ ...prev, coggingTorqueNm: Number(e.target.value) }))}
                />
              </label>
            </div>

            <div className="rounded border border-primary/25 bg-primary/[0.06] p-2.5 text-[11px] leading-relaxed text-muted-foreground">
              <div className="mb-1 font-semibold text-foreground">为什么一阶玩具模型会失真？</div>
              真实伺服仅靠电机尾部 23-bit 编码器做<strong>半闭环</strong>控制时，控制器无法感知滚珠丝杠轴向弹性变形与螺母背隙死区，过象限反向瞬间会产生几十微米轮廓突跳；高速区反电势逼近 <span className="mono">V_dc/√3</span> 时若不注入负 <span className="mono">i_d</span> 弱磁，q 轴转矩电流将被迫崩溃。
            </div>
          </aside>

          {/* RIGHT: PMSM Telemetry, Anatomy Cross-Section & Oscilloscopes */}
          <div className="flex min-h-0 flex-col gap-2.5 overflow-y-auto pr-0.5">
            {/* Summary KPI Strip */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
              <div className="surface p-2.5">
                <div className="text-[10px] text-muted-foreground">峰值转速 / 调制比</div>
                <div className="mono mt-0.5 text-sm font-semibold text-foreground">
                  {pmsmResult.summary.peakSpeedRpm} rpm
                </div>
                <div className="mt-0.5 text-[10px]">
                  {pmsmResult.summary.voltageSaturated ? (
                    <span className="text-amber-300">SVPWM 电压饱和 ({pmsmResult.summary.maxVoltageModulationPct}%)</span>
                  ) : (
                    <span className="text-emerald-300">调制裕度正常 ({pmsmResult.summary.maxVoltageModulationPct}%)</span>
                  )}
                </div>
              </div>

              <div className="surface p-2.5">
                <div className="text-[10px] text-muted-foreground">峰值电流 / 电磁转矩</div>
                <div className="mono mt-0.5 text-sm font-semibold text-foreground">
                  {pmsmResult.summary.peakPhaseCurrentA} A · {pmsmResult.summary.peakEmTorqueNm} N·m
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">含磁饱和 L_q(i_q) 磁阻项</div>
              </div>

              <div className="surface p-2.5">
                <div className="text-[10px] text-muted-foreground">绕组 / 磁钢终温</div>
                <div className="mono mt-0.5 text-sm font-semibold text-foreground">
                  {pmsmResult.summary.finalWindingTempC}°C / {pmsmResult.summary.finalMagnetTempC}°C
                </div>
                <div className="mt-0.5 text-[10px]">
                  {pmsmResult.summary.irreversibleDemagRisk ? (
                    <span className="inline-flex items-center gap-0.5 text-rose-400">
                      <AlertTriangle className="size-3" /> N42SH 不可逆退磁风险
                    </span>
                  ) : (
                    <span className="text-emerald-300">H级绝缘与磁钢安全区</span>
                  )}
                </div>
              </div>

              <div className="surface p-2.5">
                <div className="text-[10px] text-muted-foreground">铜阻温漂 / 磁链衰减</div>
                <div className="mono mt-0.5 text-sm font-semibold text-foreground">
                  +{pmsmResult.summary.copperResistanceRisePct}% / -{pmsmResult.summary.magnetFluxDeratingPct}%
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">TCR +0.393%/K · NdFeB -0.11%/K</div>
              </div>

              <div className="surface p-2.5">
                <div className="text-[10px] text-muted-foreground">半/全闭环最大传动差</div>
                <div className="mono mt-0.5 text-sm font-semibold text-sky-300">
                  {pmsmResult.summary.maxTransmissionErrorUm} μm
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">丝杠轴向拉压变形 + 背隙</div>
              </div>

              <div className="surface p-2.5">
                <div className="text-[10px] text-muted-foreground">过象限反向间隙突跳</div>
                <div className="mono mt-0.5 text-sm font-semibold text-amber-300">
                  {pmsmResult.summary.reversalQuadrantGlitchUm} μm
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">光栅尺全闭环可观测</div>
              </div>
            </div>

            {/* Interactive Scrubbed Cross-Section Anatomy + Nut Backlash Magnifier */}
            <div className="surface grid grid-cols-1 gap-3 p-3 lg:grid-cols-[18rem_minmax(0,1fr)]">
              <div className="flex flex-col items-center justify-center rounded border bg-background/60 p-2">
                <div className="mb-1 flex w-full items-center justify-between text-[11px]">
                  <span className="font-medium text-foreground">10极12槽定转子热-磁实时剖面</span>
                  <span className="mono text-[10px] text-muted-foreground">t = {curPmsm.timeS.toFixed(3)} s</span>
                </div>
                <svg viewBox="-70 -70 140 140" className="h-40 w-40">
                  {/* Finned Aluminum Outer Frame */}
                  <circle cx={0} cy={0} r={62} fill="#182220" stroke="#475569" strokeWidth={2} />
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
                  <circle cx={0} cy={0} r={31} fill="#0b1210" />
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
                <div className="mt-1 flex w-full justify-between text-[10px] text-muted-foreground">
                  <span>铜绕组: {curPmsm.windingTempC}°C</span>
                  <span>R_s: {curPmsm.activeResistanceOhm} Ω</span>
                  <span>ψ_m: {curPmsm.activeFluxWb} Wb</span>
                </div>
              </div>

              <div className="flex flex-col justify-between gap-2 rounded border bg-background/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-foreground">
                    <Thermometer className="size-3.5 text-primary" />
                    滚珠丝杠死区背隙与轴向刚度放大镜 (×1000 微米级视图)
                  </span>
                  <span className="mono text-[11px] text-sky-300">
                    瞬时轴向推力 F_screw = {curPmsm.screwAxialForceN} N · 传动误差 = {curPmsm.transmissionErrorUm} μm
                  </span>
                </div>

                {/* Magnified Nut-Flank Backlash Visualization */}
                <svg viewBox="0 0 420 72" className="h-20 w-full">
                  <rect x={8} y={28} width={404} height={16} fill="#334155" rx={3} />
                  {/* Left & Right Nut Flanks */}
                  <rect x={150} y={10} width={16} height={52} fill="#ca8a04" rx={2} />
                  <rect x={254} y={10} width={16} height={52} fill="#ca8a04" rx={2} />
                  <text x={210} y={14} textAnchor="middle" fill="#94a3b8" fontSize={9}>
                    螺母背隙死区 ±{pmsmParams.backlashHalfUm} μm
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
                        <text x={210} y={67} textAnchor="middle" fill={inDeadzone ? "#fda4af" : "#6ee7b7"} fontSize={10}>
                          {inDeadzone
                            ? "⚠️ 当前处于螺母背隙脱啮死区（电机转动但滑台瞬间失控滞后）"
                            : "✓ 滚珠预压啮合传力中（受位置相关丝杠拉压刚度 K(x) 约束）"}
                        </text>
                      </g>
                    );
                  })()}
                </svg>

                {/* Time Cursor Scrubber */}
                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-muted-foreground">拖动时间游标逐帧检视多物理场耦合状态</span>
                    <span className="mono text-foreground">
                      t = {curPmsm.timeS.toFixed(3)} s · i_d = {curPmsm.idA} A · i_q = {curPmsm.iqA} A
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.002}
                    aria-label="多物理场时间游标"
                    className="w-full accent-primary"
                    value={cursorFrac}
                    onChange={(e) => setCursorFrac(Number(e.target.value))}
                  />
                </label>
              </div>
            </div>

            {/* 3 Multi-Channel Oscilloscopes */}
            <MultiTraceChart
              title="半闭环编码器 vs 全闭环光栅尺位置与微米级传动误差"
              unit="mm / μm"
              times={pmsmResult.samples.map((s) => s.timeS)}
              cursorIdx={pmsmIdx}
              series={[
                { label: "指令位置 (mm)", color: "#94a3b8", values: pmsmResult.samples.map((s) => s.commandPosMm), dashed: true },
                { label: "滑台真实位置 (mm)", color: "#10b981", values: pmsmResult.samples.map((s) => s.loadActualPosMm) },
                { label: "全/半闭环传动误差 (μm)", color: "#f59e0b", values: pmsmResult.samples.map((s) => s.transmissionErrorUm) },
              ]}
            />

            <MultiTraceChart
              title="同步旋转 d-q 轴电流矢量与 SVPWM 电压圆调制比"
              unit="A / 10×调制比"
              times={pmsmResult.samples.map((s) => s.timeS)}
              cursorIdx={pmsmIdx}
              series={[
                { label: "转矩电流 i_q (A)", color: "#38bdf8", values: pmsmResult.samples.map((s) => s.iqA) },
                { label: "弱磁电流 i_d (A)", color: "#a78bfa", values: pmsmResult.samples.map((s) => s.idA) },
                { label: "电压调制比 ×10", color: "#f43f5e", values: pmsmResult.samples.map((s) => s.voltageModulationRatio * 10), dashed: true },
              ]}
            />

            <MultiTraceChart
              title="三节点热网络温升 (绕组 / 定子铁芯 / 钕铁硼磁钢) 与电磁损耗"
              unit="°C"
              times={pmsmResult.samples.map((s) => s.timeS)}
              cursorIdx={pmsmIdx}
              series={[
                { label: "紫铜绕组 T_w (°C)", color: "#fb923c", values: pmsmResult.samples.map((s) => s.windingTempC) },
                { label: "硅钢定子 T_s (°C)", color: "#94a3b8", values: pmsmResult.samples.map((s) => s.statorTempC) },
                { label: "转子磁钢 T_mag (°C)", color: "#f43f5e", values: pmsmResult.samples.map((s) => s.magnetTempC), dashed: true },
              ]}
            />
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 overflow-y-auto md:grid-cols-[19rem_minmax(0,1fr)] md:overflow-hidden">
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

                <label className="block space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-muted-foreground">拖动任务时间轴检视分离、再入点火与着陆瞬间</span>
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
