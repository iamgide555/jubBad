import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { buildList } from '../../../engines/list-post.ts';
import { LineClient } from './line-client.js';
import { LineHostService } from './line-host.service.js';
import { LineLinkService } from './line-link.service.js';
import { LineListService, parseListData } from './line-list.service.js';
import { LineRosterService } from './line-roster.service.js';
import { LineModule } from './line.module.js';

const NOW = new Date('2026-12-22T10:00:00+07:00'); // Tuesday
const DATE = '2026-12-24'; // Thursday
const SLOT = { start: '19:00', end: '22:00', courts: 2 };
const YES = { kind: 'yes' as const, date: DATE, groupCode: null };

type Action = { type: string; label: string; data: string; initial?: string; min?: string; max?: string; mode?: string };
type Message = {
  type: string; text?: string; altText?: string;
  template?: { text: string; actions: Action[] };
  quickReply?: { items: { action: Action }[] };
};

const texts = (messages: unknown[]) => (messages as Message[]).filter((m) => m.type === 'text').map((m) => m.text!);
const buttons = (messages: unknown[]) => (messages as Message[]).flatMap((m) => m.template?.actions ?? m.quickReply?.items.map((i) => i.action) ?? []);
const question = (messages: unknown[]) => (messages as Message[])[0].template?.text ?? (messages as Message[])[0].text?.split('\n')[0];

describe('LineListService', () => {
  const fakeClient = { reply: vi.fn(), replyMessages: vi.fn(), groupName: vi.fn(), memberProfile: vi.fn(), leave: vi.fn() };
  let prisma: PrismaService;
  let lists: LineListService;
  let link: LineLinkService;
  let host: LineHostService;
  let roster: LineRosterService;
  const userIds: string[] = [];
  const closers: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [PrismaModule, LineModule] })
      .overrideProvider(LineClient)
      .useValue(fakeClient)
      .compile();
    prisma = moduleRef.get(PrismaService);
    lists = moduleRef.get(LineListService);
    link = moduleRef.get(LineLinkService);
    host = moduleRef.get(LineHostService);
    roster = moduleRef.get(LineRosterService);
    closers.push(() => moduleRef.close());
  });

  afterAll(async () => {
    const groups = await prisma.group.findMany({ where: { ownerId: { in: userIds } }, select: { code: true } });
    const codes = groups.map((g) => g.code);
    await prisma.player.deleteMany({ where: { groupId: { in: codes } } });
    await prisma.group.deleteMany({ where: { code: { in: codes } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    for (const close of closers) await close();
  });

  async function user(plan = 'host') {
    const lineUserId = `U${randomUUID().replace(/-/g, '')}`;
    const row = await prisma.user.create({
      data: { email: `ll-${randomUUID()}@example.test`, passwordHash: 'x', role: 'host', plan, lineUserId, lineLinkedAt: new Date() },
    });
    userIds.push(row.id);
    return { id: row.id, lineUserId };
  }

  async function group(ownerId: string, extra: Record<string, unknown> = {}) {
    const code = `ll-${randomUUID().slice(0, 10)}`;
    const lineGroupId = `C${randomUUID().replace(/-/g, '')}`;
    await prisma.group.create({
      data: {
        code, name: code, ownerId, lineGroupId, lineDmEnabled: true,
        defaultVenue: 'KIP', playDays: '[4]', listSlots: JSON.stringify([SLOT]), listSize: 6, ...extra,
      },
    });
    await prisma.player.createMany({
      data: [
        { groupId: code, name: 'ปอม', aliases: '[]', regular: true },
        { groupId: code, name: 'ตี๋', aliases: '[]', regular: true },
        { groupId: code, name: 'ขาจร', aliases: '[]' },
      ],
    });
    return { code, lineGroupId };
  }

  const owned = async (extra: Record<string, unknown> = {}) => {
    const owner = await user();
    return { owner, ...(await group(owner.id, extra)) };
  };
  const rows = (groupId: string) => prisma.lineStarterList.findMany({ where: { groupId } });
  const expected = (date = DATE) =>
    buildList({ date, venue: 'KIP', slots: [SLOT], regulars: ['ปอม', 'ตี๋'], size: 6 });
  const post = (groupId: string, text: string) =>
    prisma.lineRosterMessage.create({ data: { groupId, text, postedAt: new Date(), lineMessageId: randomUUID() } });
  const signed = `แบด 24/12/2026\n@ KIP\n19.00-22.00\n1. ตี๋\n2. ปอม\n3. ใหม่`;

  it('asks about the next play day, with a date picker', async () => {
    const g = await owned();
    const messages = await lists.ask(g.code, null, NOW, false);
    expect(question(messages)).toBe('สร้างลิสต์วันพฤหัส 24/12/2026 ใช่ไหม');
    expect(messages).toHaveLength(1);
    expect((messages as Message[])[0]).toMatchObject({ type: 'text', text: expect.stringContaining('/list 24/12') });
    const [yes, pick] = buttons(messages);
    expect(yes).toMatchObject({ type: 'postback', label: 'ใช่', data: `ls:y:${DATE}` });
    expect(pick).toMatchObject({
      type: 'datetimepicker', label: 'เลือกวันอื่น', data: 'ls:p', mode: 'date',
      initial: DATE, min: '2026-12-22', max: '2027-12-22',
    });
  });

  it('asks for a date only, with no play day or a date it cannot use', async () => {
    const g = await owned({ playDays: '[]' });
    for (const messages of [await lists.ask(g.code, null, NOW, false), await lists.ask(g.code, '31/2', NOW, false)]) {
      expect(question(messages)).toBe('เลือกวันที่จะเล่น');
      expect(buttons(messages).map((a) => a.type)).toEqual(['datetimepicker']);
    }
    expect(await rows(g.code)).toEqual([]);
  });

  it('writes the list with the regulars and saves it; a typed date goes straight there', async () => {
    const g = await owned();
    expect(texts(await lists.act(g.code, YES, NOW, false))).toEqual([expected()]);
    expect((await rows(g.code)).map((r) => [r.date, r.text])).toEqual([[DATE, expected()]]);
    expect(texts(await lists.ask(g.code, '31/12', NOW, false))).toEqual([expected('2026-12-31')]);
  });

  it('a second ask for the date shows the same list, not a new one', async () => {
    const g = await owned();
    await lists.act(g.code, YES, NOW, false);
    await prisma.player.updateMany({ where: { groupId: g.code, name: 'ขาจร' }, data: { regular: true } });
    const again = await lists.act(g.code, YES, NOW, false);
    expect(again).toHaveLength(1);
    expect(texts(again)).toEqual(['มีลิสต์ของวันพฤหัส 24/12/2026 แล้ว (เริ่มโดยบอท)']);
    expect(buttons(again)).toMatchObject([
      { label: 'ดูลิสต์', data: `ls:v:${DATE}` },
      { label: 'สร้างใหม่', data: `ls:n:${DATE}` },
    ]);
    expect(await rows(g.code)).toHaveLength(1);
  });

  it('two taps at once keep one list', async () => {
    const g = await owned();
    const both = await Promise.all([lists.act(g.code, YES, NOW, false), lists.act(g.code, YES, NOW, false)]);
    for (const messages of both) expect(texts(messages)).toContain(expected());
    expect(await rows(g.code)).toHaveLength(1);
  });

  it('a list a member posted for the date wins over the saved one; other dates do not', async () => {
    const g = await owned();
    const view = { kind: 'view' as const, date: DATE, groupCode: null };
    await lists.act(g.code, YES, NOW, false);
    await post(g.code, signed.replace('24/12', '31/12'));
    expect(texts(await lists.act(g.code, view, NOW, false))).toEqual([expected()]);
    await post(g.code, signed);
    expect(texts(await lists.act(g.code, view, NOW, false))).toEqual([signed]);
  });

  it('names whoever posted the date first, not whoever edited it last', async () => {
    const g = await owned();
    const from = (senderName: string | null, minute: number) =>
      prisma.lineRosterMessage.create({
        data: { groupId: g.code, text: signed, senderName, postedAt: new Date(Date.UTC(2026, 11, 20, 0, minute)), lineMessageId: randomUUID() },
      });
    await from('แนน', 1);
    await from('ตี๋', 2);
    expect(texts(await lists.act(g.code, YES, NOW, false))).toEqual(['มีลิสต์ของวันพฤหัส 24/12/2026 แล้ว (เริ่มโดย แนน)']);
    await from(null, 0);
    expect(texts(await lists.act(g.code, YES, NOW, false))).toEqual(['มีลิสต์ของวันพฤหัส 24/12/2026 แล้ว']);
  });

  it('keeps the whole list and buttons in the host chat', async () => {
    const g = await owned();
    await lists.act(g.code, YES, NOW, true);
    const again = await lists.act(g.code, YES, NOW, true);
    expect(texts(again)).toEqual(['มีลิสต์ของวันพฤหัส 24/12/2026 แล้ว', expected()]);
    expect((again as Message[])[2].template?.actions).toMatchObject([{ data: `ls:n:${DATE}:${g.code}` }]);
  });

  it('the start page never sees the saved list', async () => {
    const g = await owned();
    await lists.act(g.code, YES, NOW, false);
    expect(await roster.latest(g.code, NOW)).toBeNull();
  });

  it('remakes the saved list, warning first when members have signed', async () => {
    const g = await owned();
    await lists.act(g.code, YES, NOW, false);
    await prisma.group.update({ where: { code: g.code }, data: { defaultVenue: 'ใหม่' } });
    const remake = { kind: 'remake' as const, date: DATE, groupCode: null };
    expect(texts(await lists.act(g.code, remake, NOW, false))[0]).toContain('@ ใหม่');
    expect((await rows(g.code))[0].text).toContain('@ ใหม่');

    await post(g.code, signed);
    await prisma.group.update({ where: { code: g.code }, data: { defaultVenue: 'อีกที่' } });
    const warned = await lists.act(g.code, remake, NOW, false);
    expect(question(warned)).toBe('รายชื่อที่โพสต์ไว้จะไม่ถูกย้ายมา สร้างใหม่?');
    expect(buttons(warned)).toMatchObject([{ label: 'สร้างใหม่', data: `ls:nc:${DATE}` }]);
    expect((await rows(g.code))[0].text).toContain('@ ใหม่');
    await lists.act(g.code, { kind: 'confirm', date: DATE, groupCode: null }, NOW, false);
    expect((await rows(g.code))[0].text).toContain('@ อีกที่');
  });

  it('a button with a past or broken date asks again and saves nothing', async () => {
    const g = await owned();
    for (const date of ['2026-12-21', '2027-12-23', 'nope', null]) {
      for (const kind of ['yes', 'pick', 'remake', 'confirm'] as const) {
        const messages = await lists.act(g.code, { kind, date, groupCode: null }, NOW, false);
        expect(question(messages)).toContain('24/12/2026');
      }
    }
    expect(await rows(g.code)).toEqual([]);
  });

  it('drops saved lists long past', async () => {
    const g = await owned();
    await prisma.lineStarterList.create({ data: { groupId: g.code, date: '2026-11-01', text: 'old' } });
    await lists.act(g.code, YES, NOW, false);
    expect((await rows(g.code)).map((r) => r.date)).toEqual([DATE]);
  });

  it('answers a LINE group only when it is linked to a Host plan', async () => {
    const paid = await owned();
    const free = await user('free');
    const unpaid = await group(free.id);
    expect(await lists.groupFor(paid.lineGroupId)).toBe(paid.code);
    expect(await lists.groupFor(unpaid.lineGroupId)).toBeNull();
    expect(await lists.groupFor('Cnobody')).toBeNull();
  });

  it('parses its own button data', () => {
    expect(parseListData(`ls:y:${DATE}`)).toEqual(YES);
    expect(parseListData('ls:p', DATE)).toEqual({ kind: 'pick', date: DATE, groupCode: null });
    expect(parseListData(`ls:nc:${DATE}:abc`)).toEqual({ kind: 'confirm', date: DATE, groupCode: 'abc' });
    expect(parseListData('ls:p:abc', DATE)).toEqual({ kind: 'pick', date: DATE, groupCode: 'abc' });
    expect(parseListData('ls:g:abc:')).toEqual({ kind: 'group', groupCode: 'abc', date: null });
    expect(parseListData('pr:1:abc')).toBeNull();
    expect(parseListData('ls:zz')).toBeNull();
  });

  it('in the host chat: none, one and two groups, and the plan', async () => {
    const none = await user();
    expect(texts((await lists.direct(none.lineUserId, null, NOW))!)[0]).toContain('ยังไม่มีก๊วนที่เปิดรับรายชื่อ');
    expect(await lists.direct('Uguest', null, NOW)).toBeNull();
    const free = await user('free');
    await group(free.id);
    expect(texts((await lists.direct(free.lineUserId, null, NOW))!)).toEqual(['คำสั่ง /list ใช้ได้กับแพ็กเกจ Host ขึ้นไป']);

    const one = await owned();
    const asked = (await lists.direct(one.owner.lineUserId, null, NOW))!;
    expect(buttons(asked)[0].data).toBe(`ls:y:${DATE}:${one.code}`);
    expect(texts(await lists.directTap(one.owner.lineUserId, buttons(asked)[0].data, undefined, NOW))).toEqual([expected()]);

    const second = await group(one.owner.id);
    const choose = (await lists.direct(one.owner.lineUserId, '31/12', NOW))! as Message[];
    const data = choose[0].quickReply!.items.map((i) => i.action.data);
    expect(data.sort()).toEqual([`ls:g:${one.code}:2026-12-31`, `ls:g:${second.code}:2026-12-31`].sort());
    expect(texts(await lists.directTap(one.owner.lineUserId, `ls:g:${second.code}:2026-12-31`, undefined, NOW)))
      .toEqual([expected('2026-12-31')]);
    const unDated = await lists.directTap(one.owner.lineUserId, `ls:g:${second.code}:`, undefined, NOW);
    expect(buttons(unDated)[0].data).toBe(`ls:y:${DATE}:${second.code}`);
  });

  it('refuses a host-chat tap for a group that is not theirs or has chat rosters off', async () => {
    const theirs = await owned();
    const me = await owned({ lineDmEnabled: false });
    for (const data of [`ls:y:${DATE}:${theirs.code}`, `ls:y:${DATE}:${me.code}`, `ls:y:${DATE}`]) {
      expect(texts(await lists.directTap(me.owner.lineUserId, data, undefined, NOW))).toEqual(['ทำรายการไม่สำเร็จ พิมพ์ /list ใหม่']);
    }
    expect(await rows(theirs.code)).toEqual([]);
    expect(await rows(me.code)).toEqual([]);
  });

  it('forgets saved lists wherever captured posts are forgotten', async () => {
    const forget: [string, (g: Awaited<ReturnType<typeof owned>>) => Promise<unknown>][] = [
      ['unlink', (g) => link.unlink(g.code)],
      ['bot removed', (g) => link.markLeft(g.lineGroupId)],
      ['chat rosters off', (g) => host.setEnabled(g.code, false)],
      ['host unlink', (g) => host.unlink(g.owner.id)],
      ['group deleted', async (g) => {
        await prisma.player.deleteMany({ where: { groupId: g.code } });
        await prisma.group.delete({ where: { code: g.code } });
      }],
    ];
    for (const [name, run] of forget) {
      const g = await owned();
      await lists.act(g.code, YES, NOW, false);
      await run(g);
      expect(await rows(g.code), name).toEqual([]);
    }
  });
});
