import { Component, OnInit, inject, input, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { RosterService, type ListSettings, type ListSlot } from '../../../core/roster.service';
import { SelectOnFocus } from '../../../shared/select-on-focus/select-on-focus';
import { VenueSearch } from '../../../shared/venue-search/venue-search';

const MAX_SLOTS = 4;
const wholeBetween = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;

/** What `/list` in LINE writes: venue, play days, times with courts, and how many places. Saved together. */
@Component({
  selector: 'app-list-settings-panel',
  imports: [SelectOnFocus, VenueSearch],
  templateUrl: './list-settings-panel.html',
  styleUrl: './list-settings-panel.css',
})
export class ListSettingsPanel implements OnInit {
  readonly groupCode = input.required<string>();
  private readonly roster = inject(RosterService);

  protected readonly dayNames = [
    $localize`:@@day.sun:อาทิตย์`, $localize`:@@day.mon:จันทร์`, $localize`:@@day.tue:อังคาร`,
    $localize`:@@day.wed:พุธ`, $localize`:@@day.thu:พฤหัส`, $localize`:@@day.fri:ศุกร์`, $localize`:@@day.sat:เสาร์`,
  ];
  protected readonly maxSlots = MAX_SLOTS;

  protected readonly loaded = signal(false);
  protected readonly loadFailed = signal(false);
  protected readonly venue = signal('');
  protected readonly savedVenue = signal<string | null>(null);
  protected readonly playDays = signal<number[]>([]);
  protected readonly slots = signal<ListSlot[]>([]);
  protected readonly size = signal(12);
  protected readonly busy = signal(false);
  protected readonly invalid = signal(false);
  protected readonly saveFailed = signal(false);
  protected readonly saved = signal(false);

  ngOnInit(): void {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.fill(await firstValueFrom(this.roster.getListSettings(this.groupCode())));
      this.loaded.set(true);
    } catch {
      this.loadFailed.set(true);
    }
  }

  protected toggleDay(day: number, on: boolean): void {
    this.playDays.update((days) => (on ? [...days, day].sort((a, b) => a - b) : days.filter((d) => d !== day)));
    this.clearNotes();
  }

  protected addSlot(): void {
    this.slots.update((rows) => [...rows, { start: '', end: '', courts: 1 }]);
    this.clearNotes();
  }

  protected removeSlot(index: number): void {
    this.slots.update((rows) => rows.filter((_, i) => i !== index));
    this.clearNotes();
  }

  protected setSlot(index: number, patch: Partial<ListSlot>): void {
    this.slots.update((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    this.clearNotes();
  }

  protected setSize(value: string): void {
    this.size.set(Number(value));
    this.clearNotes();
  }

  protected async save(): Promise<void> {
    this.clearNotes();
    const slots = this.slots();
    const complete = slots.every((s) => s.start && s.end && s.start !== s.end && wholeBetween(s.courts, 1, 20));
    if (!complete || !wholeBetween(this.size(), 4, 60)) {
      this.invalid.set(true);
      return;
    }
    this.busy.set(true);
    try {
      const body = { defaultVenue: this.venue().trim() || null, playDays: this.playDays(), slots, size: this.size() };
      this.fill(await firstValueFrom(this.roster.setListSettings(this.groupCode(), body)));
      this.saved.set(true);
    } catch {
      this.saveFailed.set(true);
    } finally {
      this.busy.set(false);
    }
  }

  private fill(settings: ListSettings): void {
    this.savedVenue.set(settings.defaultVenue);
    this.venue.set(settings.defaultVenue ?? '');
    this.playDays.set(settings.playDays);
    this.slots.set(settings.slots);
    this.size.set(settings.size);
  }

  private clearNotes(): void {
    this.invalid.set(false);
    this.saveFailed.set(false);
    this.saved.set(false);
  }
}
