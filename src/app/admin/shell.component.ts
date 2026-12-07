import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../core/auth.service';

@Component({
  selector: 'app-admin-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <header class="topbar">
      <a routerLink="/admin" class="brand">Guest Pass</a>
      <nav>
        <a routerLink="/admin" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }">New guest</a>
        <a routerLink="/admin/visits" routerLinkActive="active">Visits</a>
        <a routerLink="/admin/devices" routerLinkActive="active">Gates &amp; devices</a>
        @if (auth.isSuper()) {
          <a routerLink="/admin/bulk" routerLinkActive="active">Bulk upload</a>
          <a routerLink="/admin/admins" routerLinkActive="active">Admins</a>
          <a routerLink="/admin/settings" routerLinkActive="active">Settings</a>
        }
      </nav>
      <div class="who">
        <span>{{ auth.user()?.name }}</span>
        <button class="link" (click)="logout()">Log out</button>
      </div>
    </header>
    <main class="page"><router-outlet /></main>
  `,
})
export class AdminShellComponent {
  auth = inject(AuthService);
  private router = inject(Router);
  logout() {
    this.auth.logout();
    this.router.navigateByUrl('/admin/login');
  }
}
