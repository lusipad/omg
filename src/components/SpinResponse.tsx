import { memo, useState } from "react";
import { Download } from "lucide-react";
import { motorSpinCsv, type MotorSpinSample } from "@contracts/motor-spin";
import { downloadBlob } from "@/lib/download";
import AxisTrace from "./AxisTrace";
import { Button } from "./ui/button";

function SpinResponse({ samples, name = "电机空载试转" }: { samples: MotorSpinSample[]; name?: string }) {
  const [index, setIndex] = useState(5);
  const data = samples.map(s => ({ timeMs: s.timeMs, position: s.angleDeg, velocity: s.speedRpm, speed: s.speedRpm }));
  const cursor = samples[index];
  return <div className="space-y-3 border-t pt-4">
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <output className="font-mono">{cursor.timeMs} ms · {cursor.speedRpm.toFixed(2)} rpm · {cursor.currentA.toFixed(3)} A · {cursor.motorTorqueNm.toFixed(5)} N·m</output>
      <Button size="sm" variant="outline" onClick={() => downloadBlob(motorSpinCsv(samples), name + ".csv", "text/csv;charset=utf-8")}>
        <Download /> 导出试转 CSV
      </Button>
    </div>
    <AxisTrace data={data} metric="speed" cursor={data[index]} target={0} onSeek={setIndex} />
  </div>;
}

export default memo(SpinResponse);
