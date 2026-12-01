import type { PrimitiveFinish, PrimitivePartSpec } from "@contracts/primitive-parts";

export interface SandboxBlockIconProps {
  shape: PrimitivePartSpec["shape"] | "custom";
  finish?: PrimitiveFinish;
  blockId?: string;
  className?: string;
}

const FINISH_COLOR: Record<PrimitiveFinish, string> = {
  aluminum: "#cbd5e1",
  anodized_black: "#64748b",
  steel: "#94a3b8",
  brass: "#eab308",
  spindle_red: "#f87171",
  workpiece_alloy: "#a5b4fc",
  sensor_amber: "#fbbf24",
  rubber_grip: "#38bdf8",
  aerospace_white: "#f8fafc",
  pearl_crimson: "#b85270",
  concrete_gray: "#d2d7dd",
  curtain_glass: "#78a6c4",
};

export function SandboxBlockIcon({
  shape,
  finish,
  blockId,
  className = "size-8 shrink-0",
}: SandboxBlockIconProps) {
  const accent = finish ? FINISH_COLOR[finish] : "#5eead4";

  // Dedicated icons for atomic electromechanical primitives & pure effectors
  if (blockId === "bldc_motor") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="9" y="13" width="18" height="15" rx="3" fill="#0f172a" stroke="#64748b" strokeWidth="1.8" />
        <line x1="12" y1="18" x2="24" y2="18" stroke="#f59e0b" strokeWidth="1.5" strokeDasharray="3 1.5" />
        <rect x="15.5" y="5" width="5" height="8" rx="1.2" fill="#cbd5e1" stroke="#5eead4" strokeWidth="1.4" />
        <path d="M12 8a7 7 0 0 1 12 0" stroke="#5eead4" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }

  if (blockId === "hub_motor_y") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="8" y="9" width="14" height="18" rx="3" fill="#0f172a" stroke="#64748b" strokeWidth="1.8" />
        <rect x="22" y="15" width="9" height="6" rx="1.5" fill="#cbd5e1" stroke="#5eead4" strokeWidth="1.4" />
        <circle cx="15" cy="18" r="3.5" fill="#1e293b" stroke="#f59e0b" strokeWidth="1.5" />
      </svg>
    );
  }

  if (blockId === "gimbal_servo") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="9" y="12" width="18" height="13" rx="2.5" fill="#422006" stroke="#eab308" strokeWidth="1.8" />
        <circle cx="18" cy="18.5" r="3.2" fill="#0f172a" stroke="#fde047" strokeWidth="1.5" />
        <path d="M11 8a11 11 0 0 1 14 0" stroke="#fde047" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }

  if (blockId === "linear_actuator") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="13" y="14" width="10" height="17" rx="2" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.8" />
        <rect x="15.5" y="5" width="5" height="9" rx="1" fill="#e2e8f0" stroke="#5eead4" strokeWidth="1.3" />
        <path d="M18 4v5M15.5 6.5 18 4l2.5 2.5" stroke="#5eead4" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (blockId === "gimbal_yoke") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <circle cx="18" cy="18" r="11" fill="none" stroke="#cbd5e1" strokeWidth="3.2" />
        <circle cx="18" cy="18" r="5" fill="#0f172a" stroke="#5eead4" strokeWidth="1.4" strokeDasharray="2.5 2" />
      </svg>
    );
  }

  if (blockId === "pump_impeller") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <circle cx="18" cy="18" r="10.5" fill="#422006" stroke="#eab308" strokeWidth="1.8" />
        <path d="M18 18c2-5 6-6 8-4M18 18c5 2 6 6 4 8M18 18c-2 5-6 6-8 4M18 18c-5-2-6-6-4-8" stroke="#fde047" strokeWidth="1.7" strokeLinecap="round" />
        <circle cx="18" cy="18" r="2.6" fill="#0f172a" stroke="#fef08a" strokeWidth="1.2" />
      </svg>
    );
  }

  if (blockId === "laval_nozzle") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <path d="M14 6h8l-1.5 6 5.5 14H10l5.5-14L14 6Z" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M12 29h12" stroke="#64748b" strokeWidth="1.4" strokeDasharray="2.5 2" strokeLinecap="round" />
      </svg>
    );
  }

  if (blockId === "passive_wheel" || (shape === "cylinder" && finish === "rubber_grip")) {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <circle cx="18" cy="18" r="12" fill="#0f172a" stroke="#38bdf8" strokeWidth="3.2" strokeDasharray="4 2.2" />
        <circle cx="18" cy="18" r="5.5" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.6" />
        <circle cx="18" cy="18" r="1.8" fill="#64748b" />
      </svg>
    );
  }

  if (blockId === "passive_blade") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <ellipse cx="11" cy="18" rx="7.5" ry="2.6" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.6" />
        <ellipse cx="25" cy="18" rx="7.5" ry="2.6" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.6" />
        <circle cx="18" cy="18" r="2.8" fill="#0f172a" stroke="#64748b" strokeWidth="1.4" />
      </svg>
    );
  }

  if (blockId === "pneumatic_cylinder") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="11" y="13" width="14" height="18" rx="2.5" fill="#1e293b" stroke="#cbd5e1" strokeWidth="1.8" />
        <rect x="16" y="4" width="4" height="9" rx="1" fill="#e2e8f0" stroke="#38bdf8" strokeWidth="1.3" />
        <line x1="11" y1="18" x2="8" y2="18" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" />
        <line x1="11" y1="26" x2="8" y2="26" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }

  if (blockId === "rotary_indexer") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <circle cx="18" cy="18" r="12" fill="#1e293b" stroke="#cbd5e1" strokeWidth="1.8" />
        <circle cx="18" cy="10" r="1.8" fill="#5eead4" />
        <circle cx="26" cy="18" r="1.8" fill="#5eead4" />
        <circle cx="18" cy="26" r="1.8" fill="#5eead4" />
        <circle cx="10" cy="18" r="1.8" fill="#5eead4" />
        <circle cx="18" cy="18" r="3.2" fill="#0f172a" stroke="#94a3b8" strokeWidth="1.4" />
      </svg>
    );
  }

  if (blockId === "photo_probe_sensor") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="7" y="12" width="12" height="12" rx="2" fill="#451a03" stroke="#fbbf24" strokeWidth="1.8" />
        <line x1="19" y1="18" x2="30" y2="18" stroke="#f43f5e" strokeWidth="1.6" strokeDasharray="2.5 2" />
        <circle cx="30" cy="18" r="2.2" fill="#f43f5e" />
      </svg>
    );
  }

  if (blockId === "vacuum_suction") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="15" y="6" width="6" height="9" rx="1.2" fill="#94a3b8" />
        <path d="M13 15h10l5 11H8l5-11Z" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.8" strokeLinejoin="round" />
        <line x1="10" y1="29" x2="26" y2="29" stroke="#5eead4" strokeWidth="1.5" strokeDasharray="3 2" />
      </svg>
    );
  }

  // Layer 1: Motor-from-Zero atomic parts
  if (blockId === "motor_atom_stator") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <circle cx="18" cy="18" r="12.5" fill="#1e293b" stroke="#94a3b8" strokeWidth="2" />
        <circle cx="18" cy="18" r="7" fill="#0f172a" stroke="#64748b" strokeWidth="1.8" strokeDasharray="3 1.8" />
        <path d="M18 5.5v3M18 27.5v3M5.5 18h3M27.5 18h3" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }

  if (blockId === "motor_atom_windings") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <circle cx="18" cy="18" r="11" fill="none" stroke="#d97706" strokeWidth="4.2" strokeDasharray="5 2.4" />
        <circle cx="18" cy="18" r="6" fill="#0f172a" stroke="#fde047" strokeWidth="1.3" />
      </svg>
    );
  }

  if (blockId === "motor_atom_rotor_pm") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="16" y="4" width="4" height="28" rx="1.2" fill="#cbd5e1" />
        <rect x="11" y="11" width="7" height="14" rx="1.5" fill="#7f1d1d" stroke="#f87171" strokeWidth="1.5" />
        <rect x="18" y="11" width="7" height="14" rx="1.5" fill="#0c4a6e" stroke="#38bdf8" strokeWidth="1.5" />
      </svg>
    );
  }

  if (blockId === "motor_atom_bearing") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="6" y="6" width="24" height="24" rx="5" fill="#1e293b" stroke="#cbd5e1" strokeWidth="1.7" />
        <circle cx="18" cy="18" r="8" fill="#0f172a" stroke="#94a3b8" strokeWidth="1.6" />
        <circle cx="18" cy="18" r="4" fill="#0f172a" stroke="#5eead4" strokeWidth="1.6" />
        <circle cx="18" cy="11.8" r="1.1" fill="#e2e8f0" />
        <circle cx="24.2" cy="18" r="1.1" fill="#e2e8f0" />
        <circle cx="18" cy="24.2" r="1.1" fill="#e2e8f0" />
        <circle cx="11.8" cy="18" r="1.1" fill="#e2e8f0" />
      </svg>
    );
  }

  if (blockId === "motor_atom_hall") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="6" y="13" width="24" height="10" rx="2" fill="#451a03" stroke="#fbbf24" strokeWidth="1.6" />
        <rect x="9" y="15.5" width="4" height="5" rx="0.8" fill="#fde047" />
        <rect x="16" y="15.5" width="4" height="5" rx="0.8" fill="#fde047" />
        <rect x="23" y="15.5" width="4" height="5" rx="0.8" fill="#fde047" />
      </svg>
    );
  }

  if (blockId === "motor_atom_esc") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="6" y="8" width="24" height="20" rx="3" fill="#0f172a" stroke="#5eead4" strokeWidth="1.6" />
        <rect x="12" y="13" width="12" height="10" rx="1.5" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.3" />
        <path d="M9 12h2M9 18h2M9 24h2M25 12h2M25 18h2M25 24h2" stroke="#eab308" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }

  // Layer 2: Energy, Propellant & Heatsink blocks
  if (blockId === "energy_battery_6s" || blockId === "energy_battery_hv") {
    const isHv = blockId === "energy_battery_hv";
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="6" y="10" width="22" height="16" rx="3" fill={isHv ? "#1e1b4b" : "#064e3b"} stroke={isHv ? "#818cf8" : "#34d399"} strokeWidth="1.8" />
        <rect x="28" y="14.5" width="3" height="7" rx="1" fill={isHv ? "#a5b4fc" : "#6ee7b7"} />
        <path d="M18 13l-3 5h4l-2 5" stroke="#fde047" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (blockId === "energy_propellant_tank") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="10" y="5" width="16" height="26" rx="6" fill="#0f172a" stroke="#e2e8f0" strokeWidth="1.8" />
        <rect x="11.5" y="16" width="13" height="13.5" rx="4.5" fill="#0284c7" fillOpacity="0.65" />
        <line x1="11" y1="16" x2="25" y2="16" stroke="#38bdf8" strokeWidth="1.5" />
      </svg>
    );
  }

  if (blockId === "energy_heatsink_fin") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="6" y="23" width="24" height="5" rx="1.2" fill="#334155" stroke="#cbd5e1" strokeWidth="1.6" />
        <path d="M9 23V10M13.5 23V10M18 23V10M22.5 23V10M27 23V10" stroke="#94a3b8" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    );
  }

  // Layer 3: Sensor atomic blocks
  if (blockId === "sensor_imu_6dof") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="8" y="9" width="20" height="18" rx="3" fill="#451a03" stroke="#fbbf24" strokeWidth="1.8" />
        <path d="M18 18V12M18 18h6M18 18l-4.5 4" stroke="#5eead4" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="18" cy="18" r="2" fill="#fde047" />
      </svg>
    );
  }

  if (blockId === "sensor_altimeter_lidar") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="11" y="6" width="14" height="11" rx="2.5" fill="#451a03" stroke="#fbbf24" strokeWidth="1.8" />
        <path d="M15 17l-4 12M21 17l4 12M18 17v12" stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="2.5 2" strokeLinecap="round" />
        <line x1="9" y1="30" x2="27" y2="30" stroke="#94a3b8" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }

  if (blockId === "sensor_rotary_encoder") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <circle cx="18" cy="18" r="11" fill="#0f172a" stroke="#64748b" strokeWidth="1.8" />
        <circle cx="18" cy="18" r="7.5" fill="none" stroke="#5eead4" strokeWidth="2.2" strokeDasharray="2.2 2.2" />
        <circle cx="18" cy="18" r="2.8" fill="#fbbf24" />
      </svg>
    );
  }

  if (blockId === "grid_fin") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="8" y="8" width="20" height="20" rx="2" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.8" />
        <path d="M14 8v20M22 8v20M8 14h20M8 22h20" stroke="#cbd5e1" strokeWidth="1.2" />
      </svg>
    );
  }

  if (blockId === "passive_hinge") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <circle cx="18" cy="18" r="9.5" fill="#422006" stroke="#eab308" strokeWidth="2" />
        <circle cx="18" cy="18" r="3.5" fill="#0f172a" stroke="#fde047" strokeWidth="1.5" />
        <path d="M9 11a12 12 0 0 1 18 0" stroke="#5eead4" strokeWidth="1.6" strokeLinecap="round" strokeDasharray="2.5 2" />
      </svg>
    );
  }

  if (blockId === "link_rod") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="4" y="13" width="28" height="10" rx="5" fill="#1e293b" stroke="#cbd5e1" strokeWidth="1.8" />
        <circle cx="9.5" cy="18" r="2.5" fill="#0f172a" stroke="#5eead4" strokeWidth="1.6" />
        <circle cx="26.5" cy="18" r="2.5" fill="#0f172a" stroke="#5eead4" strokeWidth="1.6" />
      </svg>
    );
  }

  if (shape === "sphere") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <circle cx="18" cy="18" r="11.5" fill={finish === "pearl_crimson" ? "#592133" : "#1e293b"} stroke={accent} strokeWidth="1.8" />
        <ellipse cx="18" cy="18" rx="11.5" ry="4" stroke="#f8fafc" strokeWidth="1.2" strokeOpacity="0.7" />
      </svg>
    );
  }

  if (shape === "cone") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <path d="M18 5 28 29H8L18 5Z" fill="#1e293b" stroke={accent} strokeWidth="1.8" strokeLinejoin="round" />
        <ellipse cx="18" cy="29" rx="10" ry="2.5" stroke={accent} strokeWidth="1.2" />
      </svg>
    );
  }

  if (blockId === "gripper_finger") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="7" y="7" width="22" height="6" rx="2" fill="#334155" stroke="#94a3b8" strokeWidth="1.5" />
        <path d="M12 13v13l3 3M24 13v13l-3 3" stroke="#38bdf8" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="14" y="21" width="8" height="7" rx="1.2" fill="#f59e0b" fillOpacity="0.35" stroke="#fbbf24" strokeWidth="1.3" />
      </svg>
    );
  }

  // Distinction among "box" shapes based on blockId or finish
  if (blockId === "limit_switch" || finish === "sensor_amber") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="6" y="10" width="20" height="16" rx="3" fill="#451a03" stroke="#f59e0b" strokeWidth="1.8" />
        <circle cx="23" cy="14" r="2.5" fill="#fbbf24" />
        <path d="M26 18h5M6 21H2" stroke="#f59e0b" strokeWidth="2" strokeLinecap="round" />
        <path d="M12 15v6M16 15v6" stroke="#fde68a" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }

  if (blockId === "rotary_y" || finish === "brass") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="8" y="11" width="20" height="14" rx="3" fill="#422006" stroke="#eab308" strokeWidth="1.8" />
        <circle cx="18" cy="18" r="4" fill="#eab308" />
        <path d="M10 8a11 11 0 0 1 16 0" stroke="#fde047" strokeWidth="1.8" strokeLinecap="round" />
        <path d="m24 5 2 3-3.5.5" stroke="#fde047" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (blockId === "gripper_tip" || (shape === "box" && finish === "spindle_red")) {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <rect x="10" y="6" width="16" height="10" rx="2.5" fill="#450a0a" stroke="#f87171" strokeWidth="1.8" />
        <path d="M13 16v9l3 4M23 16v9l-3 4" stroke="#fca5a5" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="18" cy="29" r="2" fill="#f97316" />
      </svg>
    );
  }

  if (blockId === "workpiece_block" || finish === "workpiece_alloy") {
    return (
      <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
        <polygon points="18,6 30,12 18,18 6,12" fill="#312e81" stroke="#a5b4fc" strokeWidth="1.6" />
        <polygon points="6,12 18,18 18,29 6,23" fill="#1e1b4b" stroke="#818cf8" strokeWidth="1.6" />
        <polygon points="30,12 18,18 18,29 30,23" fill="#272462" stroke="#818cf8" strokeWidth="1.6" />
      </svg>
    );
  }

  switch (shape) {
    case "extrusion_profile":
      return (
        <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
          <rect x="5" y="10" width="26" height="16" rx="2" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.8" />
          <line x1="5" y1="15" x2="31" y2="15" stroke="#38bdf8" strokeWidth="1.3" strokeOpacity="0.8" />
          <line x1="5" y1="21" x2="31" y2="21" stroke="#38bdf8" strokeWidth="1.3" strokeOpacity="0.8" />
          <circle cx="9.5" cy="18" r="1.5" fill="#cbd5e1" />
          <circle cx="26.5" cy="18" r="1.5" fill="#cbd5e1" />
        </svg>
      );
    case "plate":
      return (
        <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
          <rect x="5" y="9" width="26" height="18" rx="3" fill="#1e293b" stroke="#cbd5e1" strokeWidth="1.8" />
          <circle cx="10" cy="14" r="1.7" fill="#5eead4" />
          <circle cx="26" cy="14" r="1.7" fill="#5eead4" />
          <circle cx="10" cy="22" r="1.7" fill="#5eead4" />
          <circle cx="26" cy="22" r="1.7" fill="#5eead4" />
          <rect x="13" y="15" width="10" height="6" rx="1" stroke="#94a3b8" strokeWidth="1.2" strokeDasharray="2 2" />
        </svg>
      );
    case "angle_bracket":
      return (
        <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
          <path d="M8 7h7v14h13v7H8V7Z" fill="#334155" stroke="#cbd5e1" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M15 11l9 10" stroke="#5eead4" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case "linear_rail_block":
      return (
        <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="21" width="28" height="6" rx="1.5" fill="#334155" stroke="#94a3b8" strokeWidth="1.6" />
          <rect x="11" y="11" width="14" height="11" rx="2" fill="#0f766e" stroke="#2dd4bf" strokeWidth="1.8" />
          <path d="M8 7h20m-20 0 3-2.5M8 7l3 2.5M28 7l-3-2.5M28 7l-3 2.5" stroke="#5eead4" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "cylinder":
      return (
        <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
          <ellipse cx="18" cy="13" rx="11" ry="5" fill="#1e293b" stroke="#38bdf8" strokeWidth="1.8" />
          <path d="M7 13v9c0 2.8 4.9 5 11 5s11-2.2 11-5v-9" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.8" />
          <path d="M10 6a12 6 0 0 1 16 0" stroke="#2dd4bf" strokeWidth="1.8" strokeLinecap="round" />
          <path d="m24.5 3.8 2 2.5-3 .6" stroke="#2dd4bf" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "lead_screw":
      return (
        <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="15" width="28" height="6" rx="2" fill="#334155" stroke="#cbd5e1" strokeWidth="1.5" />
          <path d="M9 15l3 6M15 15l3 6M21 15l3 6M27 15l3 6" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" />
          <rect x="13" y="11" width="10" height="14" rx="2" fill="#0d9488" fillOpacity="0.4" stroke="#5eead4" strokeWidth="1.6" />
        </svg>
      );
    case "servo_motor_body":
      return (
        <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
          <rect x="6" y="10" width="17" height="16" rx="2" fill="#1e293b" stroke="#60a5fa" strokeWidth="1.8" />
          <rect x="23" y="15" width="8" height="6" rx="1" fill="#94a3b8" stroke="#e2e8f0" strokeWidth="1.4" />
          <path d="M11 18h7M14.5 14.5v7" stroke="#60a5fa" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "spindle_cutter":
      return (
        <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
          <rect x="11" y="5" width="14" height="15" rx="2.5" fill="#450a0a" stroke="#f87171" strokeWidth="1.8" />
          <rect x="14" y="20" width="8" height="4" fill="#64748b" />
          <path d="M16 24v7l2 2 2-2v-7" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1.3" />
          <circle cx="18" cy="12" r="2.2" fill="#fca5a5" />
        </svg>
      );
    case "tube":
      return (
        <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
          <rect x="12" y="5" width="12" height="26" rx="4" fill="#1e293b" stroke="#cbd5e1" strokeWidth="1.8" />
          <ellipse cx="18" cy="8.5" rx="4.5" ry="2.2" fill="#0f172a" stroke="#5eead4" strokeWidth="1.4" />
          <circle cx="18" cy="25" r="2" fill="#5eead4" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
          <rect x="8" y="8" width="20" height="20" rx="3" fill="#1e293b" stroke={accent} strokeWidth="1.8" />
          <circle cx="18" cy="18" r="4" stroke={accent} strokeWidth="1.6" />
        </svg>
      );
  }
}
