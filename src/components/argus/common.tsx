"use client";
/** Shared UI atoms for the ARGUS-X command center. */
import { forwardRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Panel({ title, actions, children, className, bodyClassName, accent }: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  accent?: string;
}) {
  return (
    <section className={cn("argus-panel flex min-h-0 shrink-0 flex-col", className)}>
      {title && (
        <header className="flex min-w-0 items-center justify-between gap-2 border-b border-[#14213A] px-3 py-2">
          <h2 className={cn("argus-panel-title min-w-0 truncate")} style={accent ? { ["--argus-cyan" as string]: accent } : undefined}>
            {title}
          </h2>
          <div className="flex max-w-[55%] shrink-0 items-center gap-1.5 overflow-hidden">{actions}</div>
        </header>
      )}
      <div className={cn("min-h-0 flex-1 px-3 py-2", bodyClassName)}>{children}</div>
    </section>
  );
}

export function StatusDot({ color, pulse = true, className }: {
  color: string; pulse?: boolean; className?: string;
}) {
  return (
    <span
      className={cn("inline-block h-1.5 w-1.5 rounded-full", pulse && "argus-pulse-dot", className)}
      style={{ background: color, color, boxShadow: `0 0 8px ${color}` }}
    />
  );
}

export function Chip({ children, color = "#8493A8", filled = false, className }: {
  children: ReactNode; color?: string; filled?: boolean; className?: string;
}) {
  return (
    <span
      className={cn(
        "argus-chip inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase",
        className,
      )}
      style={filled
        ? { background: color, color: "#04121C" }
        : { color, background: `${color}14`, border: `1px solid ${color}40` }}
    >
      {children}
    </span>
  );
}

export function EmptyState({ icon, title, hint }: {
  icon?: ReactNode; title: string; hint?: string;
}) {
  return (
    <div className="flex h-full min-h-[90px] flex-col items-center justify-center gap-1.5 text-center">
      {icon && <div className="text-[#2A3C5E]">{icon}</div>}
      <p className="text-[11px] font-medium tracking-wide text-[#5A6B85]">{title}</p>
      {hint && <p className="max-w-[220px] text-[10px] leading-relaxed text-[#3D4E6E]">{hint}</p>}
    </div>
  );
}

export function ConfidenceBar({ value, color = "#00D9FF" }: { value: number; color?: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="flex items-center gap-1.5">
      <div className="h-1 w-14 overflow-hidden rounded-full bg-[#152238]">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{ width: `${pct}%`, background: color, boxShadow: `0 0 6px ${color}90` }}
        />
      </div>
      <span className="argus-num text-[10px] text-[#8493A8]">{pct}%</span>
    </div>
  );
}

export function Toggle({ checked, onChange, label }: {
  checked: boolean; onChange: (v: boolean) => void; label: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      aria-pressed={checked}
      className={cn(
        "argus-chip flex items-center gap-1.5 rounded px-2 py-1 text-[10px] font-medium transition-colors",
        checked ? "bg-[#00D9FF1A] text-[#00D9FF] border border-[#00D9FF50]" : "bg-[#0E1830] text-[#6B7C97] border border-[#1B2942] hover:text-[#8493A8]",
      )}
    >
      <span
        className={cn("h-1.5 w-1.5 rounded-full transition-colors", checked ? "bg-[#00D9FF] shadow-[0_0_6px_#00D9FF]" : "bg-[#3A4A68]")}
      />
      {label}
    </button>
  );
}

export const IconBtn = forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; danger?: boolean }
>(function IconBtn({ className, active, danger, ...props }, ref) {
  return (
    <button
      ref={ref}
      {...props}
      className={cn(
        "inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[#8493A8] transition-all",
        "hover:border-[#1B2942] hover:bg-[#101A2A] hover:text-[#EAF2FF]",
        active && "border-[#00D9FF50] bg-[#00D9FF1A] text-[#00D9FF]",
        danger && "hover:text-[#FF4655]",
        "disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
    />
  );
});
