export type Role = 'superadmin' | 'admin';

export interface User {
  id: string;
  username: string;
  name: string;
  role: Role;
  createdAt: string;
  createdBy?: string;
}

export interface Settings {
  maxScans: number | null;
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
  checkpoint: string;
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

export interface ScanRow { n: number; at: string; device: string | null; checkpoint: string | null; by: string | null }

export interface VisitDetail extends Visit {
  scans: ScanRow[];
  state: PassState;
  windowEnd: string;
  maxScans: number | null;
  timezone: string;
}

export type PassState = 'not_yet' | 'active' | 'expired' | 'completed';

export interface PassView {
  result: 'recorded' | 'duplicate' | 'rejected' | 'viewed';
  state: PassState;
  visit: { name: string; guests: number; date: string };
  scans: ScanRow[];
  maxScans: number | null;
  validityHours: number | null;
  windowEnd: string;
  timezone: string;
  serverNow: string;
}
