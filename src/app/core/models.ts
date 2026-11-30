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
