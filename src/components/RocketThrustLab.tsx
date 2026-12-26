import { useId, useState, type CSSProperties } from "react";
import {
  ArrowRight,
  Bookmark,
  ChevronDown,
  DraftingCompass,
  Image,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import "./FocusedBench.css";
import "./PrincipleToPracticeHub.css";

const ROCKET_MODEL = {
  massKg: 1.31,
  gravity: 9.81,
  ratedOmegaRadS: 18.5,
  ratedThrustN: 85,
  tvcArmM: 0.22,
  liftoffTwThreshold: 1.15,
} as const;

interface RocketMetrics {
  readonly impellerCoupled: boolean;
  readonly omegaPump: number;
  readonly tvcDeg: number;
  readonly thrustN: number;
  readonly verticalThrustN: number;
  readonly lateralThrustN: number;
  readonly weightN: number;
  readonly twRatio: number;
  readonly netAccelZ: number;
  readonly pitchTorqueNm: number;
  readonly lifted: boolean;
}

function evaluateRocket(impellerCoupled: boolean, omegaPump: number, tvcDeg: number): RocketMetrics {
  const { massKg, gravity, ratedOmegaRadS, ratedThrustN, tvcArmM, liftoffTwThreshold } = ROCKET_MODEL;
  const weightN = massKg * gravity;
  const thrustN = impellerCoupled ? ratedThrustN * (omegaPump / ratedOmegaRadS) : 0;
  const tvcRad = (tvcDeg * Math.PI) / 180;
  const verticalThrustN = thrustN * Math.cos(tvcRad);
  const lateralThrustN = thrustN * Math.sin(tvcRad);
  const twRatio = weightN > 0 ? verticalThrustN / weightN : 0;
  // Launch pad constrains downward motion when F cos δ ≤ m g
  const netAccelZ = verticalThrustN > weightN ? (verticalThrustN - weightN) / massKg : 0;
  const pitchTorqueNm = thrustN * tvcArmM * Math.sin(tvcRad);
  const lifted = impellerCoupled && twRatio > liftoffTwThreshold;
  return {
    impellerCoupled,
    omegaPump,
    tvcDeg,
    thrustN,
    verticalThrustN,
    lateralThrustN,
    weightN,
    twRatio,
    netAccelZ,
    pitchTorqueNm,
    lifted,
  };
}

function fmtSigned(value: number, digits = 1): string {
  const rounded = Math.abs(value) < 10 ** -(digits + 1) ? 0 : value;
  const text = rounded.toFixed(digits);
  return rounded > 0 ? `+${text}` : text;
}

function describeRocketChanges(base: RocketMetrics, cur: RocketMetrics): string[] {
  const changes: string[] = [];
  if (base.impellerCoupled !== cur.impellerCoupled) {
    changes.push(`电泵叶轮 ${base.impellerCoupled ? "已耦合" : "未耦合"} → ${cur.impellerCoupled ? "已耦合" : "未耦合"}`);
  }
  if (base.omegaPump !== cur.omegaPump) {
    changes.push(`电机转速 ${base.omegaPump.toFixed(1)} → ${cur.omegaPump.toFixed(1)} rad/s`);
  }
  if (base.tvcDeg !== cur.tvcDeg) {
    changes.push(`TVC 摆角 ${fmtSigned(base.tvcDeg, 0)}° → ${fmtSigned(cur.tvcDeg, 0)}°`);
  }
  return changes;
}

function RocketSceneHud({ metrics }: { metrics: RocketMetrics }) {
  const { thrustN, twRatio, tvcDeg, pitchTorqueNm, lifted, impellerCoupled } = metrics;
  const clampedTw = Math.min(8, Math.max(0, twRatio));
  const arcFraction = clampedTw / 8;
  const arcLen = Math.PI * 56;
  const needleAngle = -90 + arcFraction * 180;
  const tvcRad = (tvcDeg * Math.PI) / 180;
  const nozzleEndX = 28 * Math.sin(tvcRad);
  const nozzleEndY = 28 * Math.cos(tvcRad);

  return (
    <div className="principle-lab__hud" aria-hidden="true">
      <div className="principle-lab__hud-badges">
        <span className="principle-lab__pill" data-state={lifted ? "ok" : "warn"}>
          {lifted ? "T/W 达标 · 离台升空" : !impellerCoupled ? "无叶轮供流 · F = 0 N" : "推重比不足 · 受发射台支承"}
        </span>
      </div>

      <svg className="principle-lab__gauge" viewBox="0 0 260 132">
        <rect x="4" y="4" width="252" height="124" rx="12" fill="#0d1117d6" stroke="#ffffff26" />
        {/* Left: T/W Semicircle Gauge */}
        <g transform="translate(76 92)">
          <path d="M -56 0 A 56 56 0 0 1 56 0" fill="none" stroke="#2c3442" strokeWidth="7" strokeLinecap="round" />
          {/* Threshold tick at T/W = 1.15 */}
          <line
            x1={-56 * Math.cos((1.15 / 8) * Math.PI)}
            y1={-56 * Math.sin((1.15 / 8) * Math.PI)}
            x2={-64 * Math.cos((1.15 / 8) * Math.PI)}
            y2={-64 * Math.sin((1.15 / 8) * Math.PI)}
            stroke="#fbbf24"
            strokeWidth="2"
          />
          <path
            d="M -56 0 A 56 56 0 0 1 56 0"
            fill="none"
            stroke={lifted ? "#34d399" : "#ff8247"}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={`${arcLen * arcFraction} ${arcLen}`}
          />
          <g transform={`rotate(${needleAngle})`}>
            <line x1="0" y1="4" x2="0" y2="-46" stroke="#f8fafc" strokeWidth="2" strokeLinecap="round" />
            <circle r="4" fill="#ff8247" stroke="#0d1117" strokeWidth="1.5" />
          </g>
          <text y="-14" textAnchor="middle" fill="#f8fafc" fontFamily="Consolas, monospace" fontSize="18" fontWeight="700">
            {twRatio.toFixed(2)}
          </text>
          <text y="16" textAnchor="middle" fill="#9ca3af" fontSize="10">
            垂直推重比 T/W
          </text>
        </g>

        {/* Right: TVC Vector & Thrust Readout */}
        <g transform="translate(198 54)">
          <circle r="32" fill="#151b24" stroke="#334155" strokeWidth="1.2" />
          <line x1="0" y1="-26" x2="0" y2="26" stroke="#334155" strokeDasharray="3 3" />
          <line x1="-26" y1="0" x2="26" y2="0" stroke="#334155" strokeDasharray="3 3" />
          <line
            x1="0"
            y1="0"
            x2={nozzleEndX}
            y2={nozzleEndY}
            stroke={thrustN > 0 ? "#ff8247" : "#64748b"}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <circle cx={nozzleEndX} cy={nozzleEndY} r="3.5" fill={thrustN > 0 ? "#fde047" : "#64748b"} />
          <text y="48" textAnchor="middle" fill="#e2e8f0" fontFamily="Consolas, monospace" fontSize="11" fontWeight="600">
            F {thrustN.toFixed(1)} N · δ {fmtSigned(tvcDeg, 0)}°
          </text>
          <text y="62" textAnchor="middle" fill="#94a3b8" fontFamily="Consolas, monospace" fontSize="10">
            My {fmtSigned(pitchTorqueNm, 2)} N·m
          </text>
        </g>
      </svg>
    </div>
  );
}

function RocketSchematic({ metrics }: { metrics: RocketMetrics }) {
  const id = useId();
  const { impellerCoupled, omegaPump, tvcDeg, thrustN, weightN, twRatio, pitchTorqueNm, lifted } = metrics;
  const plumeLen = impellerCoupled && thrustN > 0.5 ? Math.max(12, (thrustN / ROCKET_MODEL.ratedThrustN) * 74) : 0;
  const liftOffset = lifted ? Math.min(36, (twRatio - 1) * 6.5) : 0;
  const thrustArrowLen = Math.min(92, (thrustN / ROCKET_MODEL.ratedThrustN) * 92);
  const bodyTilt = lifted ? tvcDeg * 0.45 : 0;
  const activeFlow = impellerCoupled && omegaPump > 0;

  return (
    <div className="principle-lab__schematic">
      <figcaption>电泵供流与 TVC 推力矢量侧视示意 · Lz = 0.22 m</figcaption>
      <svg
        viewBox="0 0 580 370"
        role="img"
        aria-label={`电泵矢量火箭原理图：${impellerCoupled ? "已接叶轮" : "未接叶轮"}，转速 ${omegaPump.toFixed(1)} rad/s，TVC 摆角 ${tvcDeg} 度，推力 ${thrustN.toFixed(1)} 牛`}
      >
        <defs>
          <linearGradient id={`${id}-plume`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#fef08a" />
            <stop offset="45%" stopColor="#fb923c" />
            <stop offset="100%" stopColor="#ef4444" stopOpacity="0.06" />
          </linearGradient>
          <linearGradient id={`${id}-body`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#94a3b8" />
            <stop offset="32%" stopColor="#e2e8f0" />
            <stop offset="70%" stopColor="#cbd5e1" />
            <stop offset="100%" stopColor="#64748b" />
          </linearGradient>
          <pattern id={`${id}-hatch`} patternUnits="userSpaceOnUse" width="10" height="10">
            <path d="M-2 10 10 -2 M5 14 14 5" stroke="#64748b" strokeOpacity="0.4" />
          </pattern>
        </defs>

        {/* Launch pad & reference datum */}
        <line x1="36" y1="316" x2="544" y2="316" stroke="#64748b" strokeDasharray="6 5" />
        <rect x="206" y="316" width="168" height="14" fill={`url(#${id}-hatch)`} stroke="#475569" />
        <path d="M236 316 L248 304 H332 L344 316 Z" fill="#334155" stroke="#94a3b8" strokeWidth="1.4" />
        <text x="538" y="310" textAnchor="end" fill="#94a3b8" fontSize="11">
          发射台基准面 z = 0
        </text>

        {/* Centerline datum */}
        <line x1="290" y1="26" x2="290" y2="316" stroke="#334155" strokeDasharray="10 4 3 4" />

        {/* Rocket Assembly */}
        <g transform={`translate(290 ${228 - liftOffset}) rotate(${bodyTilt})`} strokeLinecap="round" strokeLinejoin="round">
          {/* Grid fins */}
          <rect x="-41" y="-102" width="15" height="9" rx="1.5" fill="#475569" stroke="#cbd5e1" strokeWidth="1.2" />
          <rect x="26" y="-102" width="15" height="9" rx="1.5" fill="#475569" stroke="#cbd5e1" strokeWidth="1.2" />

          {/* Nose cone */}
          <path d="M 0 -152 C -15 -132 -26 -116 -28 -96 H 28 C 26 -116 15 -132 0 -152 Z" fill={`url(#${id}-body)`} stroke="#475569" strokeWidth="1.5" />
          <line x1="-22" y1="-108" x2="22" y2="-108" stroke="#64748b" strokeWidth="1.2" />

          {/* Propellant tank section */}
          <rect x="-28" y="-96" width="56" height="92" rx="3" fill={`url(#${id}-body)`} stroke="#475569" strokeWidth="1.5" />
          {/* Internal cutaway propellant window */}
          <rect x="-18" y="-84" width="36" height="68" rx="4" fill="#17202c" stroke="#64748b" strokeWidth="1.2" />
          <rect x="-16" y="-58" width="32" height="40" rx="2" fill="#0ea5e9" fillOpacity="0.32" />
          <path d="M -16 -58 Q 0 -62 16 -58" fill="none" stroke="#38bdf8" strokeWidth="1.5" />
          <text x="0" y="-66" textAnchor="middle" fill="#cbd5e1" fontSize="9.5" fontWeight="600">
            推进剂贮箱
          </text>
          <text x="0" y="-36" textAnchor="middle" fill="#7dd3fc" fontFamily="Consolas, monospace" fontSize="10">
            1.31 kg
          </text>

          {/* Center of mass marker */}
          <g transform="translate(0 -46)">
            <circle r="5" fill="#0f172a" stroke="#f8fafc" strokeWidth="1.3" />
            <path d="M 0 -5 A 5 5 0 0 1 5 0 L 0 0 Z M 0 5 A 5 5 0 0 1 -5 0 L 0 0 Z" fill="#f8fafc" />
          </g>

          {/* Feed pipe from tank to pump */}
          <line
            x1="0"
            y1="-16"
            x2="0"
            y2="14"
            stroke={activeFlow ? "#2dd4bf" : "#64748b"}
            strokeWidth={activeFlow ? "4.5" : "3"}
            strokeDasharray={activeFlow ? "none" : "4 3"}
          />

          {/* Electric pump & centrifugal impeller bay */}
          <rect
            x="-26"
            y="-4"
            width="52"
            height="34"
            rx="4"
            fill={impellerCoupled ? "#113337" : "#271c22"}
            stroke={impellerCoupled ? "#2dd4bf" : "#f43f5e"}
            strokeWidth="1.8"
          />
          {/* Impeller symbol */}
          <g transform={`translate(-11 13) rotate(${impellerCoupled ? omegaPump * 16 : 0})`}>
            <circle r="9" fill="#0f172a" stroke={impellerCoupled ? "#2dd4bf" : "#94a3b8"} strokeWidth="1.4" />
            {impellerCoupled ? (
              <>
                <path d="M -6 0 H 6 M 0 -6 V 6" stroke="#5eead4" strokeWidth="1.8" />
                <circle r="2.2" fill="#f8fafc" />
              </>
            ) : (
              <path d="M -5 -5 L 5 5 M 5 -5 L -5 5" stroke="#fb7185" strokeWidth="1.8" />
            )}
          </g>
          <text x="11" y="10" textAnchor="middle" fill="#f1f5f9" fontSize="9.5" fontWeight="600">
            {impellerCoupled ? "电泵叶轮" : "叶轮断开"}
          </text>
          <text x="11" y="23" textAnchor="middle" fill={impellerCoupled ? "#5eead4" : "#fda4af"} fontFamily="Consolas, monospace" fontSize="9">
            {impellerCoupled ? `${omegaPump.toFixed(1)} r/s` : "ṁ = 0"}
          </text>

          {/* Landing legs */}
          <path d="M -28 24 L -48 64 M 28 24 L 48 64" stroke="#64748b" strokeWidth="3.2" />
          <path d="M -52 64 H -42 M 42 64 H 52" stroke="#94a3b8" strokeWidth="3" />

          {/* TVC Gimbaled Nozzle + Exhaust Plume */}
          <g transform={`translate(0 30) rotate(${-tvcDeg * 1.45})`}>
            {/* Gimbal pivot */}
            <circle r="4" fill="#ff8247" stroke="#0f172a" strokeWidth="1.3" />
            {/* Laval nozzle */}
            <path d="M -7 2 L -11 10 L -16 28 H 16 L 11 10 L 7 2 Z" fill="#334155" stroke="#cbd5e1" strokeWidth="1.5" />
            <line x1="-12" y1="18" x2="12" y2="18" stroke="#64748b" strokeWidth="1" />
            {plumeLen > 0 && (
              <g>
                <polygon points={`-13,28 13,28 0,${28 + plumeLen}`} fill={`url(#${id}-plume)`} />
                <polygon points={`-6,28 6,28 0,${28 + plumeLen * 0.52}`} fill="#fef9c3" fillOpacity="0.88" />
              </g>
            )}
          </g>

          {/* TVC arm dimension L_z */}
          <g transform="translate(52 0)">
            <line x1="-10" y1="-46" x2="12" y2="-46" stroke="#64748b" strokeDasharray="3 3" />
            <line x1="-10" y1="30" x2="12" y2="30" stroke="#64748b" strokeDasharray="3 3" />
            <line x1="6" y1="-46" x2="6" y2="30" stroke="#94a3b8" strokeWidth="1.2" />
            <text x="14" y="-5" fill="#cbd5e1" fontFamily="Consolas, monospace" fontSize="11">
              Lz = 0.22 m
            </text>
          </g>

          {/* Pitch Torque Curved Arc around CoM */}
          {Math.abs(pitchTorqueNm) > 0.05 && (
            <g transform="translate(0 -46)">
              <path
                d={pitchTorqueNm > 0 ? "M -46 -12 A 48 48 0 0 1 46 -12" : "M 46 -12 A 48 48 0 0 0 -46 -12"}
                fill="none"
                stroke="#ff8247"
                strokeWidth="2.4"
                strokeDasharray="5 3"
              />
              <polygon
                points={pitchTorqueNm > 0 ? "46,-12 37,-20 35,-8" : "-46,-12 -37,-20 -35,-8"}
                fill="#ff8247"
              />
            </g>
          )}
        </g>

        {/* Pitch Torque Readout Pill cleanly positioned above nosecone */}
        {Math.abs(pitchTorqueNm) > 0.05 && (
          <g transform="translate(290 22)">
            <rect
              x="-104"
              y="-14"
              width="208"
              height="24"
              rx="12"
              fill="#11161fe8"
              stroke="#ff824766"
              strokeWidth="1.2"
            />
            <text
              x="0"
              y="2"
              textAnchor="middle"
              fill="#ff9b6a"
              fontFamily="Consolas, monospace"
              fontSize="11.5"
              fontWeight="600"
            >
              俯仰力矩 My = {fmtSigned(pitchTorqueNm, 2)} N·m
            </text>
          </g>
        )}

        {/* Left Vector: Upward Thrust F */}
        <g transform="translate(108 242)">
          {thrustArrowLen > 3 ? (
            <>
              <line x1="0" y1="0" x2="0" y2={-thrustArrowLen} stroke="#34d399" strokeWidth="3.5" strokeLinecap="round" />
              <polygon points={`-6,${-thrustArrowLen} 6,${-thrustArrowLen} 0,${-thrustArrowLen - 11}`} fill="#34d399" />
            </>
          ) : (
            <circle r="5" fill="#475569" stroke="#94a3b8" />
          )}
          <text x="0" y="20" textAnchor="middle" fill={thrustN > 0 ? "#6ee7b7" : "#94a3b8"} fontFamily="Consolas, monospace" fontSize="12" fontWeight="600">
            推力 F = {thrustN.toFixed(1)} N
          </text>
          <text x="0" y="36" textAnchor="middle" fill="#94a3b8" fontFamily="Consolas, monospace" fontSize="10.5">
            垂直分量 {metrics.verticalThrustN.toFixed(1)} N
          </text>
        </g>

        {/* Right Vector: Downward Gravity m·g */}
        <g transform="translate(474 176)">
          <line x1="0" y1="0" x2="0" y2="44" stroke="#fb7185" strokeWidth="3" strokeLinecap="round" />
          <polygon points="-5.5,44 5.5,44 0,54" fill="#fb7185" />
          <text x="0" y="72" textAnchor="middle" fill="#fda4af" fontFamily="Consolas, monospace" fontSize="12" fontWeight="600">
            重力 mg = {weightN.toFixed(1)} N
          </text>
          <text x="0" y="88" textAnchor="middle" fill="#94a3b8" fontFamily="Consolas, monospace" fontSize="10.5">
            T/W = {twRatio.toFixed(2)}
          </text>
        </g>
      </svg>
    </div>
  );
}

export default function RocketThrustLab({ onNext }: { onNext: () => void }) {
  const [diagram, setDiagram] = useState(false);
  const [impellerCoupled, setImpellerCoupled] = useState(true);
  const [omegaPump, setOmegaPump] = useState<number>(ROCKET_MODEL.ratedOmegaRadS);
  const [tvcDeg, setTvcDeg] = useState(0);
  const [pinned, setPinned] = useState<RocketMetrics | null>(null);

  const omegaId = useId();
  const tvcId = useId();

  const current = evaluateRocket(impellerCoupled, omegaPump, tvcDeg);
  const isSameAsPinned =
    pinned !== null &&
    pinned.impellerCoupled === current.impellerCoupled &&
    pinned.omegaPump === current.omegaPump &&
    pinned.tvcDeg === current.tvcDeg;

  const diffChanges = pinned && !isSameAsPinned ? describeRocketChanges(pinned, current) : [];
  const verdict = !impellerCoupled
    ? "未接叶轮 · 推力恒为 0"
    : !current.lifted
      ? "推重比不足 · 未离台"
      : Math.abs(tvcDeg) > 0
        ? "离台升空 · 程序转弯"
        : "推重比充足 · 垂直离台";

  const minLiftoffOmega =
    Math.cos((tvcDeg * Math.PI) / 180) > 0
      ? ((current.weightN * ROCKET_MODEL.liftoffTwThreshold) /
          (ROCKET_MODEL.ratedThrustN * Math.cos((tvcDeg * Math.PI) / 180))) *
        ROCKET_MODEL.ratedOmegaRadS
      : null;

  return (
    <section className="focused-bench principle-lab" aria-label="电泵矢量火箭原理实验">
      <div className="focused-bench__intro">
        <p className="focused-bench__kicker">
          电泵矢量火箭实验 <span>/</span> 推力与姿态力矩
        </p>
        <h2>纯喷管为什么推力是 0？</h2>
        <p>开关电泵叶轮耦合，调节电机转速与 TVC 摆角，观察推重比与俯仰力矩如何共同决定升空与转向。</p>
      </div>

      <figure className="focused-bench__scene principle-lab__scene">
        {diagram ? (
          <RocketSchematic metrics={current} />
        ) : (
          <div className="principle-lab__photo-wrap">
            <img
              src={`${import.meta.env.BASE_URL}studio/rocket.webp`}
              alt="两级可回收电泵矢量火箭结构示意"
            />
            <RocketSceneHud metrics={current} />
          </div>
        )}
        <div className="principle-lab__views" role="group" aria-label="实验视图">
          <button type="button" aria-pressed={!diagram} onClick={() => setDiagram(false)}>
            <Image size={15} /> 场景
          </button>
          <button type="button" aria-pressed={diagram} onClick={() => setDiagram(true)}>
            <DraftingCompass size={15} /> 原理图
          </button>
        </div>
      </figure>

      <div className="focused-bench__controls principle-lab__controls">
        {/* 1. Impeller Coupling Toggle */}
        <div className="principle-lab__toggle-row">
          <div className="principle-lab__toggle-meta">
            <span>电泵叶轮供流耦合</span>
            <small>{impellerCoupled ? "电机轴已驱动离心叶轮增压供流" : "喷管无增压供流（质量流量 ṁ = 0）"}</small>
          </div>
          <div className="principle-lab__segmented" role="group" aria-label="电泵叶轮供流耦合">
            <button
              type="button"
              aria-pressed={!impellerCoupled}
              data-danger={!impellerCoupled}
              onClick={() => setImpellerCoupled(false)}
            >
              未接叶轮
            </button>
            <button type="button" aria-pressed={impellerCoupled} onClick={() => setImpellerCoupled(true)}>
              已接叶轮
            </button>
          </div>
        </div>

        {/* 2. Motor Speed Slider */}
        <div className="principle-lab__slider-group">
          <div className="principle-lab__range-title">
            <label htmlFor={omegaId}>无刷电机转速 ω_pump</label>
            <output htmlFor={omegaId}>
              {omegaPump.toFixed(1)}
              <small>rad/s</small>
            </output>
          </div>
          <input
            id={omegaId}
            className="focused-slider"
            type="range"
            min="0"
            max="20"
            step="0.5"
            value={omegaPump}
            aria-valuetext={`${omegaPump.toFixed(1)} 弧度每秒`}
            style={{ "--fill": `${(omegaPump / 20) * 100}%` } as CSSProperties}
            onChange={(e) => setOmegaPump(Number(e.target.value))}
          />
          <div className="principle-lab__limits" aria-hidden="true">
            <span>0</span>
            <span>5</span>
            <span>10</span>
            <span>15</span>
            <span>20 rad/s</span>
          </div>
        </div>

        {/* 3. TVC Deflection Slider */}
        <div className="principle-lab__slider-group">
          <div className="principle-lab__range-title">
            <label htmlFor={tvcId}>TVC 喷管摆角 δ</label>
            <div className="principle-lab__range-right">
              {tvcDeg !== 0 && (
                <button
                  type="button"
                  className="principle-lab__micro-btn"
                  onClick={() => setTvcDeg(0)}
                >
                  <RotateCcw size={12} /> 回中
                </button>
              )}
              <output htmlFor={tvcId}>
                {fmtSigned(tvcDeg, 0)}
                <small>°</small>
              </output>
            </div>
          </div>
          <input
            id={tvcId}
            className="focused-slider"
            type="range"
            min="-15"
            max="15"
            step="1"
            value={tvcDeg}
            aria-valuetext={`${tvcDeg} 度`}
            style={{ "--fill": `${((tvcDeg + 15) / 30) * 100}%` } as CSSProperties}
            onChange={(e) => setTvcDeg(Number(e.target.value))}
          />
          <div className="principle-lab__limits" aria-hidden="true">
            <span>-15°</span>
            <span>0°</span>
            <span>+15°</span>
          </div>
        </div>

        {/* Readout Strip + Pin Baseline */}
        <div className="principle-lab__result" data-caution={!current.lifted}>
          <div className="principle-lab__result-top">
            <span className="principle-lab__status" role="status">
              {verdict}
            </span>
            <div className="principle-lab__pin-actions">
              <button
                type="button"
                className="principle-lab__pin-btn"
                aria-pressed={isSameAsPinned}
                onClick={() => setPinned(current)}
              >
                <Bookmark size={13} /> {pinned ? (isSameAsPinned ? "已固定为对照" : "更新对照") : "固定为对照"}
              </button>
              {pinned && (
                <button
                  type="button"
                  className="principle-lab__clear-btn"
                  aria-label="取消对照"
                  onClick={() => setPinned(null)}
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          <dl className="principle-lab__metrics">
            <div>
              <dt>耦合推力 F</dt>
              <dd>{current.thrustN.toFixed(1)} N</dd>
            </div>
            <div>
              <dt>垂直推重比</dt>
              <dd data-highlight={current.lifted ? "ok" : "warn"}>{current.twRatio.toFixed(2)}</dd>
            </div>
            <div>
              <dt>离台加速度 a_z</dt>
              <dd>{fmtSigned(current.netAccelZ, 1)} m/s²</dd>
            </div>
            <div>
              <dt>俯仰力矩 M_y</dt>
              <dd>{fmtSigned(current.pitchTorqueNm, 2)} N·m</dd>
            </div>
          </dl>

          {pinned && (
            <div className="principle-lab__compare" role="region" aria-label="工况对照差值">
              <div className="principle-lab__compare-head">
                <span>
                  对照基准：{pinned.impellerCoupled ? "已接叶轮" : "未接叶轮"} · {pinned.omegaPump.toFixed(1)} rad/s ·{" "}
                  {fmtSigned(pinned.tvcDeg, 0)}°
                </span>
                {isSameAsPinned && <em>调整叶轮、转速或摆角即可查看 Δ 差值</em>}
              </div>
              {!isSameAsPinned && (
                <>
                  <div className="principle-lab__compare-deltas">
                    <span>
                      ΔF <b>{fmtSigned(current.thrustN - pinned.thrustN, 1)} N</b>
                    </span>
                    <span>
                      ΔT/W <b>{fmtSigned(current.twRatio - pinned.twRatio, 2)}</b>
                    </span>
                    <span>
                      Δa_z <b>{fmtSigned(current.netAccelZ - pinned.netAccelZ, 1)} m/s²</b>
                    </span>
                    {current.tvcDeg !== pinned.tvcDeg && (
                      <span>
                        ΔM_y <b>{fmtSigned(current.pitchTorqueNm - pinned.pitchTorqueNm, 2)} N·m</b>
                      </span>
                    )}
                  </div>
                  <p className="principle-lab__compare-vars">
                    {diffChanges.length === 1 ? `唯一改变变量：${diffChanges[0]}` : `变更条件：${diffChanges.join("；")}`}
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="focused-bench__actions">
        <Button type="button" size="lg" className="focused-bench__run" onClick={onNext}>
          拆看火箭结构 <ArrowRight size={16} aria-hidden="true" />
        </Button>
        <p className="principle-lab__handoff-note">
          进入三维结构查看涡轮泵、贮箱防晃挡板与 TVC 摆动喷管的安装关系，再运行 MuJoCo 升空与转弯仿真。
        </p>
      </div>

      <details className="focused-bench__details">
        <summary>
          <SlidersHorizontal size={15} aria-hidden="true" /> 参数与计算依据{" "}
          <ChevronDown size={14} aria-hidden="true" />
        </summary>
        <div className="focused-bench__evidence">
          <div className="space-y-2">
            <p>
              本页按稳态电泵线性供流关系估算推力与初始俯仰力矩，用于演示「喷管本身不产生质量流量、必须由电泵叶轮增压供流」的因果链；未计入空气阻力、推进剂消耗导致的质量与质心漂移及气动弹性。
            </p>
            <p className="mono rounded border bg-background/70 p-2.5 text-xs text-sky-300">
              ṁ = ṁ_max · |ω_pump| / ω₀ ⇒ F = ṁ · v_e
              <br />
              T/W = F cos δ / (m g) · a_z = max(0, (F cos δ − m g) / m) · M_y = F · L_z sin δ
            </p>
            <p>
              当垂直推力分量 F cos δ ≤ m g 时，箭体由发射台支承，离台加速度 a_z 记为 0 m/s²；离台裕度判据取 T/W &gt;{" "}
              {ROCKET_MODEL.liftoffTwThreshold}。
            </p>
          </div>
          <dl>
            <div>
              <dt>整箭起飞质量 m</dt>
              <dd>{ROCKET_MODEL.massKg.toFixed(2)} kg</dd>
            </div>
            <div>
              <dt>整箭重力 m·g (g = {ROCKET_MODEL.gravity} m/s²)</dt>
              <dd>{current.weightN.toFixed(2)} N</dd>
            </div>
            <div>
              <dt>额定电泵转速 ω₀ / 额定推力</dt>
              <dd>
                {ROCKET_MODEL.ratedOmegaRadS.toFixed(1)} rad/s · {ROCKET_MODEL.ratedThrustN.toFixed(1)} N
              </dd>
            </div>
            <div>
              <dt>推力臂 L_z（质心至喷管枢轴）</dt>
              <dd>{ROCKET_MODEL.tvcArmM.toFixed(2)} m</dd>
            </div>
            <div>
              <dt>垂直 / 侧向推力分量</dt>
              <dd>
                {current.verticalThrustN.toFixed(1)} N / {fmtSigned(current.lateralThrustN, 1)} N
              </dd>
            </div>
            <div>
              <dt>当前摆角下离台门槛转速 (T/W = 1.15)</dt>
              <dd>{minLiftoffOmega !== null ? `≈ ${minLiftoffOmega.toFixed(2)} rad/s` : "—"}</dd>
            </div>
          </dl>
        </div>
      </details>
    </section>
  );
}
