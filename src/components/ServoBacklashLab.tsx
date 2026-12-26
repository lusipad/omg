import { useId, useState, type CSSProperties } from "react";
import { ArrowUpRight, Bookmark, ChevronDown, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { calculateScrewBacklash } from "@/lib/pmsm-feed-journey";
import "./FocusedBench.css";
import "./ServoBacklashLab.css";

const BACKLASH_PRESETS = [
  { label: "零间隙", um: 0 },
  { label: "精密预紧", um: 5 },
  { label: "常规丝杠", um: 10 },
  { label: "磨损偏大", um: 25 },
] as const;

interface BacklashBaseline {
  readonly backlashUm: number;
  readonly leadMmPerRev: 5 | 10;
  readonly deadbandUm: number;
  readonly lostMotionDeg: number;
}

function fmtSigned(val: number, digits = 2): string {
  const cleaned = Math.abs(val) < 10 ** -(digits + 1) ? 0 : val;
  return `${cleaned > 0 ? "+" : ""}${cleaned.toFixed(digits)}`;
}

function BacklashDrawing({
  backlashUm,
  leadMmPerRev,
  lostMotionDeg,
}: {
  backlashUm: number;
  leadMmPerRev: 5 | 10;
  lostMotionDeg: number;
}) {
  const id = useId();
  const gapPx = backlashUm === 0 ? 0 : Math.max(2.5, backlashUm * 1.15);
  // Visual exaggeration for small shaft dead-angle arc on technical drawing
  const arcDeg = Math.min(54, lostMotionDeg * 20);
  const arcRad = (arcDeg * Math.PI) / 180;
  const arcR = 46;
  const arcEndX = -arcR * Math.sin(arcRad);
  const arcEndY = -arcR * Math.cos(arcRad);

  return (
    <figure className="focused-bench__scene servo-lab__drawing">
      <figcaption>电机轴与丝杠螺母配合 · 几何空程估算</figcaption>
      <svg
        viewBox="0 0 580 330"
        role="img"
        aria-label={`丝杠背隙 ${backlashUm} 微米时的螺母轴向间隙与电机空转角示意`}
      >
        <defs>
          <linearGradient id={id + "-steel"} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#4c596b" /><stop offset=".25" stopColor="#d3dce4" />
            <stop offset=".55" stopColor="#7f90a4" /><stop offset=".85" stopColor="#37414e" />
            <stop offset="1" stopColor="#8795a5" />
          </linearGradient>
          <linearGradient id={id + "-copper"}>
            <stop stopColor="#7d351a" /><stop offset=".33" stopColor="#ffc08e" />
            <stop offset=".64" stopColor="#fd7838" /><stop offset="1" stopColor="#8c3318" />
          </linearGradient>
          <radialGradient id={id + "-ball"} cx=".35" cy=".25" r=".75">
            <stop stopColor="white" /><stop offset=".5" stopColor="#748699" /><stop offset="1" stopColor="#28313e" />
          </radialGradient>
        </defs>
        <path d="M22 176h538" stroke="#748294" strokeDasharray="12 4 3 4" />
        {/* Left: 4-Pole PMSM Radial Cutaway + Shaft Dead-Angle Indicator */}
        <g transform="translate(124 176)" strokeLinecap="round" strokeLinejoin="round">
          <circle r="64" fill="#353e4b" stroke="#a4afbe" strokeWidth="1.5" />
          <circle r="54" fill="#14181f" stroke="#768393" strokeWidth="1.5" />
          {/* 6 Copper winding slots */}
          {Array.from({ length: 6 }, (_, i) => (
            <g key={i} transform={`rotate(${i * 60})`}>
              <circle cy="-59" r="2.3" fill="#10141b" stroke="#8996a6" />
              <path d="M-11 -49Q0 -54 11 -49L8 -36Q0 -38 -8 -36Z" fill={`url(#${id}-copper)`} />
              <path d="M-9 -46Q0 -49 9 -46M-8 -42Q0 -45 8 -42" fill="none" stroke="#68331f" />
            </g>
          ))}
          {/* Rotor core + 4 PM poles + shaft */}
          <circle r="31" fill="#38475b" stroke="#98a7b8" strokeWidth="2" />
          {[0, 90, 180, 270].map((rot, idx) => (
            <path
              key={rot}
              transform={`rotate(${rot})`}
              d="M-11 -31 A31 31 0 0 1 11 -31 L9 -25 A25 25 0 0 0 -9 -25 Z"
              fill={idx % 2 === 0 ? "#ff7438" : "#99b2d2"}
              stroke="#232b36"
              strokeWidth="1.2"
            />
          ))}
          <circle r="11" fill={`url(#${id}-steel)`} stroke="#111721" strokeWidth="2" />

          {/* Empty rotation sector Δθ0 before nut flank engages */}
          <line x1="0" y1="0" x2="0" y2={-arcR - 6} stroke="#ffe2c9" strokeDasharray="3 3" strokeWidth="1.4" />
          {arcDeg > 0.5 && (
            <>
              <path
                d={`M 0 ${-arcR} A ${arcR} ${arcR} 0 0 0 ${arcEndX} ${arcEndY} L 0 0 Z`}
                fill="#ff7438"
                fillOpacity="0.58"
              />
              <path
                d={`M 0 ${-arcR} A ${arcR} ${arcR} 0 0 0 ${arcEndX} ${arcEndY}`}
                fill="none"
                stroke="#ff924c"
                strokeWidth="2.4"
              />
            </>
          )}
          <text
            x="0"
            y="-74"
            textAnchor="middle"
            fill="#ff995d"
            fontFamily="Consolas, monospace"
            fontSize="12"
            fontWeight="600"
          >
            空转 {lostMotionDeg.toFixed(2)}°
          </text>
          <text x="0" y="84" textAnchor="middle" fill="#c1c9d4" fontSize="11.5" fontWeight="600">
            EDU-40 永磁转子与绕组
          </text>
        </g>

        {/* Right: Ballscrew + Nut Flank Clearance Magnified View */}
        <g transform="translate(232 176)" strokeLinecap="round" strokeLinejoin="round">
          {/* Coupling */}
          <rect x="-18" y="-15" width="24" height="30" rx="3" fill={`url(#${id}-steel)`} stroke="#9baabc" />
          <line x1="-6" y1="-15" x2="-6" y2="15" stroke="#343d49" strokeWidth="1.5" />

          {/* Screw shaft */}
          <rect x="6" y="-11" width="286" height="22" rx="2" fill={`url(#${id}-steel)`} stroke="#9baabc" />
          {Array.from({ length: leadMmPerRev === 5 ? 13 : 8 }, (_, i) => {
            const spacing = leadMmPerRev === 5 ? 20 : 32;
            const x = 22 + i * spacing;
            return <line key={x} x1={x} y1="-11" x2={x - 7} y2="11" stroke="#293342" strokeWidth="1.6" />;
          })}

          {/* Worktable & Nut Housing */}
          <g transform={`translate(${122 + gapPx * 0.35} 0)`}>
            <rect x="-26" y="-48" width="96" height="18" rx="3" fill="#343d4c" stroke="#90a0b4" strokeWidth="2" />
            <text x="22" y="-35" textAnchor="middle" fill="#f3f6f9" fontSize="11.5" fontWeight="600">
              移动滑台
            </text>
            <rect x="-10" y="-30" width="64" height="60" rx="4" fill={`url(#${id}-steel)`} stroke="#bfc5cf" />
            <path d="M-2 -29V29 M46 -29V29" stroke="#28313e" strokeWidth="3" />
            <path d="M8 -29V29 M36 -29V29" stroke="#252d38" strokeWidth="1.3" />
          </g>

          {/* Magnified Thread-Ball-Flank Contact Callout Box */}
          <path d="M158 -48V-72" stroke="#9baabc" strokeDasharray="3 3" />
          <g transform="translate(152 -106)">
            <rect x="-123" y="-40" width="262" height="75" rx="6" fill="#191e25" stroke="#515e70" strokeWidth="1.6" />
            <text x="8" y="-20" textAnchor="middle" fill="#dfebf7" fontSize="12" fontWeight="600">
              滚珠滚道接触放大（导程 {leadMmPerRev} mm/rev）
            </text>
            {/* Left screw land */}
            <path d="M-74 24 V-8 H-20 V24 Z" fill="#b6c1cd" stroke="#d7dee6" strokeWidth="1.6" />
            <text x="-47" y="12" textAnchor="middle" fill="#141d29" fontSize="10">
              丝杠牙侧
            </text>
            {/* Steel ball */}
            <circle cx="-6" cy="8" r="13" fill={`url(#${id}-ball)`} stroke="#c9d8e8" strokeWidth="1.2" />
            {/* Axial backlash clearance highlight */}
            {gapPx > 0 && (
              <rect
                x="8"
                y="-8"
                width={gapPx}
                height="32"
                fill="#ff7a39"
                fillOpacity="0.48"
                stroke="#ff924c"
                strokeDasharray="2 2"
                strokeWidth="1.2"
              />
            )}
            {/* Right nut land shifted by clearance */}
            <path
              d={`M ${8 + gapPx} 24 V-8 H ${66 + gapPx} V24 Z`}
              fill="#495669"
              stroke="#90a0b4"
              strokeWidth="1.6"
            />
            <text x={37 + gapPx} y="12" textAnchor="middle" fill="#f1f5fa" fontSize="10">
              螺母滚道
            </text>
          </g>

          {/* Dimension readout */}
          <text
            x="156"
            y="84"
            textAnchor="middle"
            fill="#ff995d"
            fontFamily="Consolas, monospace"
            fontSize="13"
            fontWeight="600"
          >
            换向轴向空程 Δx₀ = {backlashUm} μm
          </text>
        </g>
      </svg>
    </figure>
  );
}

export default function ServoBacklashLab({ onNext }: { onNext: () => void }) {
  const [backlashUm, setBacklashUm] = useState(10);
  const [leadMmPerRev, setLeadMmPerRev] = useState<5 | 10>(5);
  const [pinned, setPinned] = useState<BacklashBaseline | null>(null);
  const sliderId = useId();

  const { deadbandUm, halfBandUm, lostMotionDeg, umPerDeg, caution, verdict } = calculateScrewBacklash(
    backlashUm,
    leadMmPerRev,
  );

  const isSameAsPinned =
    pinned !== null &&
    pinned.backlashUm === backlashUm &&
    pinned.leadMmPerRev === leadMmPerRev;

  const baselineChanges: string[] = [];
  if (pinned && !isSameAsPinned) {
    if (pinned.backlashUm !== backlashUm) baselineChanges.push(`轴向背隙 ${pinned.backlashUm} → ${backlashUm} μm`);
    if (pinned.leadMmPerRev !== leadMmPerRev) baselineChanges.push(`丝杠导程 ${pinned.leadMmPerRev} → ${leadMmPerRev} mm/rev`);
  }

  return (
    <section className="focused-bench servo-lab" aria-label="伺服与丝杠换向死区实验">
      <div className="focused-bench__intro">
        <p className="focused-bench__kicker">
          伺服进给实验 <span>/</span> 换向空程估算
        </p>
        <h2>换向时会差多少？</h2>
        <p>拖动丝杠背隙或切换工况预设，观察按本几何模型估算的反向空程与电机空转角。</p>
      </div>

      <BacklashDrawing backlashUm={backlashUm} leadMmPerRev={leadMmPerRev} lostMotionDeg={lostMotionDeg} />

      <div className="focused-bench__controls">
        <div className="servo-lab__range-title">
          <label htmlFor={sliderId}>丝杠轴向背隙</label>
          <output htmlFor={sliderId}>
            {backlashUm}
            <small>μm</small>
          </output>
        </div>
        <input
          id={sliderId}
          className="focused-slider"
          type="range"
          min="0"
          max="30"
          step="1"
          value={backlashUm}
          aria-valuetext={`${backlashUm} 微米`}
          style={{ "--fill": `${(backlashUm / 30) * 100}%` } as CSSProperties}
          onChange={(e) => setBacklashUm(Number(e.target.value))}
        />
        <div className="servo-lab__limits" aria-hidden="true">
          <span>0 μm</span>
          <span>10 μm</span>
          <span>20 μm</span>
          <span>30 μm</span>
        </div>

        <div className="servo-lab__presets" role="group" aria-label="丝杠背隙工况预设与对照">
          {BACKLASH_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              aria-pressed={backlashUm === preset.um}
              onClick={() => setBacklashUm(preset.um)}
            >
              {preset.label} <span>{preset.um} μm</span>
            </button>
          ))}
          <button
            type="button"
            className="servo-lab__pin"
            aria-pressed={isSameAsPinned}
            onClick={() => setPinned({ backlashUm, leadMmPerRev, deadbandUm, lostMotionDeg })}
          >
            <Bookmark size={12} aria-hidden="true" /> {pinned ? (isSameAsPinned ? "已固定" : "更新对照") : "固定对照"}
          </button>
          {pinned && (
            <button
              type="button"
              className="servo-lab__pin-clear"
              aria-label="取消背隙对照"
              onClick={() => setPinned(null)}
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="servo-lab__result" data-caution={caution}>
          <span className="servo-lab__status" role="status">
            {verdict}
          </span>
          <span>
            按本几何模型估算换向空程 <b>{deadbandUm} μm</b> · 轴空转 <b>{lostMotionDeg.toFixed(2)}°</b>
          </span>
        </div>

        {pinned && (
          <div className="servo-lab__compare" role="region" aria-label="背隙工况对照差值">
            <div className="servo-lab__compare-row">
              <span>对照：{pinned.backlashUm} μm · {pinned.leadMmPerRev} mm/rev</span>
              {isSameAsPinned ? (
                <em>拖动背隙或切换导程查看 Δ 差值</em>
              ) : (
                <span className="servo-lab__compare-deltas">
                  Δ空程 <b>{fmtSigned(deadbandUm - pinned.deadbandUm, 0)} μm</b> · Δ空转{" "}
                  <b>{fmtSigned(lostMotionDeg - pinned.lostMotionDeg, 2)}°</b>
                </span>
              )}
            </div>
            {baselineChanges.length > 0 && (
              <p>{baselineChanges.length === 1 ? `唯一改变变量：${baselineChanges[0]}` : `变更条件：${baselineChanges.join("；")}`}</p>
            )}
          </div>
        )}
      </div>

      <div className="focused-bench__actions">
        <Button type="button" size="lg" className="focused-bench__run servo-lab__next" onClick={onNext}>
          组装电机选件 <ArrowUpRight size={16} aria-hidden="true" />
        </Button>
        <p className="servo-lab__handoff-note">
          下一步将进入刚性丝杠进给模型（5 mm/rev、5 kg），观测单位由换向空程 μm 变为阶跃位移 mm。
        </p>
      </div>

      <details className="focused-bench__details">
        <summary>
          <SlidersHorizontal size={15} aria-hidden="true" /> 参数与计算依据{" "}
          <ChevronDown size={14} aria-hidden="true" />
        </summary>
        <div className="focused-bench__evidence">
          <div className="servo-lab__settings">
            <fieldset>
              <legend>丝杠导程</legend>
              <div>
                {([5, 10] as const).map((lead) => (
                  <button
                    type="button"
                    key={lead}
                    aria-pressed={lead === leadMmPerRev}
                    onClick={() => setLeadMmPerRev(lead)}
                  >
                    {lead} mm/rev
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
          <div className="servo-lab__basis">
            <p>
              本页按丝杠与螺母的单值几何轴向间隙估算反向空程，未计入接触弹性、导轨摩擦与全闭环光栅补偿；实际定位与动态跟随误差须在具体电机参数、负载惯量与轨迹工况下求解。
            </p>
            <dl>
              <div>
                <dt>反向换向空程 Δx₀</dt>
                <dd>{deadbandUm} μm</dd>
              </div>
              <div>
                <dt>单侧对称半死区 ±Δx₀ / 2</dt>
                <dd>±{halfBandUm.toFixed(1)} μm</dd>
              </div>
              <div>
                <dt>每度转角对应线位移 p / 360°</dt>
                <dd>{umPerDeg.toFixed(2)} μm/°</dd>
              </div>
              <div>
                <dt>折算电机空转角 (Δx₀ / p) × 360°</dt>
                <dd>{lostMotionDeg.toFixed(3)}°</dd>
              </div>
            </dl>
            <p>
              间隙消除后，滑台的加速与减速响应取决于电机内部定子电感、转子转动惯量与轴承阻尼。点击「组装电机选件」更换内部部件并对比 100 ms 阶跃位移。
            </p>
          </div>
        </div>
      </details>
    </section>
  );
}
