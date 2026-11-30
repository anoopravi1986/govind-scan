import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { errorMessage } from '../core/format';

@Component({
  selector: 'app-login',
  imports: [FormsModule],
  template: `
    <main class="center-page">
      <form class="card narrow" (ngSubmit)="submit()">
        <h1>Admin login</h1>
        <label>Username
          <input name="u" [(ngModel)]="username" autocomplete="username" autocapitalize="none" required />
        </label>
        <label>Password
          <input name="p" type="password" [(ngModel)]="password" autocomplete="current-password" required />
        </label>
        @if (error()) { <p class="error">{{ error() }}</p> }
        <button class="btn primary block" [disabled]="busy()">{{ busy() ? 'Signing in…' : 'Sign in' }}</button>
      </form>
    </main>
  `,
})
export class LoginComponent {
  private auth = inject(AuthService);
  private router = inject(Router);
  username = '';
  password = '';
  error = signal('');
  busy = signal(false);

  async submit() {
    this.error.set('');
    this.busy.set(true);
    try {
      await this.auth.login(this.username, this.password);
      this.router.navigateByUrl('/admin');
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
