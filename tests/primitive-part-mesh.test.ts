import { Box3, Vector3 } from "three";
import { expect, it } from "vitest";
import { primitiveBoundingBoxMm } from "../contracts/primitive-parts";
import { buildPrimitivePartPackage } from "../contracts/twin-device";
import { createPrimitivePartGroup, disposeGroupResources } from "../src/components/primitive-part-mesh";

it.each(["x", "y", "z"] as const)("轮胎纹路不改变 %s 轴车轮的装配尺寸与中心", (axis) => {
  const primitive = { shape: "cylinder", radiusMm: 42, lengthMm: 24, axis, finish: "rubber_grip" } as const;
  const wheel = createPrimitivePartGroup(buildPrimitivePartPackage({ model: "越野轮胎", primitive }));
  const bounds = new Box3().setFromObject(wheel, true);
  disposeGroupResources(wheel);

  const size = bounds.getSize(new Vector3()).toArray();
  expect(bounds.getCenter(new Vector3()).length()).toBeLessThan(0.001);
  primitiveBoundingBoxMm(primitive).forEach((mm, i) => expect(size[i]).toBeCloseTo(mm, 3));
});
