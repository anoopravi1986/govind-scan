import { Routes } from '@angular/router';
import { adminGuard, superGuard } from './core/auth.service';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./front/scan-home.component').then((m) => m.ScanHomeComponent), title: 'Visitor check-in' },
  { path: 'v/:token', loadComponent: () => import('./front/pass.component').then((m) => m.PassComponent), title: 'Visitor pass' },
  { path: 'pair', loadComponent: () => import('./front/pair.component').then((m) => m.PairComponent), title: 'Pair device' },
  { path: 'admin/login', loadComponent: () => import('./admin/login.component').then((m) => m.LoginComponent), title: 'Admin login' },
  {
    path: 'admin',
    canActivate: [adminGuard],
    loadComponent: () => import('./admin/shell.component').then((m) => m.AdminShellComponent),
    children: [
      { path: '', loadComponent: () => import('./admin/guest-entry.component').then((m) => m.GuestEntryComponent), title: 'New guest' },
      { path: 'visits', loadComponent: () => import('./admin/visits.component').then((m) => m.VisitsComponent), title: 'Visits' },
      { path: 'visits/archive', loadComponent: () => import('./admin/archive.component').then((m) => m.ArchiveComponent), title: 'Archive' },
      { path: 'devices', loadComponent: () => import('./admin/devices.component').then((m) => m.DevicesComponent), title: 'Devices' },
      { path: 'bulk', canActivate: [superGuard], loadComponent: () => import('./admin/bulk.component').then((m) => m.BulkComponent), title: 'Bulk upload' },
      { path: 'bulk/:id', canActivate: [superGuard], loadComponent: () => import('./admin/batch.component').then((m) => m.BatchComponent), title: 'Send passes' },
      { path: 'admins', canActivate: [superGuard], loadComponent: () => import('./admin/admins.component').then((m) => m.AdminsComponent), title: 'Admins' },
      { path: 'settings', canActivate: [superGuard], loadComponent: () => import('./admin/settings.component').then((m) => m.SettingsComponent), title: 'Settings' },
    ],
  },
  { path: '**', redirectTo: '' },
];
