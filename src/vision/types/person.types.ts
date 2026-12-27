export type GenderHint = "unspecified" | "female" | "male" | "non_binary";

export type EnrollmentAngle = "straight" | "left" | "right" | "lighting";

export interface BiometricConsentRecord {
  version: string;
  grantedAt: string;
  purpose: "camera_activation" | "owner_enrollment" | "person_enrollment";
  subjectName?: string;
}

export interface FaceEmbeddingRecord {
  id: string;
  personId: string;
  vector: Float32Array;
  modelId: string;
  modelVersion: string;
  angle: EnrollmentAngle | "single";
  qualityScore: number;
  createdAt: string;
}

export interface PersonProfile {
  personId: string;
  userId: string;
  name: string;
  relationship: string;
  isOwner: boolean;
  /**
   * Optional, editable, low-trust metadata.
   * Never inferred automatically and never used for authorization or identity matching.
   */
  genderHint: GenderHint;
  embeddings: FaceEmbeddingRecord[];
  embeddingCount: number;
  modelId: string;
  modelVersion: string;
  enrolledAt: string;
  consentAt: string;
  updatedAt: string;
}

/** Public view of a person profile safe to render in UI (no raw embedding vectors). */
export interface PublicPersonSummary {
  personId: string;
  name: string;
  relationship: string;
  isOwner: boolean;
  genderHint: GenderHint;
  embeddingCount: number;
  modelId: string;
  modelVersion: string;
  enrolledAt: string;
  consentAt: string;
}

export interface OwnerVerificationState {
  ownerEnrolled: boolean;
  ownerPresent: boolean;
  ownerVerified: boolean;
  consistentFrames: number;
  requiredFrames: number;
  lastVerifiedAt: number | null;
  lastSimilarity: number | null;
  livenessPassed: boolean;
  reason: string;
}

export interface GreetingEvent {
  id: string;
  personId: string;
  name: string;
  message: string;
  timestamp: number;
}
