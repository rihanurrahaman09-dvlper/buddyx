# Multi-Face Vision, Recognition, Scene Memory & Privacy Gate (`src/vision/`)

Isolated, modular real-time computer vision subsystem integrated read-only with the existing Supabase authenticated session.

## Architecture

- `config/vision.config.ts`: Calibrated thresholds, model URLs, quality gates, liveness parameters, scene diff settings, and performance intervals.
- `services/`:
  - `cameraService.ts`: Explicit user-gesture camera activation, front-facing preference, error mapping, and full track teardown.
  - `faceDetectionService.ts`: Real-time multi-face detection via **`@mediapipe/tasks-vision` FaceDetector** (`VIDEO` mode) plus optional **FaceLandmarker** for EAR blink & micro-movement landmarks.
  - `faceEmbeddingService.ts`: Separate identity embedding extraction via **`onnxruntime-web`** running **OpenCV Zoo SFace** (`face_recognition_sface_2021dec.onnx`, Apache 2.0, `112×112` BGR NCHW `[0..255]` → 128-d L2-normalized vector).
  - `faceMatchingService.ts`: Cosine similarity matching with gray zone (`[0.363, 0.48)`), ambiguity margin (`0.06`), and strict owner threshold (`0.55`).
  - `faceTrackingService.ts`: Short-lived `FACE-XX` tracking across frames using IoU + normalized center distance, plus a 3-of-5 quality confirmation ring buffer.
  - `livenessService.ts`: Lightweight multi-signal liveness confidence check (EAR blink + micro-movement + landmark stability + sudden jump reset).
  - `sceneMemoryService.ts`: Privacy-preserving rolling snapshots (no raw photos), coarse `8×6` luminance grid hash, and debounced arrival/departure/background delta events.
  - `greetingService.ts`: UI-only greeting messages with 60-second per-person cooldown.
- `adapters/`:
  - `FaceStorageAdapter.ts`: Storage contract strictly scoped by `userId`.
  - `WebFaceStorageAdapter.ts`: **Fail-closed volatile session memory only.** Zero `localStorage`/`sessionStorage` biometric templates. Zeros `Float32Array` buffers on delete/purge.
  - `ElectronFaceStorageAdapter.ts`: Future IPC contract stub for Electron `safeStorage` (not wired to Electron main process).
- `privacy/`:
  - `privacyPolicy.ts`: Pure Rules A–H policy evaluator.
  - `biometricConsent.ts`: Explicit versioned consent records.
  - `PrivacyGate.tsx`: Wrapper component that completely unmounts sensitive children when `sensitiveDataVisible === false`.
- `context/VisionContext.tsx` & `hooks/`: Orchestration, epoch-guarded async loop, read-only Supabase session sync, and `Stop Camera & Purge Face Data`.
- `components/`: Full modular UI (`VisionDashboard`, `CameraView`, `FaceOverlay`, `FaceBoundingBox`, `FaceLabel`, `UnknownPersonPrompt`, `OwnerEnrollment`, `PersonEnrollment`, `SceneMemoryPanel`, `RecognitionStatus`, `PrivacyStatus`, `CameraUnavailable`).

## Critical Distinction: Detection vs. Recognition

- **MediaPipe FaceDetector** locates faces and outputs bounding boxes and 6-point keypoints. It does **not** identify people or produce recognition embeddings.
- **SFace (`onnxruntime-web`)** is a separate neural model producing 128-d L2-normalized vectors.
- If the SFace model or WASM runtime fails to load (offline, CORS, blocked CDN), the system reports `MODEL_UNAVAILABLE` and pauses matching safely. It **never** falls back to fake or random embeddings.

## Calibrated Thresholds (SFace)

OpenCV Zoo SFace publishes a reference same-person cosine threshold of `0.363`. Our defaults in `vision.config.ts` are intentionally more conservative:

| Parameter              | Default | Meaning                                                        |
| ---------------------- | ------- | -------------------------------------------------------------- |
| `uncertainThreshold`   | `0.363` | Below this → `UNKNOWN_PERSON`                                  |
| `matchThreshold`       | `0.48`  | `[0.363, 0.48)` → `UNCERTAIN_MATCH` gray zone (never assigned) |
| `ownerStrictThreshold` | `0.55`  | Required for owner verification (`Rihan`)                      |
| `ambiguityMargin`      | `0.06`  | Minimum gap over second-best different person                  |

Re-calibrate these values on your own validation set before any high-assurance deployment.

## Formal Privacy Gate Rules (A–H)

```text
sensitiveDataVisible =
  authenticatedSessionValid &&
  (!cameraEnabled || (ownerVerified && ownerPresent && !unknownPresent && !nonOwnerPresent))
```

- **Rule A**: Camera OFF + authenticated → sensitive panels visible.
- **Rule B**: Camera ON + owner unverified/uncertain → hidden.
- **Rule C**: Camera ON + verified owner alone → visible.
- **Rule D**: Unknown person present → hidden immediately.
- **Rule E**: Known non-owner present → hidden immediately.
- **Rule F**: Owner + any other person (unknown or non-owner) → hidden immediately.
- **Rule G**: Owner leaves frame → hidden immediately.
- **Rule H**: Camera/model/verification error → hidden immediately (fail-closed).

Face recognition is a **presence/privacy signal only**. It never replaces Supabase authentication or authorization.

## Current Limitations (Honest Disclosure)

1. **Storage is memory-only (fail-closed)**: This repo forbids modifying `supabase/migrations/` or `drizzle/` automatically, and no encrypted `vision_*` database tables exist yet. Enrolled faces and scene memory live strictly in volatile per-user RAM and clear on refresh or purge. No biometric templates are written to `localStorage` or `sessionStorage`.
2. **External model assets / offline limitation**: MediaPipe WASM/models (`cdn.jsdelivr.net`, `storage.googleapis.com`) and SFace ONNX (`huggingface.co`) are loaded at runtime on demand. Offline environments or strict CSP/CORS firewalls will display `Camera detection unavailable` or `MODEL_UNAVAILABLE`.
3. **Liveness is NOT bank-grade anti-spoofing**: Our liveness module checks EAR blink, micro-movement, and landmark stability to raise confidence against static images. It is **not** certified ISO/IEC 30107-3 PAD and can still be challenged by high-quality video replay or depthless spoofing.
4. **Electron storage adapter is a stub interface only**: `ElectronFaceStorageAdapter` defines the `safeStorage` IPC contract for an external Electron host bridge and fails closed if invoked without one.
5. **No real-device verification in headless container**: Browser smoke verification runs without a physical webcam; live multi-face recognition accuracy and frame rate should be tested manually on target hardware.

## Future Persistent Encrypted Supabase Schema (Reference Only — Not Applied)

To enable encrypted cross-session persistence via Supabase (outside this isolated module, managed through Lovable migrations):

```sql
create table vision_people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  relationship text not null default 'Known',
  is_owner boolean not null default false,
  gender_hint text not null default 'unspecified',
  model_id text not null,
  model_version text not null,
  consent_version text not null,
  consent_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table vision_embeddings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  person_id uuid not null references vision_people(id) on delete cascade,
  -- Server-side envelope-encrypted embedding bytes (never plaintext client-accessible vectors)
  ciphertext bytea not null,
  key_id text not null,
  angle text not null default 'single',
  quality_score real not null,
  created_at timestamptz not null default now()
);

create table vision_scene_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  summary text not null,
  recognized_person_ids uuid[] not null default '{}',
  unknown_count int not null default 0,
  bg_hash text,
  created_at timestamptz not null default now()
);

-- Enable strict Row Level Security scoped to auth.uid()
alter table vision_people enable row level security;
alter table vision_embeddings enable row level security;
alter table vision_scene_snapshots enable row level security;

create policy "owner_rw_people" on vision_people
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "owner_rw_embeddings" on vision_embeddings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "owner_rw_snapshots" on vision_scene_snapshots
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
```

## Model Licenses

- `@mediapipe/tasks-vision` & BlazeFace / FaceLandmarker models: **Apache 2.0**
- `onnxruntime-web`: **MIT**
- OpenCV Zoo SFace (`face_recognition_sface_2021dec.onnx`): **Apache 2.0**
