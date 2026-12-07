export type Role = 'superadmin' | 'admin';

export interface User {
  id: string;
  username: string;
  name: string;
  role: Role;
  createdAt: string;
  createdBy?: string;
}

export interface Gate { id: string; name: string; order: number; deviceCount?: number }

export interface Settings {
  validityHours: number | null;
  timezone: string;
  today: string;
  tomorrow: string;
  pinEnabled: boolean;
  pinSet: boolean;
  countryCode: string;
  messageTemplate: string;
  sendDelayMin: number;
  sendDelayMax: number;
  dailySendLimit: number | null;
  stopAfterFailures: number;
}

export interface SendInfo {
  status: 'pending' | 'sent' | 'failed';
  at?: string;
  by?: string;
  method?: 'auto' | 'manual';
  error?: string;
}

export interface BulkRowIn { row: number; name: string; phone: string; guests: string; date: string; dateError?: string }
export interface BulkRowOut {
  row: number; name: string; phone: string; guests: number; date: string;
  errors: string[]; duplicate: string | null; status: 'ok' | 'error' | 'duplicate';
}

export interface BatchSummary {
  id: string; fileName: string; createdAt: string; createdBy: { name: string; username: string };
  imported: number; skipped: number; pending: number; sent: number; failed: number;
}

export interface BatchItem extends Visit { message: string }

export interface BatchDetail {
  batch: { id: string; fileName: string; createdAt: string; createdBy: { name: string; username: string }; imported: number; skipped: number };
  items: BatchItem[];
  sending: { delayMin: number; delayMax: number; dailyLimit: number | null; stopAfterFailures: number; sentToday: number };
}

export interface Device {
  id: string;
  name: string;
  gate: Gate | null;
  assignedTo: string;
  pairedBy: { name: string; username: string };
  pairedAt: string;
  lastUsedAt: string | null;
  scanCount: number;
  lockedUntil: string | null;
}

export interface DeviceStatus {
  device: Device;
  pinRequired: boolean;
  lockedOut: boolean;
  unlocked: boolean;
  unlockedUntil: string | null;
  timezone: string;
}

export interface Visit {
  id: string;
  name: string;
  guests: number;
  phone: string;
  date: string;
  createdAt: string;
  createdBy: { id: string; name: string; username: string };
  scanCount: number;
  send: SendInfo | null;
}

export interface ScanRow { n: number; at: string; gate: string | null; order: number | null; device: string | null; by: string | null }

export interface PassStep { step: number; order: number; gates: string[]; scan: ScanRow | null }

export interface VisitDetail extends Visit {
  scans: ScanRow[];
  state: PassState;
  windowEnd: string;
  timezone: string;
}

export type PassState = 'not_yet' | 'active' | 'expired' | 'completed';

export interface PassView {
  result: 'recorded' | 'duplicate' | 'rejected' | 'viewed';
  state: PassState;
  reason: 'already_passed' | 'wrong_gate' | null;
  message: string | null;
  here: Gate | null;
  nextGates: string[];
  steps: PassStep[];
  visit: { name: string; guests: number; date: string };
  scans: ScanRow[];
  validityHours: number | null;
  windowEnd: string;
  timezone: string;
  serverNow: string;
}
