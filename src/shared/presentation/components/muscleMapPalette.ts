export interface MuscleMapToneStyle {
  dot: string;
  dotPing: string;
  line: string;
  badge: "info" | "success" | "warning" | "danger" | "outline" | "surface";
  barFill: string;
  barText: string;
}

export const MUSCLE_MAP_PALETTE = {
  neutral: {
    dot: "bg-white/30 border-white/50",
    dotPing: "bg-white/30",
    line: "rgba(255,255,255,0.25)",
    badge: "surface",
    barFill: "bg-white/40",
    barText: "text-muted-foreground",
  },
  dim: {
    dot: "bg-zinc-600 border-zinc-400",
    dotPing: "bg-zinc-600",
    line: "rgba(255,255,255,0.35)",
    badge: "surface",
    barFill: "bg-white/30",
    barText: "text-muted-foreground",
  },
  muted: {
    dot: "bg-zinc-500 border-zinc-300",
    dotPing: "bg-zinc-500",
    line: "rgba(255,255,255,0.45)",
    badge: "surface",
    barFill: "bg-white/40",
    barText: "text-muted-foreground",
  },
  subtle: {
    dot: "bg-zinc-400 border-zinc-200",
    dotPing: "bg-zinc-400",
    line: "rgba(255,255,255,0.55)",
    badge: "surface",
    barFill: "bg-white/45",
    barText: "text-muted-foreground",
  },
  light: {
    dot: "bg-zinc-300 border-white/70",
    dotPing: "bg-zinc-300",
    line: "rgba(255,255,255,0.75)",
    badge: "outline",
    barFill: "bg-white/55",
    barText: "text-foreground",
  },
  emeraldSoft: {
    dot: "bg-emerald-400 border-emerald-200",
    dotPing: "bg-emerald-400",
    line: "#34d399",
    badge: "success",
    barFill: "bg-emerald-400",
    barText: "text-emerald-400",
  },
  emerald: {
    dot: "bg-emerald-500 border-emerald-300",
    dotPing: "bg-emerald-500",
    line: "#10b981",
    badge: "success",
    barFill: "bg-emerald-500",
    barText: "text-emerald-400",
  },
  primary: {
    dot: "bg-primary border-primary/80",
    dotPing: "bg-primary",
    line: "var(--color-primary)",
    badge: "info",
    barFill: "bg-primary",
    barText: "text-primary",
  },
  orangeSoft: {
    dot: "bg-orange-400 border-orange-200",
    dotPing: "bg-orange-400",
    line: "#fb923c",
    badge: "warning",
    barFill: "bg-orange-400",
    barText: "text-orange-400",
  },
  orange: {
    dot: "bg-orange-500 border-orange-300",
    dotPing: "bg-orange-500",
    line: "#f97316",
    badge: "warning",
    barFill: "bg-orange-500",
    barText: "text-orange-400",
  },
  red: {
    dot: "bg-red-500 border-red-300 animate-pulse",
    dotPing: "bg-red-500",
    line: "#ef4444",
    badge: "danger",
    barFill: "bg-red-500",
    barText: "text-red-400",
  },
} as const satisfies Record<string, MuscleMapToneStyle>;
