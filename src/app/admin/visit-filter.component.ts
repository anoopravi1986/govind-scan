import { Component, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-visit-filter',
  imports: [FormsModule],
  template: `
    <form class="filters" (ngSubmit)="search.emit()">
      <input type="search" name="name" placeholder="Search visitor name" [(ngModel)]="name" (search)="search.emit()" />
      <input type="date" name="date" [(ngModel)]="date" (change)="search.emit()" [min]="min()" [max]="max()" />
      <button class="btn primary small">Search</button>
      @if (name() || date()) { <button type="button" class="btn ghost small" (click)="clear()">Clear</button> }
    </form>
  `,
})
export class VisitFilterComponent {
  name = model('');
  date = model('');
  min = input('');
  max = input('');
  search = output<void>();
  clear() {
    this.name.set('');
    this.date.set('');
    this.search.emit();
  }
}
