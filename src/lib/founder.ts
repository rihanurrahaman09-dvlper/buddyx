export const FOUNDER_NAME = "Rihanur Rahaman";
export const CO_FOUNDER_NAME = "Tausif Kamal";
export const CREATOR_EMAIL = "urorw527@gmail.com";
export const PUBLIC_FOUNDER_LABEL = FOUNDER_NAME;

export function isCreatorAccount(email?: string | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === CREATOR_EMAIL;
}

export function formatFounderLine(viewerEmail?: string | null): {
  primaryFounder: string;
  coFounder: string;
  isCreatorViewer: boolean;
} {
  const isCreatorViewer = isCreatorAccount(viewerEmail);
  return {
    primaryFounder: isCreatorViewer ? `${FOUNDER_NAME} (You)` : FOUNDER_NAME,
    coFounder: CO_FOUNDER_NAME,
    isCreatorViewer,
  };
}
