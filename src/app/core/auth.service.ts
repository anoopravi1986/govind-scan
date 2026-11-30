import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpInterceptorFn } from '@angular/common/http';
import { CanActivateFn, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { User } from './models';

const TOKEN_KEY = 'gp_token';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  readonly user = signal<User | null>(null);
  readonly isSuper = computed(() => this.user()?.role === 'superadmin');
  private checked = false;

  get token(): string | null {
    try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
  }

  async login(username: string, password: string) {
    const res = await firstValueFrom(this.http.post<{ token: string; user: User }>('/api/auth/login', { username, password }));
    try { localStorage.setItem(TOKEN_KEY, res.token); } catch {}
    this.user.set(res.user);
    this.checked = true;
  }

  logout() {
    try { localStorage.removeItem(TOKEN_KEY); } catch {}
    this.user.set(null);
    this.checked = true;
  }

  /** Resolves the current user once per page load. */
  async ensure(): Promise<User | null> {
    if (this.checked) return this.user();
    this.checked = true;
    if (!this.token) return null;
    try {
      const res = await firstValueFrom(this.http.get<{ user: User }>('/api/auth/me'));
      this.user.set(res.user);
    } catch {
      this.logout();
    }
    return this.user();
  }
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) return next(req);
  const headers: Record<string, string> = {};
  const token = inject(AuthService).token;
  if (token) headers['Authorization'] = `Bearer ${token}`;
  let deviceToken: string | null = null;
  try { deviceToken = localStorage.getItem('gp_device'); } catch {}
  if (deviceToken) headers['X-Device-Token'] = deviceToken;
  return next(req.clone({ setHeaders: headers }));
};

export const adminGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await auth.ensure();
  return user ? true : router.parseUrl('/admin/login');
};

export const superGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await auth.ensure();
  return user?.role === 'superadmin' ? true : router.parseUrl('/admin');
};
