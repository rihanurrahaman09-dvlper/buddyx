export type TimeOfDayBucket = "morning" | "noon" | "afternoon" | "evening" | "night";

export type RegionInfo = {
  city: string;
  countryQuery: string;
  label: string;
};

const KNOWN_TIMEZONES: Record<string, RegionInfo> = {
  "Asia/Dhaka": { city: "Dhaka", countryQuery: "Bangladesh", label: "Dhaka, Bangladesh" },
  "Asia/Kolkata": { city: "Kolkata", countryQuery: "India", label: "Kolkata, India" },
  "Asia/Karachi": { city: "Karachi", countryQuery: "Pakistan", label: "Karachi, Pakistan" },
  "Asia/Dubai": { city: "Dubai", countryQuery: "UAE", label: "Dubai, UAE" },
  "Asia/Tokyo": { city: "Tokyo", countryQuery: "Japan", label: "Tokyo, Japan" },
  "Asia/Singapore": { city: "Singapore", countryQuery: "Singapore", label: "Singapore" },
  "Europe/London": { city: "London", countryQuery: "United Kingdom", label: "London, UK" },
  "Europe/Paris": { city: "Paris", countryQuery: "France", label: "Paris, France" },
  "Europe/Berlin": { city: "Berlin", countryQuery: "Germany", label: "Berlin, Germany" },
  "America/New_York": { city: "New York", countryQuery: "United States", label: "New York, US" },
  "America/Chicago": { city: "Chicago", countryQuery: "United States", label: "Chicago, US" },
  "America/Los_Angeles": {
    city: "Los Angeles",
    countryQuery: "United States",
    label: "Los Angeles, US",
  },
  "America/Toronto": { city: "Toronto", countryQuery: "Canada", label: "Toronto, Canada" },
  "Australia/Sydney": { city: "Sydney", countryQuery: "Australia", label: "Sydney, Australia" },
};

export function getTimeOfDayBucket(hour: number): TimeOfDayBucket {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h >= 5 && h < 11) return "morning";
  if (h >= 11 && h < 13) return "noon";
  if (h >= 13 && h < 17) return "afternoon";
  if (h >= 17 && h < 21) return "evening";
  return "night";
}

export function getLocalHourInTimezone(tz: string, date = new Date()): number {
  try {
    const formatted = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      hour12: false,
      timeZone: tz,
    }).format(date);
    const parsed = Number.parseInt(formatted, 10);
    if (Number.isFinite(parsed)) return parsed === 24 ? 0 : parsed;
  } catch {
    // fallback below
  }
  return date.getHours();
}

export function getLocalDateInTimezone(tz: string, date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: tz,
    }).format(date);
  } catch {
    return date.toLocaleDateString("en-CA");
  }
}

export function inferRegionFromTimezone(tz: string): RegionInfo {
  const clean = tz.trim();
  if (KNOWN_TIMEZONES[clean]) return KNOWN_TIMEZONES[clean];
  const segments = clean.split("/").filter(Boolean);
  const rawCity = (segments.at(-1) ?? "").replace(/_/g, " ").trim();
  const area = segments[0] ?? "";
  if (rawCity && rawCity.toUpperCase() !== "UTC") {
    return {
      city: rawCity,
      countryQuery: rawCity,
      label: area ? `${rawCity} (${area})` : rawCity,
    };
  }
  return { city: "your area", countryQuery: "world", label: "your region" };
}

export function greetingPrefixForBucket(bucket: TimeOfDayBucket): string {
  switch (bucket) {
    case "morning":
      return "Good morning";
    case "noon":
      return "Good noon";
    case "afternoon":
      return "Good afternoon";
    case "evening":
      return "Good evening";
    case "night":
      return "Good night";
  }
}

export function buildStartupWelcomeMessage(params: {
  name: string;
  tz: string;
  now?: Date;
  nextTask?: string | null;
  nextAlarmTitle?: string | null;
  nextAlarmTime?: string | null;
  headline?: string | null;
}): {
  bucket: TimeOfDayBucket;
  greeting: string;
  regionLabel: string;
  message: string;
} {
  const hour = getLocalHourInTimezone(params.tz, params.now);
  const bucket = getTimeOfDayBucket(hour);
  const region = inferRegionFromTimezone(params.tz);
  const greeting = `${greetingPrefixForBucket(bucket)}, ${params.name}!`;

  const parts: string[] = [greeting];

  if (params.nextAlarmTitle) {
    parts.push(
      `Next up: "${params.nextAlarmTitle}"${params.nextAlarmTime ? ` at ${params.nextAlarmTime}` : ""}.`,
    );
  } else if (params.nextTask) {
    parts.push(`Top priority today: "${params.nextTask}".`);
  }

  if (params.headline) {
    parts.push(`Update near ${region.city}: ${params.headline}.`);
  }

  return {
    bucket,
    greeting,
    regionLabel: region.label,
    message: parts.join(" "),
  };
}

export type StartupNewsCandidate = {
  title: string;
  source?: string;
  link?: string;
};

export function normalizeHeadlineSignature(title: string): string {
  return title
    .toLowerCase()
    .replace(/\s+-\s+[^-]+$/, "")
    .replace(/[^a-z0-9\u0980-\u09ff\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function selectUnseenNewsHeadline(
  candidates: readonly StartupNewsCandidate[],
  spokenTitlesToday: readonly string[],
): StartupNewsCandidate | null {
  const seen = new Set(spokenTitlesToday.map(normalizeHeadlineSignature).filter(Boolean));
  for (const item of candidates) {
    const norm = normalizeHeadlineSignature(item.title);
    if (!norm || norm.length < 8) continue;
    if (!seen.has(norm)) {
      return item;
    }
  }
  return null;
}

export function buildStartupBriefingVoice(params: {
  name: string;
  tz: string;
  now?: Date;
  urgentItems?: readonly string[];
  doItems?: readonly string[];
  dontItems?: readonly string[];
  unseenHeadline?: StartupNewsCandidate | null;
  preferredLanguage?: string | null;
}): {
  bucket: TimeOfDayBucket;
  regionLabel: string;
  speech: string;
  spokenHeadlineTitle: string | null;
} {
  const hour = getLocalHourInTimezone(params.tz, params.now);
  const bucket = getTimeOfDayBucket(hour);
  const region = inferRegionFromTimezone(params.tz);
  const lang = (params.preferredLanguage ?? "English").trim().toLowerCase();

  let greetingLine = `${greetingPrefixForBucket(bucket)}, ${params.name}!`;
  let urgentLabel = "Urgent priority:";
  let doLabel = "What to do:";
  let dontLabel = "Avoid today:";
  let newsLabel = `New today near ${region.city}:`;

  if (lang.includes("bangla") || lang.includes("bengali")) {
    greetingLine = `হ্যালো ${params.name}!`;
    urgentLabel = "জরুরি কাজ:";
    doLabel = "আজ যা করবেন:";
    dontLabel = "আজ যা এড়িয়ে চলবেন:";
    newsLabel = "আজকের নতুন খবর:";
  } else if (lang.includes("banglish")) {
    greetingLine = `Hey ${params.name}!`;
    urgentLabel = "Urgent kaj:";
    doLabel = "Ajke ja korbe:";
    dontLabel = "Ja korbe na:";
    newsLabel = "Ajker notun khobor:";
  } else if (lang.includes("hindi")) {
    greetingLine = `नमस्ते ${params.name}!`;
    urgentLabel = "जरूरी प्राथमिकता:";
    doLabel = "आज क्या करें:";
    dontLabel = "आज इससे बचें:";
    newsLabel = "आज की नई खबर:";
  } else if (lang.includes("arabic")) {
    greetingLine = `مرحبًا ${params.name}!`;
    urgentLabel = "أولوية عاجلة:";
    doLabel = "ما يجب فعله:";
    dontLabel = "تجنب اليوم:";
    newsLabel = "جديد اليوم:";
  } else if (lang.includes("spanish")) {
    greetingLine = `¡Hola ${params.name}!`;
    urgentLabel = "Prioridad urgente:";
    doLabel = "Qué hacer:";
    dontLabel = "Evita hoy:";
    newsLabel = "Novedad de hoy:";
  }

  const parts: string[] = [greetingLine];

  const urgents = (params.urgentItems ?? [])
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 2);
  if (urgents.length > 0) {
    parts.push(`${urgentLabel} ${urgents.join(" and ")}.`);
  }

  const dos = (params.doItems ?? [])
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 2);
  if (dos.length > 0) {
    parts.push(`${doLabel} ${dos.join("; ")}.`);
  }

  const donts = (params.dontItems ?? [])
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 2);
  if (donts.length > 0) {
    parts.push(`${dontLabel} ${donts.join("; ")}.`);
  }

  let spokenHeadlineTitle: string | null = null;
  if (params.unseenHeadline?.title?.trim()) {
    spokenHeadlineTitle = params.unseenHeadline.title.trim();
    parts.push(`${newsLabel} ${spokenHeadlineTitle}.`);
  }

  return {
    bucket,
    regionLabel: region.label,
    speech: parts.join(" "),
    spokenHeadlineTitle,
  };
}

export const WELCOME_LAST_DATE_STORAGE_KEY = "buddyx:last-full-welcome-date";

export type WelcomeVisitMode = "full" | "short";

export function resolveWelcomeVisitMode(
  lastWelcomedDate: string | null | undefined,
  todayDate: string,
): WelcomeVisitMode {
  const prev = (lastWelcomedDate ?? "").trim();
  const today = todayDate.trim();
  if (!today) return "full";
  return prev === today ? "short" : "full";
}

export function buildShortWelcomeText(name: string, preferredLanguage?: string | null): string {
  const cleanName = name.trim() || "friend";
  const lang = (preferredLanguage ?? "English").trim().toLowerCase();
  if (lang.includes("bangla") || lang.includes("bengali")) {
    return `স্বাগতম, ${cleanName}!`;
  }
  if (lang.includes("hindi")) {
    return `स्वागत है, ${cleanName}!`;
  }
  if (lang.includes("arabic")) {
    return `مرحبًا بعودتك، ${cleanName}!`;
  }
  if (lang.includes("spanish")) {
    return `¡Bienvenido de nuevo, ${cleanName}!`;
  }
  return `Welcome back, ${cleanName}!`;
}
