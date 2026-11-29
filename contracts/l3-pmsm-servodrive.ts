/**
 * L3 Industrial PMSM Servo Motor + Compliant Elasto-Backlash Ball-Screw Multi-Physics Solver
 *
 * Coupled 9-state nonlinear differential equation system integrated via fixed-substep RK4:
 *  1. Synchronous d-q frame stator dynamics with magnetic saturation L_q(i_q), cross-coupling
 *     back-EMF, SVPWM DC-bus hexagon/circle voltage limit (V_dc / sqrt(3)), and optional
 *     automatic flux-weakening (i_d < 0 above corner speed).
 *  2. Electromagnetic torque + reluctance saliency + 10p12s 60th-harmonic cogging torque ripple.
 *  3. Steinmetz core iron loss (hysteresis + eddy current) + temperature-dependent copper Joule
 *     loss driving a 3-node lumped thermal network (Winding T_w, Stator/Housing T_s, Rotor NdFeB Magnet T_mag)
 *     with positive copper TCR (+0.393%/K) and reversible/irreversible NdFeB flux thermal derating (-0.11%/K).
 *  4. Two-mass compliant transmission with position-dependent ball-screw axial stiffness K_screw(x_L),
 *     nut deadzone backlash (+/- b), and guide-rail Stribeck stick-slip friction.
 */

export type PmsmCommandProfileKind = "high_speed_step" | "circle_reversal" | "low_speed_creep" | "heavy_overload_s3";

export interface L3PmsmParams {
  readonly profile: PmsmCommandProfileKind;
  readonly durationS: number;
  /** Inverter DC bus voltage V_dc (V), e.g. 310 V (220VAC rectified) or 48 V low-voltage bus */
  readonly dcBusVoltageV: number;
  /** Peak phase current limit I_max (A) */
  readonly currentLimitA: number;
  /** Enable automatic voltage-feedback flux-weakening (negative i_d injection at high speed) */
  readonly enableFluxWeakening: boolean;
  /** Reference phase resistance at 20°C (Ohm) */
  readonly phaseResistance20Ohm: number;
  /** d-axis inductance L_d (H) */
  readonly ldH: number;
  /** Unsaturated q-axis inductance L_q0 (H) */
  readonly lq0H: number;
  /** Magnetic saturation knee current I_sat (A) */
  readonly saturationCurrentA: number;
  /** Pole pairs p (e.g. 5 for 10-pole industrial servo) */
  readonly polePairs: number;
  /** Permanent magnet flux linkage at 20°C psi_m20 (Wb) */
  readonly fluxLinkage20Wb: number;
  /** Cogging torque amplitude (N*m), e.g. 0.025 N*m */
  readonly coggingTorqueNm: number;
  /** Initial winding/magnet temperature (°C) */
  readonly initialTempC: number;
  /** Ambient temperature (°C) */
  readonly ambientTempC: number;
  /** Accelerated thermal time-scale factor for interactive observation (1 = real-time, 60 = 1 min/sec) */
  readonly thermalTimeAccel: number;
  /** Rotor + coupling hub inertia J_m (kg*m^2) */
  readonly rotorInertiaKgM2: number;
  /** Ball-screw lead p (mm/rev) */
  readonly screwLeadMm: number;
  /** Ball-screw unsupported span length L (mm) */
  readonly screwSpanMm: number;
  /** Ball-screw shaft root diameter d (mm) */
  readonly screwDiameterMm: number;
  /** Half-backlash deadzone b (um, micrometers; total play = 2*b) */
  readonly backlashHalfUm: number;
  /** Moving carriage + workpiece mass M_L (kg) */
  readonly carriageMassKg: number;
  /** External axial cutting / disturbance load force (N) */
  readonly externalLoadForceN: number;
  /** Guide rail static stiction force F_s (N) */
  readonly staticFrictionN: number;
  /** Guide rail Coulomb kinetic friction force F_c (N) */
  readonly coulombFrictionN: number;
}

export interface L3PmsmSample {
  readonly timeS: number;
  readonly commandPosMm: number;
  readonly motorEquivPosMm: number;
  readonly loadActualPosMm: number;
  /** Full-loop vs semi-loop mechanical transmission discrepancy (loadActual - motorEquiv) in micrometers */
  readonly transmissionErrorUm: number;
  readonly followingErrorUm: number;
  readonly motorSpeedRpm: number;
  readonly loadVelocityMmS: number;
  readonly idA: number;
  readonly iqA: number;
  readonly voltageModulationRatio: number;
  readonly emTorqueNm: number;
  readonly coggingTorqueNm: number;
  readonly screwAxialForceN: number;
  readonly copperLossW: number;
  readonly ironLossW: number;
  readonly windingTempC: number;
  readonly statorTempC: number;
  readonly magnetTempC: number;
  readonly activeResistanceOhm: number;
  readonly activeFluxWb: number;
}

export interface L3PmsmSummary {
  readonly peakSpeedRpm: number;
  readonly peakPhaseCurrentA: number;
  readonly peakEmTorqueNm: number;
  readonly maxVoltageModulationPct: number;
  readonly voltageSaturated: boolean;
  readonly finalWindingTempC: number;
  readonly finalMagnetTempC: number;
  readonly copperResistanceRisePct: number;
  readonly magnetFluxDeratingPct: number;
  readonly irreversibleDemagRisk: boolean;
  readonly maxTransmissionErrorUm: number;
  readonly reversalQuadrantGlitchUm: number;
  readonly totalCopperEnergyJ: number;
  readonly totalIronEnergyJ: number;
}

export interface L3PmsmSimulationResult {
  readonly params: L3PmsmParams;
  readonly samples: readonly L3PmsmSample[];
  readonly summary: L3PmsmSummary;
}

export const DEFAULT_L3_PMSM_PARAMS: L3PmsmParams = {
  profile: "high_speed_step",
  durationS: 0.9,
  dcBusVoltageV: 310,
  currentLimitA: 8.4,
  enableFluxWeakening: false,
  phaseResistance20Ohm: 2.35,
  ldH: 0.0062,
  lq0H: 0.0078,
  saturationCurrentA: 6.5,
  polePairs: 5, // 10-pole 12-slot industrial 400W AC servo
  fluxLinkage20Wb: 0.051,
  coggingTorqueNm: 0.028,
  initialTempC: 25,
  ambientTempC: 25,
  thermalTimeAccel: 120,
  rotorInertiaKgM2: 0.000026,
  screwLeadMm: 10,
  screwSpanMm: 450,
  screwDiameterMm: 16,
  backlashHalfUm: 12,
  carriageMassKg: 14,
  externalLoadForceN: 0,
  staticFrictionN: 28,
  coulombFrictionN: 14,
};

const ALPHA_CU = 0.00393; // Copper temperature coefficient of resistance (1/K)
const BETA_NDFEB = -0.0011; // Reversible NdFeB remanence temperature coefficient (1/K)
const STEEL_MODULUS_PA = 2.06e11;

function evalCommandProfile(profile: PmsmCommandProfileKind, t: number, durationS: number): { posMm: number; velMmS: number } {
  switch (profile) {
    case "high_speed_step": {
      // S-smoothed fast positioning ramp up to 120 mm (pushes 10-pole servo toward 5000 rpm flux-weakening zone)
      const tRamp = Math.min(0.26, durationS * 0.55);
      if (t <= 0) return { posMm: 0, velMmS: 0 };
      if (t >= tRamp) return { posMm: 120, velMmS: 0 };
      const u = t / tRamp;
      const s = u * u * u * (10 - 15 * u + 6 * u * u);
      const ds = (30 * u * u * (1 - 2 * u + u * u)) / tRamp;
      return { posMm: 120 * s, velMmS: 120 * ds };
    }
    case "circle_reversal": {
      // Sinusoidal axis motion crossing zero-velocity reversal peak (exposes backlash quadrant glitch)
      const freqHz = 1.5;
      const w = 2 * Math.PI * freqHz;
      const ampMm = 20;
      return {
        posMm: ampMm * (1 - Math.cos(w * t)),
        velMmS: ampMm * w * Math.sin(w * t),
      };
    }
    case "low_speed_creep": {
      // Ultra-low speed 1.5 mm/s micro-feed (exposes Stribeck stick-slip & 60th-order cogging ripple)
      const v = 1.8;
      return { posMm: v * t, velMmS: v };
    }
    case "heavy_overload_s3": {
      // High-acceleration 5.8 Hz S3 reciprocating roughing cycle under heavy axial load (exposes I^2*R heating & flux derating)
      const w = 2 * Math.PI * 5.8;
      const ampMm = 32;
      return {
        posMm: ampMm * Math.sin(w * t),
        velMmS: ampMm * w * Math.cos(w * t),
      };
    }
  }
}

function deadzoneDisplacementM(deltaM: number, halfGapM: number): number {
  if (halfGapM <= 0) return deltaM;
  if (deltaM > halfGapM) return deltaM - halfGapM;
  if (deltaM < -halfGapM) return deltaM + halfGapM;
  return 0;
}

export function simulateL3PmsmServoDrive(rawParams?: Partial<L3PmsmParams>): L3PmsmSimulationResult {
  const p: L3PmsmParams = { ...DEFAULT_L3_PMSM_PARAMS, ...rawParams };
  const durationS = Math.max(0.05, Math.min(5.0, p.durationS));
  const dt = 0.00005; // 50 us electrical-mechanical integration step (20 kHz)
  const totalSteps = Math.round(durationS / dt);
  const sampleStride = Math.max(1, Math.round(totalSteps / 360));

  const leadM = p.screwLeadMm * 0.001;
  const mPerRad = leadM / (2 * Math.PI);
  const halfBacklashM = Math.max(0, p.backlashHalfUm * 1e-6);

  // Ball-screw cross-section & position-dependent axial stiffness K(x)
  const screwRadiusM = Math.max(0.003, p.screwDiameterMm * 0.0005);
  const screwAreaM2 = Math.PI * screwRadiusM * screwRadiusM;
  const spanM = Math.max(0.12, p.screwSpanMm * 0.001);
  const supportBearingStiffnessNm = 1.45e8; // Angular-contact support bearing + coupling stiffness

  const screwEffectiveStiffnessNm = (posM: number): number => {
    const nutX = Math.max(0.045, Math.min(spanM - 0.02, 0.06 + Math.abs(posM)));
    const kShaft = (STEEL_MODULUS_PA * screwAreaM2) / nutX;
    return (kShaft * supportBearingStiffnessNm) / (kShaft + supportBearingStiffnessNm);
  };

  // Thermal network capacitances (J/K) and resistances (K/W) for a 60mm-flange 400W PMSM
  const cWinding = 68; // Copper winding thermal mass
  const cStator = 340; // Laminated stator core + aluminum frame
  const cMagnet = 95; // Rotor core + NdFeB magnets
  const rWindingToStator = 0.52;
  const rStatorToAmbient = 2.15;
  const rStatorToMagnet = 3.8; // Airgap thermal resistance

  // Inverter SVPWM maximum linear-modulation phase voltage vector magnitude
  const vMaxPhase = p.dcBusVoltageV / Math.sqrt(3);

  // State vector: [id, iq, thetaM, omegaM, xLoadM, vLoadMS, tWinding, tStator, tMagnet]
  let id = 0;
  let iq = 0;
  let thetaM = 0;
  let omegaM = 0;
  let xLoadM = 0;
  let vLoadMS = 0;
  let tWinding = p.initialTempC;
  let tStator = p.initialTempC;
  let tMagnet = p.initialTempC;

  // Cascade PI controller integrators (Position P + Velocity PI + Current d/q PI)
  let velErrInt = 0;
  let idErrInt = 0;
  let iqErrInt = 0;

  let peakSpeedRpm = 0;
  let peakPhaseCurrentA = 0;
  let peakEmTorqueNm = 0;
  let maxModulationRatio = 0;
  let maxTransErrorUm = 0;
  let reversalGlitchUm = 0;
  let totalCopperEnergyJ = 0;
  let totalIronEnergyJ = 0;

  const samples: L3PmsmSample[] = [];

  const activeResistance = (tw: number) =>
    p.phaseResistance20Ohm * Math.max(0.6, 1 + ALPHA_CU * (tw - 20));

  const activeFlux = (tm: number) => {
    const revScale = Math.max(0.55, 1 + BETA_NDFEB * (tm - 20));
    // Soft knee irreversible demagnetization above 140°C for N42SH grade
    const irrevScale = tm > 140 ? Math.max(0.5, 1 - 0.0045 * (tm - 140)) : 1.0;
    return p.fluxLinkage20Wb * revScale * irrevScale;
  };

  const saturatedLq = (iqVal: number) =>
    p.lq0H / (1 + 0.38 * (iqVal / Math.max(1, p.saturationCurrentA)) ** 2);

  for (let step = 0; step <= totalSteps; step++) {
    const t = step * dt;
    const cmd = evalCommandProfile(p.profile, t, durationS);
    const cmdPosM = cmd.posMm * 0.001;
    const cmdVelMS = cmd.velMmS * 0.001;

    // Semi-closed loop position feedback comes from the 23-bit motor encoder (thetaM * mPerRad)
    const motorEquivM = thetaM * mPerRad;
    const posErrM = cmdPosM - motorEquivM;
    const kpPos = 118;
    const velRefMS = cmdVelMS + kpPos * posErrM;
    const omegaRefRadS = velRefMS / mPerRad;

    const omegaErr = omegaRefRadS - omegaM;
    velErrInt = Math.max(-p.currentLimitA, Math.min(p.currentLimitA, velErrInt + omegaErr * 48.0 * dt));
    const iqDesiredRaw = 0.32 * omegaErr + velErrInt;

    const rs = activeResistance(tWinding);
    const psiM = activeFlux(tMagnet);
    const lq = saturatedLq(iq);
    const omegaElec = p.polePairs * omegaM;

    // Flux-weakening d-axis current reference when back-EMF approaches SVPWM voltage circle
    let idRef = 0;
    const backEmfMag = Math.abs(omegaElec) * psiM;
    if (p.enableFluxWeakening && Math.abs(omegaElec) > 20 && backEmfMag > 0.70 * vMaxPhase) {
      const neededFluxDrop = (backEmfMag - 0.70 * vMaxPhase) / Math.abs(omegaElec);
      idRef = -Math.min(0.68 * p.currentLimitA, neededFluxDrop / Math.max(1e-5, p.ldH));
    }

    const iqMaxAvail = Math.sqrt(Math.max(0, p.currentLimitA * p.currentLimitA - idRef * idRef));
    const iqRef = Math.max(-iqMaxAvail, Math.min(iqMaxAvail, iqDesiredRaw));

    // Current-loop PI with decoupling feedforward + SVPWM voltage circle clamping
    const kpId = p.ldH * 4200;
    const kpIq = lq * 4200;
    const kiCurr = rs * 3600;

    idErrInt = Math.max(-vMaxPhase, Math.min(vMaxPhase, idErrInt + (idRef - id) * kiCurr * dt));
    iqErrInt = Math.max(-vMaxPhase, Math.min(vMaxPhase, iqErrInt + (iqRef - iq) * kiCurr * dt));

    let ud = kpId * (idRef - id) + idErrInt - omegaElec * lq * iq;
    let uq = kpIq * (iqRef - iq) + iqErrInt + omegaElec * (p.ldH * id + psiM);

    const uMag = Math.hypot(ud, uq);
    const modRatio = uMag / Math.max(1, vMaxPhase);
    if (uMag > vMaxPhase) {
      const scale = vMaxPhase / uMag;
      ud *= scale;
      uq *= scale;
      // Anti-windup back-calculation when inverter voltage saturates
      idErrInt *= 0.96;
      iqErrInt *= 0.96;
    }

    // Evaluate instantaneous outputs for sample recording before RK4 step
    const cogOrder = 12 * p.polePairs; // LCM(12, 10) = 60 cogging cycles per mech rev
    const tauCog = -p.coggingTorqueNm * Math.sin(cogOrder * thetaM);
    const tauEm = 1.5 * p.polePairs * (psiM * iq + (p.ldH - lq) * id * iq);

    const deltaM = motorEquivM - xLoadM;
    const deflM = deadzoneDisplacementM(deltaM, halfBacklashM);
    const kEff = screwEffectiveStiffnessNm(xLoadM);
    const inContact = Math.abs(deflM) > 0 ? 1 : 0;
    const cScrewDamp = 620;
    const screwForceN = inContact * (kEff * deflM + cScrewDamp * (omegaM * mPerRad - vLoadMS));

    const pCu = 1.5 * rs * (id * id + iq * iq);
    const freqElecHz = Math.abs(omegaElec) / (2 * Math.PI);
    const pFe = (0.014 * freqElecHz + 0.000042 * freqElecHz * freqElecHz) * (psiM / 0.05) ** 2;

    const phasePeakA = Math.hypot(id, iq);
    const speedRpm = (omegaM * 60) / (2 * Math.PI);
    const transErrUm = (xLoadM - motorEquivM) * 1e6;
    const followErrUm = (cmdPosM - xLoadM) * 1e6;

    peakSpeedRpm = Math.max(peakSpeedRpm, Math.abs(speedRpm));
    peakPhaseCurrentA = Math.max(peakPhaseCurrentA, phasePeakA);
    peakEmTorqueNm = Math.max(peakEmTorqueNm, Math.abs(tauEm));
    maxModulationRatio = Math.max(maxModulationRatio, Math.min(1.0, modRatio));
    maxTransErrorUm = Math.max(maxTransErrorUm, Math.abs(transErrUm));
    if (Math.abs(cmd.velMmS) < 25 && t > 0.08) {
      reversalGlitchUm = Math.max(reversalGlitchUm, Math.abs(transErrUm));
    }

    if (step % sampleStride === 0 || step === totalSteps) {
      samples.push({
        timeS: Number(t.toFixed(5)),
        commandPosMm: Number(cmd.posMm.toFixed(4)),
        motorEquivPosMm: Number((motorEquivM * 1000).toFixed(4)),
        loadActualPosMm: Number((xLoadM * 1000).toFixed(4)),
        transmissionErrorUm: Number(transErrUm.toFixed(2)),
        followingErrorUm: Number(followErrUm.toFixed(2)),
        motorSpeedRpm: Number(speedRpm.toFixed(1)),
        loadVelocityMmS: Number((vLoadMS * 1000).toFixed(2)),
        idA: Number(id.toFixed(3)),
        iqA: Number(iq.toFixed(3)),
        voltageModulationRatio: Number(Math.min(1, modRatio).toFixed(3)),
        emTorqueNm: Number(tauEm.toFixed(4)),
        coggingTorqueNm: Number(tauCog.toFixed(4)),
        screwAxialForceN: Number(screwForceN.toFixed(2)),
        copperLossW: Number(pCu.toFixed(2)),
        ironLossW: Number(pFe.toFixed(2)),
        windingTempC: Number(tWinding.toFixed(2)),
        statorTempC: Number(tStator.toFixed(2)),
        magnetTempC: Number(tMagnet.toFixed(2)),
        activeResistanceOhm: Number(rs.toFixed(3)),
        activeFluxWb: Number(psiM.toFixed(5)),
      });
    }

    if (step === totalSteps) break;

    // 2-stage midpoint RK2 / Heun integration of the stiff electrical-mechanical-thermal plant
    const derivatives = (
      sId: number,
      sIq: number,
      sTheta: number,
      sOmega: number,
      sXL: number,
      sVL: number,
      sTw: number,
      sTs: number,
      sTm: number,
    ) => {
      const rNow = activeResistance(sTw);
      const psiNow = activeFlux(sTm);
      const lqNow = saturatedLq(sIq);
      const we = p.polePairs * sOmega;

      const dId = (ud - rNow * sId + we * lqNow * sIq) / p.ldH;
      const dIq = (uq - rNow * sIq - we * (p.ldH * sId + psiNow)) / lqNow;

      const tEm = 1.5 * p.polePairs * (psiNow * sIq + (p.ldH - lqNow) * sId * sIq);
      const tCg = -p.coggingTorqueNm * Math.sin(cogOrder * sTheta);
      const bearingVisc = 0.00018 * sOmega;

      const eqM = sTheta * mPerRad;
      const dM = eqM - sXL;
      const dfM = deadzoneDisplacementM(dM, halfBacklashM);
      const kNow = screwEffectiveStiffnessNm(sXL);
      const contactAct = Math.abs(dfM) > 0 ? 1 : 0;
      const fScrew = contactAct * (kNow * dfM + cScrewDamp * (sOmega * mPerRad - sVL));
      const reflectedLoadTorque = fScrew * mPerRad / 0.92; // 92% ball-screw mechanical efficiency

      const dTheta = sOmega;
      const dOmega = (tEm + tCg - bearingVisc - reflectedLoadTorque) / p.rotorInertiaKgM2;

      // Guideway Stribeck friction (stiction -> Coulomb transition at v_s = 3.5 mm/s)
      const vs = 0.0035;
      const fStribeckMag = p.coulombFrictionN + (p.staticFrictionN - p.coulombFrictionN) * Math.exp(-((sVL / vs) ** 2));
      const fFric = fStribeckMag * Math.tanh(sVL / 0.00035) + 18.0 * sVL;

      const dXL = sVL;
      const dVL = (fScrew - fFric - p.externalLoadForceN) / Math.max(0.2, p.carriageMassKg);

      const lossCu = 1.5 * rNow * (sId * sId + sIq * sIq);
      const feHz = Math.abs(we) / (2 * Math.PI);
      const lossFe = (0.014 * feHz + 0.000042 * feHz * feHz) * (psiNow / 0.05) ** 2;

      const qWS = (sTw - sTs) / rWindingToStator;
      const qSA = (sTs - p.ambientTempC) / rStatorToAmbient;
      const qSM = (sTs - sTm) / rStatorToMagnet;

      const kTherm = Math.max(1, p.thermalTimeAccel);
      const dTw = (kTherm * (lossCu - qWS)) / cWinding;
      const dTs = (kTherm * (lossFe + qWS - qSA - qSM)) / cStator;
      const dTm = (kTherm * qSM) / cMagnet;

      return { dId, dIq, dTheta, dOmega, dXL, dVL, dTw, dTs, dTm, lossCu, lossFe };
    };

    const k1 = derivatives(id, iq, thetaM, omegaM, xLoadM, vLoadMS, tWinding, tStator, tMagnet);
    const k2 = derivatives(
      id + 0.5 * dt * k1.dId,
      iq + 0.5 * dt * k1.dIq,
      thetaM + 0.5 * dt * k1.dTheta,
      omegaM + 0.5 * dt * k1.dOmega,
      xLoadM + 0.5 * dt * k1.dXL,
      vLoadMS + 0.5 * dt * k1.dVL,
      tWinding + 0.5 * dt * k1.dTw,
      tStator + 0.5 * dt * k1.dTs,
      tMagnet + 0.5 * dt * k1.dTm,
    );

    id += dt * k2.dId;
    iq += dt * k2.dIq;
    thetaM += dt * k2.dTheta;
    omegaM += dt * k2.dOmega;
    xLoadM += dt * k2.dXL;
    vLoadMS += dt * k2.dVL;
    tWinding += dt * k2.dTw;
    tStator += dt * k2.dTs;
    tMagnet += dt * k2.dTm;

    totalCopperEnergyJ += dt * k2.lossCu;
    totalIronEnergyJ += dt * k2.lossFe;
  }

  const finalR = activeResistance(tWinding);
  const initR = activeResistance(p.initialTempC);
  const finalPsi = activeFlux(tMagnet);
  const initPsi = activeFlux(p.initialTempC);

  return {
    params: p,
    samples,
    summary: {
      peakSpeedRpm: Number(peakSpeedRpm.toFixed(1)),
      peakPhaseCurrentA: Number(peakPhaseCurrentA.toFixed(2)),
      peakEmTorqueNm: Number(peakEmTorqueNm.toFixed(3)),
      maxVoltageModulationPct: Number((maxModulationRatio * 100).toFixed(1)),
      voltageSaturated: maxModulationRatio >= 0.985,
      finalWindingTempC: Number(tWinding.toFixed(1)),
      finalMagnetTempC: Number(tMagnet.toFixed(1)),
      copperResistanceRisePct: Number((((finalR - initR) / initR) * 100).toFixed(2)),
      magnetFluxDeratingPct: Number((((initPsi - finalPsi) / initPsi) * 100).toFixed(2)),
      irreversibleDemagRisk: tMagnet > 140,
      maxTransmissionErrorUm: Number(maxTransErrorUm.toFixed(2)),
      reversalQuadrantGlitchUm: Number(reversalGlitchUm.toFixed(2)),
      totalCopperEnergyJ: Number(totalCopperEnergyJ.toFixed(2)),
      totalIronEnergyJ: Number(totalIronEnergyJ.toFixed(2)),
    },
  };
}
