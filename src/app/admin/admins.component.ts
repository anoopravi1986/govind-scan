import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { User } from '../core/models';
import { errorMessage, fmtDate } from '../core/format';

@Component({
  selector: 'app-admins',
  imports: [FormsModule],
  template: `
    <h1>Admins</h1>
    <form class="card" (ngSubmit)="create()">
      <h2>Add an admin</h2>
      <p class="muted">Admins can add guests and see visits. Only you can change settings or manage admins.</p>
      <div class="grid3">
        <label>Full name <input name="name" [(ngModel)]="name" /></label>
        <label>Username <input name="username" [(ngModel)]="username" autocapitalize="none" required /></label>
        <label>Password <input name="password" type="text" [(ngModel)]="password" required /></label>
      </div>
      @if (error()) { <p class="error">{{ error() }}</p> }
      <button class="btn primary">Create admin</button>
    </form>

    <section class="card">
      <h2>All accounts</h2>
      @if (msg()) { <p class="ok">{{ msg() }}</p> }
      <div class="table-wrap">
        <table class="tbl">
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Added</th><th></th></tr></thead>
          <tbody>
            @for (u of list(); track u.id) {
              <tr>
                <td data-l="Name"><strong>{{ u.name }}</strong></td>
                <td data-l="Username">{{ u.username }}</td>
                <td data-l="Role">{{ u.role === 'superadmin' ? 'Super admin' : 'Admin' }}</td>
                <td data-l="Added">{{ fmtDate(u.createdAt.slice(0, 10)) }}</td>
                <td class="act">
                  @if (u.role !== 'superadmin') {
                    <button class="btn small ghost" (click)="reset(u)">Reset password</button>
                    <button class="btn small danger" (click)="remove(u)">Remove</button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </section>
  `,
})
export class AdminsComponent {
  private api = inject(ApiService);
  fmtDate = fmtDate;
  list = signal<User[]>([]);
  error = signal('');
  msg = signal('');
  name = '';
  username = '';
  password = '';

  constructor() { this.load(); }

  load() { this.api.users().then((l) => this.list.set(l)).catch((e) => this.error.set(errorMessage(e))); }

  async create() {
    this.error.set('');
    this.msg.set('');
    try {
      const u = await this.api.createUser({ name: this.name, username: this.username, password: this.password });
      this.msg.set(`Admin “${u.username}” created.`);
      this.name = this.username = this.password = '';
      this.load();
    } catch (e) { this.error.set(errorMessage(e)); }
  }

  async reset(u: User) {
    const pw = prompt(`New password for ${u.username} (at least 6 characters):`);
    if (!pw) return;
    try {
      await this.api.resetPassword(u.id, pw);
      this.msg.set(`Password for “${u.username}” updated.`);
    } catch (e) { this.error.set(errorMessage(e)); }
  }

  async remove(u: User) {
    if (!confirm(`Remove admin “${u.username}”? Their existing visits stay.`)) return;
    try {
      await this.api.deleteUser(u.id);
      this.msg.set(`Admin “${u.username}” removed.`);
      this.load();
    } catch (e) { this.error.set(errorMessage(e)); }
  }
}
