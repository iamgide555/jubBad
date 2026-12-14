import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectorRef, Component, ElementRef, OnInit, computed, inject, input, signal, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PayAccountService, type PayAccount } from '../../../core/pay-account.service';
import { BankField } from '../../../shared/bank-field/bank-field';
import { CollectorPicker } from '../../../shared/collector-picker/collector-picker';
import { Clearable } from '../../../shared/clearable/clearable';

/** Digits, spaces and dashes, 6-20 characters, at least 6 of them digits: mirrors the server. */
const NUMBER_PATTERN = /^[0-9 -]{6,20}$/;
const MIN_DIGITS = 6;

/**
 * The group's default account for the payment card: bank, account number, account name. All
 * three or none; saving with all three blank (or the clear button) removes it. Owner-only and on
 * every plan, with no LINE link needed, so a lapsed host can still read and clear it. The server
 * stores the Thai bank name as plain text and checks the same rules again.
 *
 * Once an account is saved, the picker below it chooses who may manage payments in LINE (the collector). It
 * saves on its own, after its own confirmation, and is independent of the account fields' Save.
 */
@Component({
  selector: 'app-pay-account-panel',
  imports: [BankField, CollectorPicker, Clearable],
  templateUrl: './pay-account-panel.html',
  styleUrl: './pay-account-panel.css',
})
export class PayAccountPanel implements OnInit {
  readonly groupCode = input.required<string>();

  private readonly payAccounts = inject(PayAccountService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly bankField = viewChild(BankField);

  protected readonly loaded = signal(false);
  protected readonly loadFailed = signal(false);
  protected readonly bank = signal('');
  protected readonly number = signal('');
  protected readonly name = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<'saved' | 'cleared' | null>(null);
  protected readonly confirmingClear = signal(false);
  /** An account is saved on the server, so a collector can be set on it. */
  protected readonly hasSavedAccount = signal(false);
  protected readonly collector = signal<string | null>(null);
  /** The saved pick no longer holds (its LINE account was unlinked or replaced): the picker shows it lapsed. */
  protected readonly collectorStale = signal(false);
  protected readonly collectorBusy = signal(false);
  protected readonly collectorError = signal<string | null>(null);
  protected readonly collectorSaved = signal(false);
  protected readonly fieldErrors = signal<Partial<Record<'bank' | 'number' | 'name', string>>>({});
  /** Something is on screen or saved to take away. */
  protected readonly canClear = computed(
    () => this.bank().trim() !== '' || this.number().trim() !== '' || this.name().trim() !== ''
  );

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadFailed.set(false);
    try {
      const read = await firstValueFrom(this.payAccounts.getWithCollector(this.groupCode()));
      this.fill(read.account);
      this.hasSavedAccount.set(read.account !== null);
      this.collector.set(read.account === null ? null : read.collectorPlayerId);
      this.collectorStale.set(read.account !== null && read.collectorStale);
      this.loaded.set(true);
    } catch {
      this.loadFailed.set(true);
    }
  }

  protected edit(field: 'bank' | 'number' | 'name', value: string): void {
    this[field].set(value);
    this.error.set(null);
    this.notice.set(null);
    this.fieldErrors.update((errors) => ({ ...errors, [field]: undefined }));
    this.confirmingClear.set(false);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.fieldErrors.set({});
    const bank = this.bank().trim();
    const number = this.number().trim();
    const name = this.name().trim();
    if (bank === '' && number === '' && name === '') return this.send(null);
    // Every problem in one pass, so one Save shows them all. A field error is said once, under its field;
    // the general alert is only for what no field explains.
    const required = $localize`:@@pay.account.required:กรอกช่องนี้`;
    const errors: Partial<Record<'bank' | 'number' | 'name', string>> = {};
    if (bank === '') errors.bank = required;
    if (number === '') errors.number = required;
    else if (!NUMBER_PATTERN.test(number) || number.replace(/[^0-9]/g, '').length < MIN_DIGITS) {
      errors.number = $localize`:@@pay.account.badNumber:เลขบัญชีต้องเป็นตัวเลขอย่างน้อย 6 หลัก เว้นวรรคหรือใส่ขีดได้ ยาวไม่เกิน 20 ตัวอักษร`;
    }
    if (name === '') errors.name = required;
    if (Object.keys(errors).length > 0) return this.refuse(errors);
    return this.send({ bank, number, name });
  }

  /** "ลบบัญชีนี้": the inline confirm replaces the button, so focus moves to its safe choice, ยกเลิก. */
  protected askClear(): void {
    this.confirmingClear.set(true);
    this.focus('[data-pay-clear-cancel]');
  }

  protected cancelClear(): void {
    if (this.busy()) return;
    this.confirmingClear.set(false);
    this.focus('[data-pay-clear]');
  }

  /**
   * The confirm's buttons are aria-disabled while busy (never `disabled`), so a failure leaves focus on them
   * beside the error. A success removes the whole remove block, so focus goes to Save.
   */
  protected async clear(): Promise<void> {
    if (this.busy() || !this.confirmingClear()) return;
    await this.send(null);
    if (!this.confirmingClear()) this.focus('[data-pay-save]');
  }

  /**
   * Marks the fields, then hands keyboard focus to the first marked one, which reads its error out. The bank
   * list is not opened by that focus: it would cover the error under the field.
   */
  private refuse(errors: Partial<Record<'bank' | 'number' | 'name', string>>): void {
    this.fieldErrors.set(errors);
    this.cdr.detectChanges();
    const first = this.host.nativeElement.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
    if (first?.closest('app-bank-field')) this.bankField()?.focusWithoutOpening();
    else first?.focus();
  }

  /** Renders the state change now (the target may be new), then focuses `selector`'s first match. */
  private focus(selector: string): void {
    this.cdr.detectChanges();
    this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus();
  }

  private async send(account: PayAccount | null): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const saved = await firstValueFrom(this.payAccounts.set(this.groupCode(), account));
      this.fill(saved);
      this.hasSavedAccount.set(saved !== null);
      // The server drops the collector with the account it belonged to.
      if (saved === null) {
        this.collector.set(null);
        this.collectorStale.set(false);
      }
      this.confirmingClear.set(false);
      this.fieldErrors.set({});
      this.notice.set(saved ? 'saved' : 'cleared');
    } catch (err) {
      const invalid = err instanceof HttpErrorResponse && (err.error as { code?: unknown } | null)?.code === 'PAY_ACCOUNT_INVALID';
      this.error.set(
        invalid
          ? $localize`:@@pay.account.invalid:ตรวจบัญชีรับเงินอีกครั้ง ต้องกรอกครบทั้งสามช่อง และเลขบัญชีเป็นตัวเลข 6 หลักขึ้นไป`
          : $localize`:@@pay.account.saveFailed:บันทึกไม่สำเร็จ ลองอีกครั้ง`
      );
    } finally {
      this.busy.set(false);
    }
  }

  /** The host agreed to the picker's dialog: save it, and keep the old collector on screen if the server says no. */
  protected async chooseCollector(playerId: string | null): Promise<void> {
    if (this.collectorBusy()) return;
    this.collectorBusy.set(true);
    this.collectorError.set(null);
    this.collectorSaved.set(false);
    try {
      this.collector.set(await firstValueFrom(this.payAccounts.setCollector(this.groupCode(), playerId)));
      // A pick (or a clear) just saved holds: the server pinned the LINE account linked right now.
      this.collectorStale.set(false);
      this.collectorSaved.set(true);
    } catch (err) {
      const invalid = err instanceof HttpErrorResponse && (err.error as { code?: unknown } | null)?.code === 'COLLECTOR_INVALID';
      this.collectorError.set(
        invalid
          ? $localize`:@@collector.invalid:เลือกคนนี้ไม่ได้ ผู้เล่นต้องผูก LINE ในก๊วนนี้ก่อน`
          : $localize`:@@pay.account.saveFailed:บันทึกไม่สำเร็จ ลองอีกครั้ง`
      );
    } finally {
      this.collectorBusy.set(false);
    }
  }

  private fill(account: PayAccount | null): void {
    this.bank.set(account?.bank ?? '');
    this.number.set(account?.number ?? '');
    this.name.set(account?.name ?? '');
  }
}
