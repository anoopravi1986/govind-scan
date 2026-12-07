import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { BatchDetail, BatchSummary, BulkRowIn, BulkRowOut, Device, Gate, PassView, SendInfo, Settings, User, Visit, VisitDetail } from './models';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private p = <T>(o: any) => firstValueFrom<T>(o);

  settings() { return this.p<Settings>(this.http.get('/api/settings')); }
  saveSettings(s: Partial<Settings> & { validityHours: number | null; timezone: string; pinEnabled: boolean; pin?: string }) {
    return this.p<Settings>(this.http.put('/api/settings', s));
  }

  createVisit(v: { name: string; guests: number | null; phone: string; date: string }) {
    return this.p<Visit>(this.http.post('/api/visits', v));
  }
  currentVisits(filter: { date?: string; name?: string }) {
    return this.p<{ today: string; todayVisits: Visit[]; upcoming: Visit[] }>(
      this.http.get('/api/visits', { params: this.params({ scope: 'current', ...filter }) }));
  }
  archivedVisits(filter: { date?: string; name?: string }) {
    return this.p<{ today: string; visits: Visit[] }>(
      this.http.get('/api/visits', { params: this.params({ scope: 'archive', ...filter }) }));
  }
  visit(id: string) { return this.p<VisitDetail>(this.http.get(`/api/visits/${encodeURIComponent(id)}`)); }

  users() { return this.p<User[]>(this.http.get('/api/users')); }
  createUser(u: { username: string; name: string; password: string }) { return this.p<User>(this.http.post('/api/users', u)); }
  deleteUser(id: string) { return this.p(this.http.delete(`/api/users/${id}`)); }
  resetPassword(id: string, password: string) { return this.p(this.http.put(`/api/users/${id}/password`, { password })); }
  changeOwnPassword(currentPassword: string, newPassword: string) {
    return this.p(this.http.put('/api/auth/password', { currentPassword, newPassword }));
  }

  devices() { return this.p<Device[]>(this.http.get('/api/devices')); }
  createPairing(d: { name: string; gateId: string; assignedTo: string }) {
    return this.p<{ code: string; expiresAt: string }>(this.http.post('/api/devices/pairings', d));
  }
  pairingStatus(code: string) {
    return this.p<{ used: boolean; expired: boolean; device: Device | null }>(this.http.get(`/api/devices/pairings/${code}`));
  }
  updateDevice(id: string, d: { name: string; gateId: string; assignedTo: string }) { return this.p<Device>(this.http.put(`/api/devices/${id}`, d)); }
  deleteDevice(id: string) { return this.p(this.http.delete(`/api/devices/${id}`)); }
  unblockDevice(id: string) { return this.p(this.http.post(`/api/devices/${id}/unblock`, {})); }

  gates() { return this.p<Gate[]>(this.http.get('/api/gates')); }
  createGate(g: { name: string; order: number }) { return this.p<Gate>(this.http.post('/api/gates', g)); }
  updateGate(id: string, g: { name: string; order: number }) { return this.p<Gate>(this.http.put(`/api/gates/${id}`, g)); }
  deleteGate(id: string) { return this.p(this.http.delete(`/api/gates/${id}`)); }

  bulkCheck(rows: BulkRowIn[]) { return this.p<{ rows: BulkRowOut[] }>(this.http.post('/api/bulk', { rows, dryRun: true })); }
  bulkImport(rows: BulkRowIn[], fileName: string) {
    return this.p<{ batchId: string; imported: number; skipped: number }>(this.http.post('/api/bulk', { rows, fileName }));
  }
  batches() { return this.p<BatchSummary[]>(this.http.get('/api/batches')); }
  batch(id: string) { return this.p<BatchDetail>(this.http.get(`/api/batches/${id}`)); }
  setSend(visitId: string, status: SendInfo['status'], method: 'auto' | 'manual' = 'manual', error?: string) {
    return this.p<{ send: SendInfo }>(this.http.put(`/api/visits/${encodeURIComponent(visitId)}/send`, { status, method, error }));
  }
  publicPass(id: string) {
    return this.p<{ id: string; name: string; guests: number; date: string }>(this.http.get(`/api/pass/${encodeURIComponent(id)}`));
  }

  scan(token: string) { return this.p<PassView>(this.http.post(`/api/scan/${encodeURIComponent(token)}`, {})); }
  viewPass(token: string) { return this.p<PassView>(this.http.get(`/api/scan/${encodeURIComponent(token)}`)); }

  private params(o: Record<string, string | undefined>) {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(o)) if (v) p = p.set(k, v);
    return p;
  }
}
