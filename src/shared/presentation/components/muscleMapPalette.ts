export interface MuscleMapToneStyle {
  dotColor: string;
  labelColor: string;
  isActive: boolean;
  pulse?: boolean;
  badge: "info" | "success" | "warning" | "danger" | "outline" | "surface";
  barFill: string;
  barText: string;
}

export const MUSCLE_MAP_PALETTE = {
  neutral: {
    dotColor: "#94a3b8",
    labelColor: "rgba(255, 255, 255, 0.50)",
    isActive: false,
    badge: "surface",
    barFill: "bg-white/40",
    barText: "text-muted-foreground",
  },
  dim: {
    dotColor: "#94a3b8",
    labelColor: "rgba(255, 255, 255, 0.50)",
    isActive: false,
    badge: "surface",
    barFill: "bg-white/30",
    barText: "text-muted-foreground",
  },
  muted: {
    dotColor: "#94a3b8",
    labelColor: "rgba(255, 255, 255, 0.50)",
    isActive: false,
    badge: "surface",
    barFill: "bg-white/40",
    barText: "text-muted-foreground",
  },
  subtle: {
    dotColor: "#94a3b8",
    labelColor: "rgba(255, 255, 255, 0.50)",
    isActive: false,
    badge: "surface",
    barFill: "bg-white/45",
    barText: "text-muted-foreground",
  },
  light: {
    dotColor: "rgba(255, 255, 255, 0.85)",
    labelColor: "rgba(255, 255, 255, 0.85)",
    isActive: true,
    badge: "outline",
    barFill: "bg-white/55",
    barText: "text-foreground",
  },
  emeraldSoft: {
    dotColor: "#34d399",
    labelColor: "#34d399",
    isActive: true,
    badge: "success",
    barFill: "bg-emerald-400",
    barText: "text-emerald-400",
  },
  emerald: {
    dotColor: "#34d399",
    labelColor: "#34d399",
    isActive: true,
    badge: "success",
    barFill: "bg-emerald-500",
    barText: "text-emerald-400",
  },
  primary: {
    dotColor: "var(--color-primary)",
    labelColor: "var(--color-primary)",
    isActive: true,
    badge: "info",
    barFill: "bg-primary",
    barText: "text-primary",
  },
  orangeSoft: {
    dotColor: "#fb923c",
    labelColor: "#fb923c",
    isActive: true,
    badge: "warning",
    barFill: "bg-orange-400",
    barText: "text-orange-400",
  },
  orange: {
    dotColor: "#fb923c",
    labelColor: "#fb923c",
    isActive: true,
    badge: "warning",
    barFill: "bg-orange-500",
    barText: "text-orange-400",
  },
  red: {
    dotColor: "#f87171",
    labelColor: "#f87171",
    isActive: true,
    pulse: true,
    badge: "danger",
    barFill: "bg-red-500",
    barText: "text-red-400",
  },
} as const satisfies Record<string, MuscleMapToneStyle>;
