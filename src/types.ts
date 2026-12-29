export type TabId = 'capture' | 'queue' | 'settings';

export type DropCategory = 'idea' | 'bug' | 'lore' | 'art' | 'audio' | 'task';

export type DropUrgency = 'normal' | 'urgent';

export type TranscriptionStatus = 'pending' | 'none';

export type OutboxItemStatus = 'queued' | 'uploading' | 'failed';

export const DROP_CATEGORIES: readonly DropCategory[] = [
  'idea',
  'bug',
  'lore',
  'art',
  'audio',
  'task',
] as const;

export const DEFAULT_GAMES: readonly string[] = [
  'crucible',
  'general',
] as const;

export interface DraftAttachment {
  localId: string;
  kind: 'image' | 'audio';
  mime_type: string;
  bytes: number;
  width?: number;
  height?: number;
  duration_sec?: number;
  blob: Blob;
  previewUrl: string;
  name?: string;
}

export interface OutboxAttachment {
  idx: number;
  path: string;
  kind: 'image' | 'audio';
  mime_type: string;
  bytes: number;
  width?: number;
  height?: number;
  duration_sec?: number;
  blob: Blob;
  uploaded?: boolean;
}

export interface OutboxDrop {
  id: string;
  ts: string;
  created_at: string;
  source_device: 'android-pwa';
  game: string;
  category: DropCategory;
  urgency: DropUrgency;
  text: string;
  attachments: OutboxAttachment[];
  transcription_status: TranscriptionStatus;
  status: OutboxItemStatus;
  progressText?: string;
  attempts: number;
  nextRetryAt?: number;
  lastError?: string;
  lastHttpStatus?: number;
}

export interface CommittedDropAttachment {
  path: string;
  kind: 'image' | 'audio';
  mime_type: string;
  bytes: number;
  width?: number;
  height?: number;
  duration_sec?: number;
}

export interface CommittedDropSchema {
  schema_version: 1;
  id: string;
  created_at: string;
  source_device: 'android-pwa';
  game: string;
  category: DropCategory;
  urgency: DropUrgency;
  text: string;
  attachments: CommittedDropAttachment[];
  transcription_status: TranscriptionStatus;
}

export interface SyncedDropRecord {
  id: string;
  created_at: string;
  syncedAt: number;
  game: string;
  category: DropCategory;
  urgency: DropUrgency;
  text: string;
  attachmentCount: number;
  jsonPath: string;
  mediaPaths: string[];
}

export interface GitHubConfig {
  id: 'github_config';
  owner: string;
  repo: string;
  branch: string;
  token: string;
  expiresAt?: string;
}

export interface StudioConfig {
  id: 'studio_config';
  games: string[];
  updatedAt?: number;
  etag?: string;
  source?: 'default' | 'remote' | 'custom';
}

export interface SprintTask {
  id: string;
  title: string;
  game: string;
  status: string;
  priority?: string;
  owner?: string;
}

export interface PendingMediaItem {
  id: string;
  title: string;
  game: string;
  kind?: 'art' | 'audio';
  type?: 'art' | 'audio';
  status?: string;
}

export interface StudioSnapshotData {
  schema_version?: number;
  generated_at?: string;
  sprint_name?: string;
  inbox_triage?: {
    card_id?: string;
    status?: string;
    unread?: number;
    urgent?: number;
    unread_count?: number;
    urgent_count?: number;
    last_triaged_at?: string;
  };
  active_sprint?: {
    name?: string;
    tasks?: SprintTask[];
  };
  sprint_tasks?: SprintTask[];
  pending_assets?: PendingMediaItem[];
  pending_media?: PendingMediaItem[];
  pending_art?: PendingMediaItem[];
  pending_audio?: PendingMediaItem[];
}

export interface StudioSnapshotRecord {
  id: 'studio_snapshot';
  data: StudioSnapshotData;
  etag?: string;
  fetchedAt: number;
}

export interface AuthStateRecord {
  id: 'auth_state';
  patExpired: boolean;
  message?: string;
}

export interface SharedIncomingFile {
  name: string;
  type: string;
  blob: Blob;
}

export interface SharedIncomingPayload {
  id?: number;
  title: string;
  text: string;
  url: string;
  files: SharedIncomingFile[];
  receivedAt: number;
}
