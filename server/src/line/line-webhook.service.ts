import { Injectable, Logger } from '@nestjs/common';
import { parseDateArg } from '../../../engines/list-post.ts';
import { LoginThrottle } from '../auth/login-throttle.js';
import { PasswordResetService } from '../auth/password-reset.service.js';
import { GuestMenuService } from './guest-menu.service.js';
import { LineAccountsService } from './line-accounts.service.js';
import { LineClient, type MemberProfile } from './line-client.js';
import { lineConfig } from './line-config.js';
import { LineGroupCommands } from './line-group-commands.js';
import { LineHostRosterService, type HostReply } from './line-host-roster.service.js';
import { LineHostService } from './line-host.service.js';
import { LineLinkService } from './line-link.service.js';
import { LineListService, parseListData } from './line-list.service.js';
import { LineRosterService } from './line-roster.service.js';
import { liffSignupUrl } from './signup-links.js';

export interface LineEvent {
  type: string;
  timestamp?: number;
  replyToken?: string;
  source?: { type?: string; groupId?: string; userId?: string };
  message?: { id?: string; type?: string; text?: string };
  unsend?: { messageId?: string };
  postback?: { data?: string; params?: { date?: string } };
}

const LINK_COMMAND = /^\/link\s+([A-Za-z0-9]{6})$/i;
/** The whole message, nothing else: ordinary chat never sets it off. */
const BILL_COMMAND = /^\/(bill|บิล)$/i;
/** `/list`, optionally with a date; other words after it are chat. */
const LIST_COMMAND = /^\/(?:list|ลิสต์)(?:\s+([\d/]+))?$/i;
/** In a one-to-one chat: ask for the sign-up button. Whole message only, with or without the slash. */
const SIGNUP_COMMAND = /^\/?(signup|สมัคร)$/i;
/** In a one-to-one chat: a linked host asks for a link to set a new password. */
const RESET_COMMAND = /^\/?(reset|ลืมรหัสผ่าน|รีเซ็ตรหัสผ่าน)$/i;
/** One answer per LINE group per minute, so a repeated /bill cannot make the bot spam the group. */
const BILL_COOLDOWN_MS = 60_000;
/** The same for `/list`: one question, and one answer per date, per group per 10 seconds. */
const LIST_COOLDOWN_MS = 10_000;

/** Spoken into a Thai LINE group, so Thai only. States exactly what the bot keeps. */
const linkedText = (name: string | null) =>
  `เชื่อมกลุ่มนี้กับก๊วน «${name ?? 'ของคุณ'}» ใน JubBad แล้ว บอทจะจำเฉพาะข้อความรายชื่อ พร้อมชื่อคนที่ส่งและเวลา ไม่เก็บแชตอื่น`;
/** One generic line: it never says whether the code was wrong, expired, or the group already linked. */
export const LINK_FAILED_TEXT = 'รหัสไม่ถูกต้องหรือหมดอายุ ตรวจรหัสได้ที่ JubBad > ตั้งค่ากลุ่ม > LINE';
/** Spoken into the host's own chat with the bot. States exactly what the bot keeps. */
const hostLinkedText = (groupName: string | null) =>
  `ผูกบัญชี LINE นี้กับ JubBad${groupName ? ` และเปิดรับรายชื่อของก๊วน «${groupName}»` : ''}แล้ว ` +
  'ส่งรายชื่อก๊วนมาที่แชตนี้ได้เลย บอทจะจำเฉพาะข้อความรายชื่อ ไม่เก็บแชตอื่น';
const FOLLOW_TEXT =
  'ขอบคุณที่เพิ่มเพื่อน ส่งรายชื่อก๊วนมาที่แชตนี้ให้ JubBad ได้ ' +
  'ขอรหัสได้ที่ JubBad > ตั้งค่ากลุ่ม > LINE แล้วส่ง /link ตามด้วยรหัสมาที่แชตนี้';

/** Said to someone with no JubBad account who adds the bot. Only the host side of a ก๊วน needs it, so it says so. */
const GUEST_WELCOME_TEXT = 'สำหรับหัวก๊วน: สมัครใช้ JubBad ผ่าน LINE รับทดลองใช้ครบทุกฟีเจอร์ฟรี 30 วัน';
const SIGNUP_LABEL = 'สมัครเลย';

const resetLinkText = (url: string) =>
  `ลิงก์ตั้งรหัสผ่านใหม่ (ใช้ได้ครั้งเดียว หมดอายุใน 1 ชั่วโมง):\n${url}\nถ้าไม่ได้เป็นผู้ขอ ไม่ต้องทำอะไร`;
const RESET_UNAVAILABLE_TEXT = 'ยังส่งลิงก์ตั้งรหัสผ่านใหม่ทางแชตนี้ไม่ได้ในตอนนี้ ติดต่อผู้ดูแล JubBad';
const alreadyRegisteredText = (publicAppUrl: string | null) =>
  `บัญชี LINE นี้มีบัญชี JubBad แล้ว${publicAppUrl ? ` เข้าสู่ระบบได้ที่ ${publicAppUrl}/login` : ''}`;

/**
 * Handles verified LINE webhook events one at a time. Never logs message text
 * or a link code: a failed event is recorded by its type only.
 */
@Injectable()
export class LineWebhookService {
  private readonly logger = new Logger(LineWebhookService.name);
  /** In memory like the login throttle: a counter that resets on deploy is the right trade. */
  private readonly throttle = new LoginThrottle();
  private readonly billRepliedAt = new Map<string, number>();
  private readonly listRepliedAt = new Map<string, number>();

  constructor(
    private readonly link: LineLinkService,
    private readonly roster: LineRosterService,
    private readonly client: LineClient,
    private readonly host: LineHostService,
    private readonly hostRoster: LineHostRosterService,
    private readonly accounts: LineAccountsService,
    private readonly commands: LineGroupCommands,
    private readonly guestMenu: GuestMenuService,
    private readonly passwordResets: PasswordResetService,
    private readonly lists: LineListService,
  ) {}

  async handleEvent(event: LineEvent): Promise<void> {
    try {
      await this.dispatch(event);
    } catch {
      this.logger.error(`event failed: ${String(event?.type)}`);
    }
  }

  private async dispatch(event: LineEvent): Promise<void> {
    if (event.source?.type === 'user') return this.dispatchDirect(event);
    const groupId = event.source?.type === 'group' ? event.source.groupId : undefined;
    if (!groupId) return;
    const postedAt = new Date(typeof event.timestamp === 'number' ? event.timestamp : Date.now());
    const senderUserId = event.source?.userId ?? null;

    switch (event.type) {
      case 'message': {
        if (event.message?.type !== 'text' || !event.message.id || typeof event.message.text !== 'string') return;
        const command = LINK_COMMAND.exec(event.message.text.trim());
        if (command) {
          await this.onLink(groupId, senderUserId, command[1], event.replyToken);
          return;
        }
        if (BILL_COMMAND.test(event.message.text.trim())) {
          await this.onBill(groupId, event.replyToken, postedAt);
          return;
        }
        const list = LIST_COMMAND.exec(event.message.text.trim());
        if (list) {
          await this.onList(groupId, list[1] ?? null, event.replyToken, postedAt);
          return;
        }
        await this.roster.capture({
          lineGroupId: groupId, lineMessageId: event.message.id, text: event.message.text, senderUserId, postedAt,
        });
        return;
      }
      case 'messageEdited': {
        if (event.message?.type !== 'text' || !event.message.id || typeof event.message.text !== 'string') return;
        await this.roster.edit({
          lineGroupId: groupId, lineMessageId: event.message.id, text: event.message.text, senderUserId, postedAt,
        });
        return;
      }
      case 'postback':
        await this.onListTap(groupId, event, postedAt);
        return;
      case 'unsend':
        if (event.unsend?.messageId) await this.roster.unsend(event.unsend.messageId);
        return;
      case 'leave':
        await this.link.markLeft(groupId);
        return;
      default:
        return;
    }
  }

  /** A reply is free (a push is not), so this is allowed even in a roster-only group. Silent when it has nothing to say. */
  private async onBill(groupId: string, replyToken: string | undefined, now: Date): Promise<void> {
    if (!replyToken) return;
    const last = this.billRepliedAt.get(groupId);
    if (last !== undefined && now.getTime() - last < BILL_COOLDOWN_MS) return;
    const messages = await this.commands.bill(groupId, now);
    if (messages === null || messages.length === 0) return;
    this.billRepliedAt.set(groupId, now.getTime());
    await this.client.replyMessages(replyToken, messages);
  }

  private async onList(lineGroupId: string, arg: string | null, replyToken: string | undefined, now: Date): Promise<void> {
    const date = arg === null ? null : parseDateArg(arg, now);
    await this.replyList(lineGroupId, date === null ? 'ask' : `y:${date}`, replyToken, now, (groupCode) =>
      this.lists.ask(groupCode, arg, now, false),
    );
  }

  /** The group comes from the event's LINE group only; a group code in the button data is ignored. */
  private async onListTap(lineGroupId: string, event: LineEvent, now: Date): Promise<void> {
    if (typeof event.postback?.data !== 'string') return;
    const action = parseListData(event.postback.data, event.postback.params?.date);
    if (!action || action.kind === 'group') return;
    const key = { yes: 'y', pick: 'y', view: 'v', remake: 'n', confirm: 'nc' }[action.kind];
    await this.replyList(lineGroupId, `${key}:${action.date}`, event.replyToken, now, (groupCode) =>
      this.lists.act(groupCode, action, now, false),
    );
  }

  private async replyList(
    lineGroupId: string,
    what: string,
    replyToken: string | undefined,
    now: Date,
    build: (groupCode: string) => Promise<unknown[]>,
  ): Promise<void> {
    if (!replyToken) return;
    const key = `${lineGroupId}:${what}`;
    const last = this.listRepliedAt.get(key);
    if (last !== undefined && now.getTime() - last < LIST_COOLDOWN_MS) return;
    const groupCode = await this.lists.groupFor(lineGroupId);
    if (groupCode === null) return;
    const messages = await build(groupCode);
    this.listRepliedAt.set(key, now.getTime());
    await this.client.replyMessages(replyToken, messages);
  }

  private async onLink(groupId: string, senderUserId: string | null, code: string, replyToken?: string): Promise<void> {
    // Per LINE group and sender, so one member's bad guesses cannot lock the host out.
    const key = `line:${groupId}:${senderUserId ?? 'anon'}`;
    if (!this.throttle.check(key)) return;
    const linked = await this.link.redeem(groupId, code);
    if (linked) this.throttle.recordSuccess(key);
    else this.throttle.recordFailure(key);
    if (linked && senderUserId !== null) {
      await this.recordLinkAccount(linked.groupCode, senderUserId, 'link', () => this.client.memberProfile(groupId, senderUserId), groupId);
    }
    if (replyToken) await this.client.reply(replyToken, linked ? linkedText(linked.groupName) : LINK_FAILED_TEXT);
  }

  /**
   * A host's one-to-one chat with the bot. Edits and unsends are ignored: sending a
   * roster here is a deliberate act, unlike chat in a group.
   */
  private async dispatchDirect(event: LineEvent): Promise<void> {
    const lineUserId = event.source?.userId;
    if (!lineUserId) return;

    switch (event.type) {
      case 'message': {
        if (event.message?.type !== 'text' || !event.message.id || typeof event.message.text !== 'string') {
          // A sticker or photo from someone with no account: no reply, but they get the menu.
          if (!(await this.isLinked(lineUserId))) await this.guestMenu.show(lineUserId);
          return;
        }
        const command = LINK_COMMAND.exec(event.message.text.trim());
        if (command) {
          await this.onHostLink(lineUserId, command[1], event.replyToken);
          return;
        }
        const linked = await this.isLinked(lineUserId);
        if (RESET_COMMAND.test(event.message.text.trim())) {
          await this.onReset(lineUserId, linked, event.replyToken);
          return;
        }
        if (!linked) {
          // Not a roster for anyone yet: point them at signing up (the code flow they used to be sent to needs the Host plan).
          await this.send(event.replyToken, this.guestWelcome());
          await this.guestMenu.show(lineUserId);
          return;
        }
        if (SIGNUP_COMMAND.test(event.message.text.trim())) {
          await this.send(event.replyToken, { kind: 'text', text: alreadyRegisteredText(lineConfig().publicAppUrl) });
          return;
        }
        const postedAt = new Date(typeof event.timestamp === 'number' ? event.timestamp : Date.now());
        const list = LIST_COMMAND.exec(event.message.text.trim());
        if (list) {
          const messages = await this.lists.direct(lineUserId, list[1] ?? null, postedAt);
          if (messages) await this.send(event.replyToken, { kind: 'messages', messages });
          return;
        }
        const reply = await this.hostRoster.receive({
          lineUserId, lineMessageId: event.message.id, text: event.message.text, postedAt,
        });
        await this.send(event.replyToken, reply);
        return;
      }
      case 'postback': {
        if (typeof event.postback?.data !== 'string') return;
        if (event.postback.data.startsWith('ls:')) {
          const now = new Date(typeof event.timestamp === 'number' ? event.timestamp : Date.now());
          const messages = await this.lists.directTap(lineUserId, event.postback.data, event.postback.params?.date, now);
          await this.send(event.replyToken, { kind: 'messages', messages });
          return;
        }
        await this.send(event.replyToken, await this.hostRoster.choose({ lineUserId, data: event.postback.data }));
        return;
      }
      case 'follow': {
        if (await this.isLinked(lineUserId)) {
          if (event.replyToken) await this.client.reply(event.replyToken, FOLLOW_TEXT);
          return;
        }
        await this.send(event.replyToken, this.guestWelcome());
        // A follow means LINE holds no menu for them now, whatever this process remembers.
        await this.guestMenu.show(lineUserId, true);
        return;
      }
      case 'unfollow':
        // A blocked bot cannot show buttons, so a held roster can never be chosen. The link stays.
        await this.host.dropPending(lineUserId);
        this.guestMenu.forget(lineUserId);
        return;
      default:
        return;
    }
  }

  private async onHostLink(lineUserId: string, code: string, replyToken?: string): Promise<void> {
    // Its own key per LINE user, apart from any group's, with the same limit.
    const key = `line:user:${lineUserId}`;
    if (!this.throttle.check(key)) return;
    const linked = await this.host.redeem(lineUserId, code);
    if (linked) this.throttle.recordSuccess(key);
    else this.throttle.recordFailure(key);
    if (linked?.groupCode) {
      await this.recordLinkAccount(linked.groupCode, lineUserId, 'host', () => this.client.userProfile(lineUserId));
    }
    if (replyToken) await this.client.reply(replyToken, linked ? hostLinkedText(linked.groupName) : LINK_FAILED_TEXT);
    // A linked account no longer needs the guest menu. Best effort, after the reply.
    if (linked) await this.guestMenu.hide(lineUserId);
  }

  /**
   * "Forgot my password" in the host's own chat: a one-time reset link as a free reply. Only for an enabled account
   * that has this LINE linked; anyone else gets the guest welcome. Every ask counts, so one LINE account cannot
   * mint reset links without limit. The link is never logged.
   */
  private async onReset(lineUserId: string, linked: boolean, replyToken?: string): Promise<void> {
    if (!linked) {
      await this.send(replyToken, this.guestWelcome());
      await this.guestMenu.show(lineUserId);
      return;
    }
    const key = `line:reset:${lineUserId}`;
    if (!this.throttle.check(key)) return;
    this.throttle.recordFailure(key);
    const { publicAppUrl } = lineConfig();
    if (publicAppUrl === null) {
      if (replyToken) await this.client.reply(replyToken, RESET_UNAVAILABLE_TEXT);
      return;
    }
    const user = await this.host.resettableUser(lineUserId);
    if (!user) {
      // An account a link may not be sent for (an admin): the same neutral line as when links cannot be sent at all.
      if (replyToken) await this.client.reply(replyToken, RESET_UNAVAILABLE_TEXT);
      return;
    }
    const token = await this.passwordResets.issue(user.id);
    if (replyToken) await this.client.reply(replyToken, resetLinkText(`${publicAppUrl}/reset/${token}`));
  }

  /** Whether a JubBad account holds this LINE user; guests are everyone else in a one-to-one chat. */
  private async isLinked(lineUserId: string): Promise<boolean> {
    return (await this.host.userForLineUser(lineUserId)) !== null;
  }

  /** The sign-up button when LIFF is set up; today's follow text when it is not. */
  private guestWelcome(): HostReply {
    const { liffId, loginChannelId } = lineConfig();
    if (liffId === null || loginChannelId === null) return { kind: 'text', text: FOLLOW_TEXT };
    return {
      kind: 'messages',
      messages: [
        {
          type: 'template',
          altText: GUEST_WELCOME_TEXT,
          template: {
            type: 'buttons',
            text: GUEST_WELCOME_TEXT,
            actions: [{ type: 'uri', label: SIGNUP_LABEL, uri: liffSignupUrl(liffId) }],
          },
        },
      ],
    };
  }

  /** Directory sightings never grant access or roll back a successful link; a missing profile never blanks one. */
  private async recordLinkAccount(
    groupCode: string,
    lineUserId: string,
    source: 'host' | 'link',
    loadProfile: () => Promise<MemberProfile | null>,
    lineGroupId?: string,
  ): Promise<void> {
    let profile: MemberProfile | null = null;
    try {
      profile = await loadProfile();
    } catch {
      this.logger.warn('link profile lookup failed');
    }
    try {
      const sighting = {
        lineUserId,
        displayName: profile?.displayName ?? null,
        pictureUrl: profile?.pictureUrl ?? null,
      };
      if (source === 'link' && lineGroupId !== undefined) {
        await this.link.recordSender(groupCode, lineGroupId, sighting);
      } else {
        await this.accounts.touch(groupCode, sighting, source);
      }
    } catch {
      this.logger.warn('link directory recording failed');
    }
  }

  private async send(replyToken: string | undefined, reply: HostReply): Promise<void> {
    if (!replyToken) return;
    if (reply.kind === 'text') await this.client.reply(replyToken, reply.text);
    else await this.client.replyMessages(replyToken, reply.messages);
  }
}
