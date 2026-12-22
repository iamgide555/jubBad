import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  addDays, bangkokToday, buildList, dateLabel, listDateOf, parseDateArg, suggestPlayDate, type ListSlot,
} from '../../../engines/list-post.ts';
import { isValidIsoDate } from '../../../engines/parser.ts';
import { planAtLeast } from '../plans/plan.js';
import { PlansService } from '../plans/plans.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { groupChoiceMessage } from './line-client.js';
import { LineHostService } from './line-host.service.js';

export type ListAction = { kind: 'yes' | 'pick' | 'view' | 'remake' | 'confirm'; date: string | null; groupCode: string | null };
export type ListData = ListAction | { kind: 'group'; groupCode: string; date: string | null };

const KINDS = { y: 'yes', p: 'pick', v: 'view', n: 'remake', nc: 'confirm' } as const;
const MAX_CHOICES = 13;
const KEEP_DAYS = 30;

// Spoken into LINE, so Thai only, like the bot's other replies.
const NO_GROUP_TEXT = 'ยังไม่มีก๊วนที่เปิดรับรายชื่อทางแชตนี้ เปิดได้ที่ JubBad > ตั้งค่ากลุ่ม > LINE';
const PLAN_TEXT = 'คำสั่ง /list ใช้ได้กับแพ็กเกจ Host ขึ้นไป';
const REFUSED_TEXT = 'ทำรายการไม่สำเร็จ พิมพ์ /list ใหม่';
const WHICH_GROUP_TEXT = 'ลิสต์ของก๊วนไหน';
const PICK_TEXT = 'เลือกวันที่จะเล่น';
const REMAKE_LABEL = 'สร้างใหม่';
const VIEW_LABEL = 'ดูลิสต์';
const REMAKE_WARNING = 'รายชื่อที่โพสต์ไว้จะไม่ถูกย้ายมา สร้างใหม่?';

const text = (value: string) => ({ type: 'text', text: value });
const postback = (label: string, data: string) => ({ type: 'postback', label, data });
/** The alt text is what LINE for PC and notifications show, so it names the typed way. */
const buttons = (body: string, actions: unknown[]) => ({
  type: 'template',
  altText: `${body} หรือพิมพ์ /list 24/12`,
  template: { type: 'buttons', text: body, actions },
});

/**
 * A LINE group gets one short line with chips, so members are not handed a card each time; the host's own
 * chat keeps the card. LINE for PC shows no chips, hence the hint.
 */
const prompt = (body: string, actions: unknown[], direct: boolean, typeHint = false) =>
  direct
    ? buttons(body, actions)
    : {
        type: 'text',
        text: typeHint ? `${body}\n(หรือพิมพ์ /list 24/12)` : body,
        quickReply: { items: actions.map((action) => ({ type: 'action', action })) },
      };

/** Button data: `ls:y:<date>`, `ls:p`, `ls:v:<date>`, `ls:n:<date>`, `ls:nc:<date>`, `ls:g:<code>:<date>`; the host chat appends the group code. */
export function parseListData(data: string, pickedDate?: string): ListData | null {
  const [prefix, key, ...rest] = data.split(':');
  if (prefix !== 'ls') return null;
  if (key === 'g') {
    const date = rest.pop() ?? '';
    const groupCode = rest.join(':');
    return groupCode ? { kind: 'group', groupCode, date: date || null } : null;
  }
  if (!Object.hasOwn(KINDS, key)) return null;
  const kind = KINDS[key as keyof typeof KINDS];
  const date = kind === 'pick' ? (pickedDate ?? null) : (rest.shift() ?? null);
  return { kind, date, groupCode: rest.join(':') || null };
}

/** `/list`: what to reply, and the starter list saved per group and date. */
@Injectable()
export class LineListService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plans: PlansService,
    private readonly host: LineHostService,
  ) {}

  /** The JubBad group a LINE group may ask about: linked, on a Host plan or above. */
  async groupFor(lineGroupId: string): Promise<string | null> {
    const group = await this.prisma.group.findUnique({ where: { lineGroupId }, select: { code: true } });
    if (!group) return null;
    return planAtLeast(await this.plans.planForGroup(group.code), 'host') ? group.code : null;
  }

  /** `/list`, with or without a date. `direct` means the host's own chat, where buttons must name the group. */
  async ask(groupCode: string, arg: string | null, now: Date, direct: boolean): Promise<unknown[]> {
    if (arg === null) return this.question(groupCode, now, direct, false);
    const date = parseDateArg(arg, now);
    return date === null ? this.question(groupCode, now, direct, true) : this.show(groupCode, date, now, direct);
  }

  /** A tapped button. A date that is no longer usable gets the question again. */
  async act(groupCode: string, action: ListAction, now: Date, direct: boolean): Promise<unknown[]> {
    const { kind, date } = action;
    const today = bangkokToday(now);
    if (date === null || !isValidIsoDate(date) || date < today || date > addDays(today, 365)) {
      return this.question(groupCode, now, direct, false);
    }
    if (kind === 'yes' || kind === 'pick') return this.show(groupCode, date, now, direct);
    if (kind === 'remake' && (await this.memberPost(groupCode, date)) !== null) {
      return [prompt(REMAKE_WARNING, [postback(REMAKE_LABEL, this.data('nc', date, groupCode, direct))], direct)];
    }
    if (kind === 'view') {
      const current = await this.current(groupCode, date);
      if (current !== null) return [text(current)];
    }
    return [text(await this.save(groupCode, date, now))];
  }

  /** A linked host's `/list` in their own chat; null for anyone else, who is handled as before. */
  async direct(lineUserId: string, arg: string | null, now: Date): Promise<unknown[] | null> {
    const user = await this.host.userForLineUser(lineUserId);
    if (!user) return null;
    const groups = await this.prisma.group.findMany({
      where: { ownerId: user.id, lineDmEnabled: true },
      orderBy: [{ createdAt: 'desc' }, { code: 'asc' }],
      take: MAX_CHOICES,
      select: { code: true, name: true },
    });
    if (groups.length === 0) return [text(NO_GROUP_TEXT)];
    if (!planAtLeast(await this.plans.planForUser(user.id), 'host')) return [text(PLAN_TEXT)];
    if (groups.length === 1) return this.ask(groups[0].code, arg, now, true);
    const date = arg === null ? '' : (parseDateArg(arg, now) ?? '');
    const choices = groups.map((g) => ({ label: g.name?.trim() || g.code, data: `ls:g:${g.code}:${date}` }));
    return [groupChoiceMessage(WHICH_GROUP_TEXT, choices)];
  }

  /** A tap in the host's chat: ownership, the switch and the plan are checked again every time. */
  async directTap(lineUserId: string, data: string, pickedDate: string | undefined, now: Date): Promise<unknown[]> {
    const refused = [text(REFUSED_TEXT)];
    const action = parseListData(data, pickedDate);
    const user = await this.host.userForLineUser(lineUserId);
    if (!action?.groupCode || !user) return refused;
    const group = await this.prisma.group.findUnique({
      where: { code: action.groupCode },
      select: { code: true, ownerId: true, lineDmEnabled: true },
    });
    if (!group || group.ownerId !== user.id || !group.lineDmEnabled) return refused;
    if (!planAtLeast(await this.plans.planForGroup(group.code, now), 'host')) return refused;
    if (action.kind !== 'group') return this.act(group.code, action, now, true);
    return action.date === null
      ? this.question(group.code, now, true, false)
      : this.act(group.code, { kind: 'yes', date: action.date, groupCode: group.code }, now, true);
  }

  private async question(groupCode: string, now: Date, direct: boolean, dateOnly: boolean): Promise<unknown[]> {
    const settings = await this.settings(groupCode);
    const today = bangkokToday(now);
    const suggested = dateOnly ? null : suggestPlayDate(now, settings.playDays, settings.slots);
    const picker = {
      type: 'datetimepicker',
      label: suggested === null ? 'เลือกวัน' : 'เลือกวันอื่น',
      data: direct ? `ls:p:${groupCode}` : 'ls:p',
      mode: 'date',
      initial: suggested ?? today,
      min: today,
      max: addDays(today, 365),
    };
    if (suggested === null) return [prompt(PICK_TEXT, [picker], direct, true)];
    const yes = postback('ใช่', this.data('y', suggested, groupCode, direct));
    return [prompt(`สร้างลิสต์วัน${dateLabel(suggested)} ใช่ไหม`, [yes, picker], direct, true)];
  }

  /** The date's list if there is one (what members posted beats what the bot saved), else a new one. */
  private async show(groupCode: string, date: string, now: Date, direct: boolean): Promise<unknown[]> {
    const current = await this.current(groupCode, date);
    if (current === null) return [text(await this.save(groupCode, date, now))];
    const exists = `มีลิสต์ของวัน${dateLabel(date)} แล้ว`;
    const remake = postback(REMAKE_LABEL, this.data('n', date, groupCode, direct));
    if (!direct) {
      const view = postback(VIEW_LABEL, this.data('v', date, groupCode, direct));
      return [prompt(`${exists}${await this.startedBy(groupCode, date)}`, [view, remake], direct)];
    }
    return [text(exists), text(current), buttons(`ต้องการลิสต์ใหม่ของวัน${dateLabel(date)}?`, [remake])];
  }

  private async current(groupCode: string, date: string): Promise<string | null> {
    return (await this.memberPost(groupCode, date)) ?? (await this.starter(groupCode, date));
  }

  /** Who began the date's list: the bot if its own came first, else the first member to post; blank if unnamed. */
  private async startedBy(groupCode: string, date: string): Promise<string> {
    const posts = await this.prisma.lineRosterMessage.findMany({
      where: { groupId: groupCode },
      orderBy: { postedAt: 'asc' },
      select: { text: true, senderName: true, postedAt: true },
    });
    const first = posts.find((p) => listDateOf(p.text) === date);
    const bot = await this.prisma.lineStarterList.findUnique({
      where: { groupId_date: { groupId: groupCode, date } },
      select: { createdAt: true },
    });
    if (bot && (!first || bot.createdAt <= first.postedAt)) return ' (เริ่มโดยบอท)';
    return first?.senderName ? ` (เริ่มโดย ${first.senderName})` : '';
  }

  private data(key: 'y' | 'v' | 'n' | 'nc', date: string, groupCode: string, direct: boolean): string {
    return `ls:${key}:${date}${direct ? `:${groupCode}` : ''}`;
  }

  private async memberPost(groupCode: string, date: string): Promise<string | null> {
    const posts = await this.prisma.lineRosterMessage.findMany({
      where: { groupId: groupCode },
      orderBy: { postedAt: 'desc' },
      select: { text: true },
    });
    return posts.find((p) => listDateOf(p.text) === date)?.text ?? null;
  }

  private async starter(groupCode: string, date: string): Promise<string | null> {
    const row = await this.prisma.lineStarterList.findUnique({
      where: { groupId_date: { groupId: groupCode, date } },
      select: { text: true },
    });
    return row?.text ?? null;
  }

  private async save(groupCode: string, date: string, now: Date): Promise<string> {
    const settings = await this.settings(groupCode);
    const regulars = await this.prisma.player.findMany({ where: { groupId: groupCode, regular: true }, select: { name: true } });
    const list = buildList({ ...settings, date, regulars: regulars.map((p) => p.name) });
    try {
      await this.prisma.lineStarterList.upsert({
        where: { groupId_date: { groupId: groupCode, date } },
        create: { groupId: groupCode, date, text: list },
        update: { text: list },
      });
    } catch (error) {
      // Another tap saved this date first; both built it from the same settings.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
    }
    await this.prisma.lineStarterList.deleteMany({
      where: { groupId: groupCode, date: { lt: addDays(bangkokToday(now), -KEEP_DAYS) } },
    });
    return list;
  }

  private async settings(groupCode: string): Promise<{ venue: string | null; playDays: number[]; slots: ListSlot[]; size: number }> {
    const group = await this.prisma.group.findUniqueOrThrow({
      where: { code: groupCode },
      select: { defaultVenue: true, playDays: true, listSlots: true, listSize: true },
    });
    return {
      venue: group.defaultVenue,
      playDays: JSON.parse(group.playDays) as number[],
      slots: JSON.parse(group.listSlots) as ListSlot[],
      size: group.listSize,
    };
  }
}
