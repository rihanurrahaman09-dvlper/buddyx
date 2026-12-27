export const PREFERRED_LANGUAGE_STORAGE_KEY = "buddyx:preferred-language";

export const DEFAULT_LANGUAGE_PRESETS = [
  "Auto",
  "English",
  "Bangla",
  "Banglish",
  "Hindi",
  "Arabic",
  "Spanish",
] as const;

const BANGLA_SCRIPT_RE = /[\u0980-\u09ff]/;
const DEVANAGARI_SCRIPT_RE = /[\u0900-\u097f]/;
const ARABIC_SCRIPT_RE = /[\u0600-\u06ff]/;
const BANGLISH_WORDS_RE =
  /\b(ami|amar|amake|tumi|tomar|tomake|apni|apnar|kemon|bhalo|valo|korbo|koro|korchi|kortesi|hobe|hoyeche|kothay|keno|kobe|ki obostha|accha|achha|thik ache|dhonnobad|khub|ekhon|kal|ajke)\b/i;
const SPANISH_HINT_RE =
  /[áéíóúñ¿¡]|\b(hola|gracias|por favor|buenos dias|buenas noches|como estas|qué tal|necesito|recuerda|alarma|mañana)\b/i;

export function normalizePreferredLanguage(raw?: string | null): string {
  const clean = raw?.trim() ?? "";
  if (!clean) return "English";
  return clean.slice(0, 60);
}

export function readStoredPreferredLanguage(): string {
  if (typeof window === "undefined") return "English";
  try {
    return normalizePreferredLanguage(window.localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY));
  } catch {
    return "English";
  }
}

export function writeStoredPreferredLanguage(language?: string | null): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      PREFERRED_LANGUAGE_STORAGE_KEY,
      normalizePreferredLanguage(language),
    );
  } catch {
    // ignore storage errors
  }
}

export function resolveSpeechRecognitionLang(preferredLanguage?: string | null): string {
  const lower = (preferredLanguage ?? "").trim().toLowerCase();
  if (!lower || lower === "auto" || lower === "english") return "en-US";
  if (lower.includes("bangla") || lower.includes("bengali") || lower === "bn") return "bn-BD";
  if (lower.includes("banglish")) return "en-US";
  if (lower.includes("hindi") || lower === "hi") return "hi-IN";
  if (lower.includes("arabic") || lower === "ar") return "ar-SA";
  if (lower.includes("spanish") || lower.includes("español") || lower === "es") return "es-ES";
  if (lower.includes("french") || lower === "fr") return "fr-FR";
  if (lower.includes("urdu") || lower === "ur") return "ur-PK";
  return "en-US";
}

export function detectSpokenLanguageFromText(text?: string | null): string | null {
  const clean = text?.trim() ?? "";
  if (!clean) return null;
  if (BANGLA_SCRIPT_RE.test(clean)) return "Bangla";
  if (DEVANAGARI_SCRIPT_RE.test(clean)) return "Hindi";
  if (ARABIC_SCRIPT_RE.test(clean)) return "Arabic";
  if (BANGLISH_WORDS_RE.test(clean)) return "Banglish";
  if (SPANISH_HINT_RE.test(clean)) return "Spanish";
  if (/[a-zA-Z]{2,}/.test(clean)) return "English";
  return null;
}

export function resolveTurnLanguage(
  preferredLanguage?: string | null,
  currentUserText?: string | null,
): string {
  const base = normalizePreferredLanguage(preferredLanguage);
  const detected = detectSpokenLanguageFromText(currentUserText);
  if (base.toLowerCase() === "auto") {
    return detected ?? "English";
  }
  if (!detected) return base;
  if (detected.toLowerCase() !== base.toLowerCase()) {
    return detected;
  }
  return base;
}

export function buildLanguageDirective(
  preferredLanguage?: string | null,
  currentUserText?: string | null,
): string {
  const defaultLang = normalizePreferredLanguage(preferredLanguage);
  const turnLang = currentUserText
    ? resolveTurnLanguage(defaultLang, currentUserText)
    : defaultLang;
  if (defaultLang.toLowerCase() === "auto") {
    return "Language rule: Automatically match the exact language and script the user uses in their latest message (e.g. English, Bangla, Banglish, Hindi, Arabic, Spanish). Default to English if unclear.";
  }
  return `Language rule: Your configured default talking language is ${defaultLang} — use ${defaultLang} by default for greetings, proactive check-ins, and when the user's phrasing is neutral/ambiguous. HOWEVER, if the user speaks or writes in a different language (for example, right now: ${turnLang}), ALWAYS switch and reply naturally in the exact language the user just used for that turn.`;
}

export function buildAlarmSpeechText(
  title: string,
  mode: "alarm" | "followup",
  preferredLanguage?: string | null,
): string {
  const lang = (preferredLanguage ?? "English").trim().toLowerCase();
  if (lang.includes("bangla") || lang.includes("bengali")) {
    return mode === "followup"
      ? `হ্যালো! এক ঘণ্টা হয়ে গেছে। তুমি কি ${title} শেষ করেছো? আমি ৩০ সেকেন্ড শুনছি — বলো হয়ে গেছে, অথবা আরও সময় নাও।`
      : `মনে করিয়ে দিচ্ছি! এখন ${title} করার সময়। বলো হয়ে গেছে, আধা ঘণ্টা পর, অথবা এক ঘণ্টা পর — আমি ৩০ সেকেন্ড শুনছি।`;
  }
  if (lang.includes("banglish")) {
    return mode === "followup"
      ? `Hey! Ek ghonta hoye geche. Tumi ki ${title} sesh korecho? Ami 30 second shunchi — bolo done, ba arektu pore bolo.`
      : `Reminder! Ekhon ${title} korar shomoy. Bolo ami korechi, 30 minute wait koro, ba 1 ghonta wait koro — ami 30 second shunchi.`;
  }
  if (lang.includes("hindi")) {
    return mode === "followup"
      ? `नमस्ते! एक घंटा हो गया है। क्या आपने ${title} पूरा कर लिया? मैं ३० सेकंड सुन रही हूँ — बताइए हो गया या और समय चाहिए।`
      : `याद दिलाना है! अब ${title} का समय हो गया है। बताइए मैंने कर लिया, आधे घंटे बाद, या एक घंटे बाद — मैं ३० सेकंड सुन रही हूँ।`;
  }
  if (lang.includes("arabic")) {
    return mode === "followup"
      ? `مرحبًا، لقد مرت ساعة. هل أنهيت ${title}؟ أنا أستمع لمدة ثلاثين ثانية.`
      : `تذكير لطيف، حان وقت ${title}. أخبرني إذا أنجزته أو أردت التأجيل لنصف ساعة أو ساعة.`;
  }
  if (lang.includes("spanish")) {
    return mode === "followup"
      ? `¡Hola! Ha pasado una hora. ¿Ya terminaste ${title}? Te escucho durante 30 segundos.`
      : `¡Recordatorio! Es hora de ${title}. Dime ya lo hice, espera media hora o espera una hora — te escucho.`;
  }
  return mode === "followup"
    ? `Hey! It has been an hour. Did you finish ${title}? I am listening for 30 seconds — say I have done it, or wait for more time.`
    : `Reminder! It is time for ${title}. Tell me I have done it, wait half an hour, or wait one hour — I am listening for 30 seconds.`;
}

export function buildAlarmConfirmText(
  kind: "snooze" | "start" | "done",
  title: string,
  extra = "",
  preferredLanguage?: string | null,
): string {
  const lang = (preferredLanguage ?? "English").trim().toLowerCase();
  if (lang.includes("bangla") || lang.includes("bengali")) {
    if (kind === "snooze") return `ঠিক আছে, ${title} এর জন্য ${extra} অপেক্ষা করছি।`;
    if (kind === "start") return `দারুণ! এক ঘণ্টা পর জিজ্ঞেস করবো ${title} শেষ হয়েছে কি না।`;
    return `বাহ! ${title} শেষ করার জন্য ধন্যবাদ। অ্যালার্ম বন্ধ করলাম।`;
  }
  if (lang.includes("banglish")) {
    if (kind === "snooze") return `Thik ache, ${title} er jonno ${extra} wait korchi.`;
    if (kind === "start") return `Darun! 1 ghonta por abar check korbo ${title} sesh hoyeche kina.`;
    return `Bah! ${title} sesh korar jonno shabash. Alarm off korlam.`;
  }
  if (kind === "snooze") return `Okay, waiting ${extra} for ${title}.`;
  if (kind === "start") {
    return `Awesome! I'll check back in an hour to ask if you finished ${title}.`;
  }
  return `Okay! Great job finishing ${title}. Alarm removed.`;
}
