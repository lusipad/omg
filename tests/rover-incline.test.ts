import { describe, expect, it } from "vitest";
import { calculateRoverIncline } from "../src/lib/rover-incline";

describe("爬坡车静力估算", () => {
  it("按附着上限判定默认四驱车在 24° 到 25° 之间达到零余量", () => {
    const before = calculateRoverIncline(24, 4, 0.45);
    expect(before.availableN).toBe(before.frictionN);
    expect(before.criticalDeg).toBeCloseTo(24.2277, 4);
    expect(before.reserveN).toBeCloseTo(0.10348, 5);
    expect(calculateRoverIncline(25, 4, 0.45).reserveN).toBeCloseTo(-0.35087, 5);
  });

  it("高附着双驱工况受电机转矩限制", () => {
    const onFlat = calculateRoverIncline(0, 2, 1.5);
    expect(onFlat.availableN).toBe(onFlat.motorN);
    expect(onFlat.availableN).toBeCloseTo(13.3333, 4);
    expect(onFlat.criticalDeg).toBeCloseTo(34.16896, 5);
  });

  it("零驱平地无牵引余量，上坡余量为负且无主动爬坡临界角", () => {
    expect(calculateRoverIncline(0, 0, 0.45)).toMatchObject({ availableN: 0, reserveN: 0, criticalDeg: null });
    expect(calculateRoverIncline(10, 0, 0.45).reserveN).toBeCloseTo(-4.12244, 5);
  });
});
