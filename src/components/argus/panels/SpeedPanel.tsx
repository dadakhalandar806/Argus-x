"use client";
/** Panel 3: Speed Analysis — per-frame average / max speed (m/s) from tracking. */
import { useMemo } from "react";
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine,
} from "recharts";
import { Gauge } from "lucide-react";
import { useDashboard, useVisibleDataset } from "@/store/dashboard";
import { Panel, EmptyState } from "../common";
import { AnimatedNumber } from "@/hooks/useAnimatedNumber";

export function SpeedPanel() {
  const dataset = useVisibleDataset();
  const currentTime = useDashboard((s) => s.currentTime);

  const data = useMemo(() => {
    if (!dataset) return [];
    // full-clip series (reference-image style) with a live playhead marker
    return dataset.speeds.filter((s) => s.t <= Math.max(currentTime, 25) + 1);
  }, [dataset, currentTime]);

  const maxSeen = useMemo(() => {
    if (!dataset) return 0;
    return dataset.speeds.reduce((m, s) => Math.max(m, s.max), 0);
  }, [dataset]);

  const avgSeen = useMemo(() => {
    if (!dataset) return 0;
    const vals = dataset.speeds.filter((s) => s.count > 0).map((s) => s.avg);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  }, [dataset]);

  if (!dataset) {
    return (
      <Panel title="SPEED ANALYSIS" className="min-h-[160px]">
        <EmptyState icon={<Gauge size={20} />} title="No speed telemetry" hint="Speed estimates are derived from Kalman tracking output." />
      </Panel>
    );
  }

  return (
    <Panel
      title="SPEED ANALYSIS"
      accent="#00D9FF"
      actions={
        <div className="flex items-center gap-2 text-[9px]">
          <span className="text-[#5A6B85]">avg</span>
          <span className="argus-num font-bold text-[#00D9FF]"><AnimatedNumber value={avgSeen} decimals={2} /> m/s</span>
          <span className="text-[#5A6B85]">max</span>
          <span className="argus-num font-bold text-[#FF9F43]"><AnimatedNumber value={maxSeen} decimals={2} /> m/s</span>
        </div>
      }
    >
      <div style={{ height: 108 }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 6, right: 8, left: -22, bottom: 0 }}>
            <CartesianGrid stroke="#14213A" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="t"
              tick={false}
              axisLine={{ stroke: "#14213A" }}
            />
            <YAxis
              tick={{ fill: "#5A6B85", fontSize: 9 }}
              axisLine={false}
              tickLine={false}
              width={40}
              unit=""
            />
            <Tooltip
              contentStyle={{
                background: "#0B1220F2", border: "1px solid #1B2942", borderRadius: 8,
                fontSize: 10, color: "#EAF2FF",
              }}
              labelStyle={{ color: "#8493A8" }}
              formatter={(value: number | string, name: string) => [
                `${Number(value).toFixed(2)} m/s`,
                name === "avg" ? "average" : name === "max" ? "fastest" : name,
              ]}
              labelFormatter={(l) => `t = ${Number(l).toFixed(1)}s`}
            />
            <ReferenceLine y={dataset.settings_snapshot.speed_alert_mps ?? 4.4} stroke="#FF4655" strokeDasharray="4 4" strokeOpacity={0.55} />
            <ReferenceLine x={currentTime} stroke="#EAF2FF" strokeOpacity={0.35} strokeWidth={1} />
            <Line type="monotone" dataKey="avg" stroke="#00D9FF" strokeWidth={1.8} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="max" stroke="#FF9F43" strokeWidth={1.2} dot={false} strokeDasharray="3 2" isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[9px] text-[#5A6B85]">
        <span>full clip · white marker = playhead · dashed = alert threshold</span>
        <span className="argus-num whitespace-nowrap">alert &gt; {(dataset.settings_snapshot.speed_alert_mps ?? 4.4).toFixed(1)} m/s</span>
      </div>
    </Panel>
  );
}
