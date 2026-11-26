"use client";
/** Panel 5: Object Types — doughnut distribution from real detections. */
import { useMemo } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { PieChart as PieIcon } from "lucide-react";
import { useVisibleDataset } from "@/store/dashboard";
import { Panel, EmptyState } from "../common";

const COLORS: Record<string, string> = {
  person: "#39FF88",
  vehicle: "#FF4655",
  bicycle: "#00D9FF",
  other: "#B388FF",
};

export function ObjectTypesPanel() {
  const dataset = useVisibleDataset();

  const data = useMemo(() => {
    if (!dataset) return [];
    const t = dataset.totals;
    return [
      { name: "Person", value: t.people, color: COLORS.person },
      { name: "Vehicle", value: t.vehicles, color: COLORS.vehicle },
      { name: "Bicycle", value: t.bicycles, color: COLORS.bicycle },
      { name: "Other", value: t.other, color: COLORS.other },
    ].filter((d) => d.value > 0);
  }, [dataset]);

  const total = data.reduce((a, b) => a + b.value, 0);

  if (!dataset || data.length === 0) {
    return (
      <Panel title="OBJECT TYPES" className="min-h-[160px]">
        <EmptyState icon={<PieIcon size={20} />} title="No detections yet" />
      </Panel>
    );
  }

  return (
    <Panel title="OBJECT TYPES" accent="#B388FF">
      <div className="flex items-center gap-2">
        <div style={{ width: 118, height: 118 }} className="relative shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                dataKey="value"
                innerRadius={38}
                outerRadius={54}
                paddingAngle={3}
                strokeWidth={0}
                isAnimationActive={false}
              >
                {data.map((d) => (
                  <Cell key={d.name} fill={d.color} opacity={0.9} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{
                  background: "#0B1220F2", border: "1px solid #1B2942", borderRadius: 8,
                  fontSize: 10, color: "#EAF2FF",
                }}
                formatter={(value: number | string, name: string) => [
                  `${value} (${total ? Math.round((Number(value) / total) * 100) : 0}%)`,
                  name,
                ]}
              />
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="argus-num text-lg font-bold text-[#EAF2FF]">{total}</span>
            <span className="text-[8px] uppercase tracking-[0.18em] text-[#5A6B85]">objects</span>
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {data.map((d) => (
            <div key={d.name} className="flex items-center gap-2 text-[10.5px]">
              <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: d.color, boxShadow: `0 0 6px ${d.color}80` }} />
              <span className="flex-1 text-[#B9C6DB]">{d.name}</span>
              <span className="argus-num font-semibold" style={{ color: d.color }}>
                {total ? Math.round((d.value / total) * 100) : 0}%
              </span>
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}
