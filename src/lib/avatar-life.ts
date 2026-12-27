import type { AvatarAccessory } from "./workspace";

export type AvatarMood = "default" | "happy" | "studying" | "sleepy" | "celebrating";

export type AccessoryUnlock = {
  id: AvatarAccessory;
  label: string;
  description: string;
  requiredSessions: number;
  requiredStreak: number;
  unlocked: boolean;
};

export function resolveAvatarMood(params: {
  now?: Date;
  focusActive?: boolean;
  recentlyCompletedFocus?: boolean;
  sleeping?: boolean;
  voiceState?: "ready" | "listening" | "thinking" | "speaking";
}): AvatarMood {
  if (params.recentlyCompletedFocus) return "celebrating";
  if (params.focusActive) return "studying";
  if (params.sleeping) return "sleepy";
  if (params.voiceState === "speaking") return "happy";

  const now = params.now ?? new Date();
  const hour = now.getHours();
  if (hour >= 23 || hour < 5) return "sleepy";
  return "default";
}

export function getUnlockedAccessories(
  totalSessions: number,
  currentStreak: number,
): AccessoryUnlock[] {
  return [
    {
      id: "none",
      label: "Clean",
      description: "Signature streamlined BuddyX silhouette",
      requiredSessions: 0,
      requiredStreak: 0,
      unlocked: true,
    },
    {
      id: "headphones",
      label: "Lo-Fi Headphones",
      description: "Unlocked at start · cozy study-buddy gear",
      requiredSessions: 0,
      requiredStreak: 0,
      unlocked: true,
    },
    {
      id: "glasses",
      label: "Smart Glasses",
      description: "Complete 1 Focus session to unlock",
      requiredSessions: 1,
      requiredStreak: 0,
      unlocked: totalSessions >= 1,
    },
    {
      id: "halo",
      label: "Focus Halo",
      description: "Complete 3 Focus sessions to unlock",
      requiredSessions: 3,
      requiredStreak: 0,
      unlocked: totalSessions >= 3,
    },
    {
      id: "crown",
      label: "Champion Crown",
      description: "Complete 5 sessions or 3-day Focus streak",
      requiredSessions: 5,
      requiredStreak: 3,
      unlocked: totalSessions >= 5 || currentStreak >= 3,
    },
  ];
}

export function updateFocusStreakStats(
  current: { totalSessions: number; currentStreak: number; lastFocusDate: string },
  todayIsoDate: string,
): { totalSessions: number; currentStreak: number; lastFocusDate: string } {
  const nextTotal = (current.totalSessions || 0) + 1;
  if (!current.lastFocusDate) {
    return { totalSessions: nextTotal, currentStreak: 1, lastFocusDate: todayIsoDate };
  }
  if (current.lastFocusDate === todayIsoDate) {
    return {
      totalSessions: nextTotal,
      currentStreak: Math.max(1, current.currentStreak || 1),
      lastFocusDate: todayIsoDate,
    };
  }
  const prevMs = new Date(`${current.lastFocusDate}T00:00:00Z`).getTime();
  const todayMs = new Date(`${todayIsoDate}T00:00:00Z`).getTime();
  const diffDays =
    Number.isFinite(prevMs) && Number.isFinite(todayMs)
      ? Math.round((todayMs - prevMs) / 86_400_000)
      : 99;
  const nextStreak = diffDays === 1 ? (current.currentStreak || 0) + 1 : 1;
  return {
    totalSessions: nextTotal,
    currentStreak: nextStreak,
    lastFocusDate: todayIsoDate,
  };
}
