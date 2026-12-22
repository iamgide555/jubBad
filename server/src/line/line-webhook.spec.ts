import { createHmac, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';
import request from 'supertest';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { addDays, bangkokToday } from '../../../engines/list-post.ts';
import { MAX_ATTEMPTS } from '../auth/login-throttle.js';
import { LineClient, type MemberProfile } from './line-client.js';
import { LineGroupCommands } from './line-group-commands.js';
import { LineAccountsService } from './line-accounts.service.js';
import { LineHostService } from './line-host.service.js';
import { LineLinkService } from './line-link.service.js';
import { PasswordResetService } from '../auth/password-reset.service.js';
import { LineModule } from './line.module.js';

const SECRET = 'test-secret';
const ROSTER = 'ก๊วนพฤหัส 8/10/26\n19.00-21.00\n1. ตั้ม\n2. มด\n3. นก';
const FAIL_TEXT = 'รหัสไม่ถูกต้องหรือหมดอายุ ตรวจรหัสได้ที่ JubBad > ตั้งค่ากลุ่ม > LINE';

describe('POST /line/webhook', () => {
  const saved = { ...process.env };
  const fakeClient = { reply: vi.fn(), replyMessages: vi.fn(), groupName: vi.fn(), memberProfile: vi.fn(), userProfile: vi.fn(), leave: vi.fn(), linkRichMenu: vi.fn(), unlinkRichMenu: vi.fn() };
  let app: INestApplication;
  let prisma: PrismaService;
  let link: LineLinkService;
  let host: LineHostService;
  let server: ReturnType<INestApplication['getHttpServer']>;
  let hostId: string;
  let freeId: string;

  const lineId = () => `C${randomUUID().replace(/-/g, '')}`;

  function sign(body: string, secret = SECRET): string {
    return createHmac('sha256', secret).update(body).digest('base64');
  }

  function post(events: unknown[], signature?: string, body?: string) {
    const raw = body ?? JSON.stringify({ destination: 'Ubot', events });
    return request(server)
      .post('/line/webhook')
      .set('Content-Type', 'application/json')
      .set('x-line-signature', signature ?? sign(raw))
      .send(raw);
  }

  // Recent on purpose: capture purges anything older than 30 days at once.
  let ts = Date.now() - 60 * 60 * 1000;
  function textEvent(groupId: string, text: string, opts: { userId?: string | null; id?: string; at?: number } = {}) {
    const userId = opts.userId === undefined ? 'U1' : opts.userId;
    return {
      type: 'message',
      timestamp: opts.at ?? ts++,
      replyToken: `rt-${randomUUID()}`,
      source: { type: 'group', groupId, ...(userId === null ? {} : { userId }) },
      message: { type: 'text', id: opts.id ?? randomUUID(), text },
    };
  }

  async function groupWithCode(ownerId = hostId) {
    const code = `wh-${randomUUID().slice(0, 10)}`;
    await prisma.group.create({ data: { code, name: `ก๊วน ${code}`, ownerId } });
    const made = await link.createCode(code);
    return { code, linkCode: made.code };
  }

  async function linkedGroup(ownerId = hostId) {
    const lineGroupId = lineId();
    const code = `wh-${randomUUID().slice(0, 10)}`;
    await prisma.group.create({ data: { code, name: code, ownerId, lineGroupId, lineLinkedAt: new Date() } });
    return { code, lineGroupId };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [PrismaModule, LineModule] })
      .overrideProvider(LineClient)
      .useValue(fakeClient)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    prisma = app.get(PrismaService);
    link = app.get(LineLinkService);
    host = app.get(LineHostService);
    await app.init();
    server = app.getHttpServer();
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const tag = randomUUID();
    hostId = (
      await prisma.user.create({
        data: { email: `wh-host-${tag}@example.test`, passwordHash: 'x', role: 'host', plan: 'host' },
      })
    ).id;
    freeId = (
      await prisma.user.create({
        data: { email: `wh-free-${tag}@example.test`, passwordHash: 'x', role: 'host', plan: 'free' },
      })
    ).id;
  });

  afterAll(async () => {
    // Roster capture lists its senders (U1 by default) in the global LINE account directory.
    await prisma.lineAccount.deleteMany({ where: { lineUserId: 'U1' } });
    await app.close();
  });

  beforeEach(() => {
    process.env.LINE_CHANNEL_SECRET = SECRET;
    process.env.LINE_CHANNEL_ACCESS_TOKEN = 'token';
    fakeClient.reply.mockReset().mockResolvedValue(undefined);
    fakeClient.replyMessages.mockReset().mockResolvedValue(undefined);
    fakeClient.leave.mockReset().mockResolvedValue(undefined);
    fakeClient.linkRichMenu.mockReset().mockResolvedValue(true);
    fakeClient.unlinkRichMenu.mockReset().mockResolvedValue(true);
    fakeClient.groupName.mockReset().mockResolvedValue('ก๊วนพฤหัส LINE');
    fakeClient.memberProfile.mockReset().mockResolvedValue({ displayName: 'Nok', pictureUrl: null });
    fakeClient.userProfile.mockReset().mockResolvedValue({ displayName: 'Host', pictureUrl: 'https://p/host' });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...saved };
  });

  describe('signature', () => {
    it('answers 503 when the channel is not configured', async () => {
      delete process.env.LINE_CHANNEL_SECRET;
      await post([]).expect(503);
    });

    it('refuses a missing signature', async () => {
      const raw = JSON.stringify({ events: [] });
      await request(server).post('/line/webhook').set('Content-Type', 'application/json').send(raw).expect(401);
    });

    it('refuses a tampered body', async () => {
      const raw = JSON.stringify({ events: [] });
      const tampered = JSON.stringify({ events: [], x: 1 });
      await post([], sign(raw), tampered).expect(401);
    });

    it('accepts a correctly signed body with no events (LINE verify)', async () => {
      const res = await post([]).expect(200);
      expect(res.body).toEqual({ ok: true });
    });
  });

  describe('/link', () => {
    it.each(['unlink', 'left'] as const)('does not recreate directory after %s during profile lookup', async (how) => {
      const { code, linkCode } = await groupWithCode();
      const lg = lineId();
      const sender = `U${randomUUID()}`;
      let complete!: (profile: MemberProfile) => void;
      let started!: () => void;
      const waiting = new Promise<MemberProfile>((resolve) => { complete = resolve; });
      const entered = new Promise<void>((resolve) => { started = resolve; });
      fakeClient.memberProfile.mockImplementationOnce(() => {
        started();
        return waiting;
      });
      const response = post([textEvent(lg, `/link ${linkCode}`, { userId: sender })]).then((res) => res);
      await entered;
      try {
        if (how === 'unlink') await link.unlink(code);
        else await link.markLeft(lg);
      } finally {
        complete({ displayName: 'Sender', pictureUrl: null });
      }
      expect((await response).status).toBe(200);
      expect(await prisma.lineAccountGroup.count({ where: { groupId: code } })).toBe(0);
      expect(await prisma.lineAccount.count({ where: { lineUserId: sender } })).toBe(0);
    });

    it('records only successful sender in redeemed group with profile and no player link', async () => {
      const { code, linkCode } = await groupWithCode();
      const { code: other } = await groupWithCode();
      const lg = lineId();
      const sender = `U${randomUUID()}`;
      const rejectedSender = `U${randomUUID()}`;
      fakeClient.memberProfile.mockResolvedValue({ displayName: 'Sender', pictureUrl: 'https://p/sender' });
      await post([textEvent(lg, `/link ${linkCode}`, { userId: sender })]).expect(200);
      expect(fakeClient.memberProfile).toHaveBeenCalledExactlyOnceWith(lg, sender);
      expect(await prisma.lineAccountGroup.findMany({ where: { lineAccount: { lineUserId: sender } } })).toMatchObject([
        { groupId: code, source: 'link' },
      ]);
      expect(await prisma.lineAccountGroup.count({ where: { groupId: other } })).toBe(0);
      expect(await prisma.lineAccount.findUnique({ where: { lineUserId: sender } })).toMatchObject({ displayName: 'Sender', pictureUrl: 'https://p/sender' });
      expect(await prisma.playerLineAccount.count({ where: { groupId: code } })).toBe(0);
      fakeClient.memberProfile.mockClear();
      await post([textEvent(lg, `/link ${linkCode}`, { userId: rejectedSender })]).expect(200);
      expect(fakeClient.memberProfile).not.toHaveBeenCalled();
      expect(await prisma.lineAccount.count({ where: { lineUserId: rejectedSender } })).toBe(0);
    });

    it.each(['null', 'reject'] as const)('still records unknown sender profile when lookup returns %s', async (failure) => {
      const { code, linkCode } = await groupWithCode();
      const sender = `U${randomUUID()}`;
      if (failure === 'null') fakeClient.memberProfile.mockResolvedValueOnce(null);
      else fakeClient.memberProfile.mockRejectedValueOnce(new Error('profile offline'));
      await post([textEvent(lineId(), `/link ${linkCode}`, { userId: sender })]).expect(200);
      expect(await prisma.lineAccountGroup.findFirst({ where: { groupId: code, lineAccount: { lineUserId: sender } } })).toMatchObject({ source: 'link' });
      expect(await prisma.lineAccount.findUnique({ where: { lineUserId: sender } })).toMatchObject({ displayName: null, pictureUrl: null });
      expect(fakeClient.reply.mock.calls[0][1]).not.toBe(FAIL_TEXT);
    });

    it('directory write failure does not undo group linking or its success reply', async () => {
      const { code, linkCode } = await groupWithCode();
      const lg = lineId();
      const touch = vi.spyOn(app.get(LineAccountsService), 'touch').mockRejectedValueOnce(new Error('directory offline'));
      await post([textEvent(lg, `/link ${linkCode}`)]).expect(200);
      expect(touch).toHaveBeenCalledTimes(1);
      expect((await prisma.group.findUniqueOrThrow({ where: { code } })).lineGroupId).toBe(lg);
      expect(fakeClient.reply.mock.calls[0][1]).not.toBe(FAIL_TEXT);
      expect(await link.redeem(lg, linkCode)).toBeNull();
    });

    it('missing sender still links group without profile lookup or directory write', async () => {
      const { code, linkCode } = await groupWithCode();
      const lg = lineId();
      const touch = vi.spyOn(app.get(LineAccountsService), 'touch');
      await post([textEvent(lg, `/link ${linkCode}`, { userId: null })]).expect(200);
      expect((await prisma.group.findUniqueOrThrow({ where: { code } })).lineGroupId).toBe(lg);
      expect(touch).not.toHaveBeenCalled();
      expect(fakeClient.memberProfile).not.toHaveBeenCalled();
    });

    it('invalid and expired codes do not observe senders', async () => {
      const { code, linkCode } = await groupWithCode();
      await prisma.lineLinkCode.updateMany({ where: { groupId: code }, data: { expiresAt: new Date(0) } });
      const touch = vi.spyOn(app.get(LineAccountsService), 'touch');
      await post([textEvent(lineId(), `/link ${linkCode}`), textEvent(lineId(), '/link ZZZZZZ')]).expect(200);
      expect(fakeClient.memberProfile).not.toHaveBeenCalled();
      expect(touch).not.toHaveBeenCalled();
    });

    it('links the LINE group on a valid code and replies once with what the bot keeps', async () => {
      const { code, linkCode } = await groupWithCode();
      const lg = lineId();
      await post([textEvent(lg, `/link ${linkCode}`)]).expect(200);
      expect((await prisma.group.findUniqueOrThrow({ where: { code } })).lineGroupId).toBe(lg);
      expect(fakeClient.reply).toHaveBeenCalledTimes(1);
      const text = fakeClient.reply.mock.calls[0][1] as string;
      expect(text).toContain(`ก๊วน ${code}`);
      expect(text).toContain('เฉพาะข้อความรายชื่อ');
    });

    it('accepts a loosely typed command', async () => {
      const { code, linkCode } = await groupWithCode();
      const lg = lineId();
      await post([textEvent(lg, `  /LINK ${linkCode.toLowerCase()}  `)]).expect(200);
      expect((await prisma.group.findUniqueOrThrow({ where: { code } })).lineGroupId).toBe(lg);
    });

    it('replies once with the generic failure text on a wrong code, and links nothing', async () => {
      const { code } = await groupWithCode();
      await post([textEvent(lineId(), '/link ZZZZZZ')]).expect(200);
      expect(fakeClient.reply).toHaveBeenCalledTimes(1);
      const text = fakeClient.reply.mock.calls[0][1] as string;
      expect(text).toBe(FAIL_TEXT);
      expect((await prisma.group.findUniqueOrThrow({ where: { code } })).lineGroupId).toBeNull();
    });

    it('stays silent once one sender is throttled, but another sender can still link', async () => {
      const { code, linkCode } = await groupWithCode();
      const lg = lineId();
      for (let i = 0; i < 10; i++) await post([textEvent(lg, '/link BADBAD', { userId: 'Ugriefer' })]).expect(200);
      expect(fakeClient.reply).toHaveBeenCalledTimes(10);
      fakeClient.reply.mockClear();
      await post([textEvent(lg, `/link ${linkCode}`, { userId: 'Ugriefer' })]).expect(200);
      expect(fakeClient.reply).not.toHaveBeenCalled();
      expect((await prisma.group.findUniqueOrThrow({ where: { code } })).lineGroupId).toBeNull();
      await post([textEvent(lg, `/link ${linkCode}`, { userId: 'Uhost' })]).expect(200);
      expect((await prisma.group.findUniqueOrThrow({ where: { code } })).lineGroupId).toBe(lg);
    });

    it('links once when the same code arrives twice in one batch', async () => {
      const { code, linkCode } = await groupWithCode();
      const lg = lineId();
      await post([textEvent(lg, `/link ${linkCode}`), textEvent(lg, `/link ${linkCode}`)]).expect(200);
      expect((await prisma.group.findUniqueOrThrow({ where: { code } })).lineGroupId).toBe(lg);
      const texts = fakeClient.reply.mock.calls.map((c) => c[1] as string);
      expect(texts.filter((t) => t === FAIL_TEXT)).toHaveLength(1);
      expect(texts).toHaveLength(2);
    });

    it('is not treated as roster capture', async () => {
      const { code, lineGroupId } = await linkedGroup();
      await post([textEvent(lineGroupId, '/link ABC234')]).expect(200);
      expect(await prisma.lineRosterMessage.count({ where: { groupId: code } })).toBe(0);
    });
  });

  describe('capture', () => {
    it('stores a roster from a linked group with the sender name', async () => {
      const { code, lineGroupId } = await linkedGroup();
      const id = randomUUID();
      const AT = Date.now() - 5 * 60 * 1000;
      await post([textEvent(lineGroupId, ROSTER, { id, at: AT })]).expect(200);
      const row = await prisma.lineRosterMessage.findUniqueOrThrow({ where: { lineMessageId: id } });
      expect(row).toMatchObject({ groupId: code, senderName: 'Nok', senderUserId: 'U1' });
      expect(row.postedAt.getTime()).toBe(AT);
    });

    it('stores a redelivered message once', async () => {
      const { code, lineGroupId } = await linkedGroup();
      const event = textEvent(lineGroupId, ROSTER);
      await post([event]).expect(200);
      await post([event]).expect(200);
      expect(await prisma.lineRosterMessage.count({ where: { groupId: code } })).toBe(1);
    });

    it('does not store ordinary chat', async () => {
      const { code, lineGroupId } = await linkedGroup();
      await post([textEvent(lineGroupId, 'ไปไหมคืนนี้')]).expect(200);
      expect(await prisma.lineRosterMessage.count({ where: { groupId: code } })).toBe(0);
    });

    it('does not store anything for a free owner', async () => {
      const { code, lineGroupId } = await linkedGroup(freeId);
      await post([textEvent(lineGroupId, ROSTER)]).expect(200);
      expect(await prisma.lineRosterMessage.count({ where: { groupId: code } })).toBe(0);
    });

    it('stores a message with no user id, with null sender fields and no name lookup', async () => {
      const { lineGroupId } = await linkedGroup();
      const id = randomUUID();
      await post([textEvent(lineGroupId, ROSTER, { id, userId: null })]).expect(200);
      const row = await prisma.lineRosterMessage.findUniqueOrThrow({ where: { lineMessageId: id } });
      expect([row.senderUserId, row.senderName]).toEqual([null, null]);
      expect(fakeClient.memberProfile).not.toHaveBeenCalled();
    });

    it('ignores messages from a one-to-one chat', async () => {
      const { code } = await linkedGroup();
      const event = { ...textEvent(lineId(), ROSTER), source: { type: 'user', userId: 'U1' } };
      await post([event]).expect(200);
      expect(await prisma.lineRosterMessage.count({ where: { groupId: code } })).toBe(0);
    });

    it('answers 200 even when one event in the batch fails', async () => {
      const { code, lineGroupId } = await linkedGroup();
      fakeClient.memberProfile.mockRejectedValueOnce(new Error('LINE exploded'));
      const first = randomUUID();
      const second = randomUUID();
      await post([textEvent(lineGroupId, ROSTER, { id: first }), textEvent(lineGroupId, ROSTER, { id: second })]).expect(200);
      expect(await prisma.lineRosterMessage.count({ where: { groupId: code, lineMessageId: second } })).toBe(1);
    });
  });

  describe('edit, unsend and leave', () => {
    it('follows an edited message', async () => {
      const { lineGroupId } = await linkedGroup();
      const id = randomUUID();
      await post([textEvent(lineGroupId, ROSTER, { id })]).expect(200);
      const edited = { ...textEvent(lineGroupId, `${ROSTER}\n4. แมว`, { id }), type: 'messageEdited' };
      await post([edited]).expect(200);
      expect((await prisma.lineRosterMessage.findUniqueOrThrow({ where: { lineMessageId: id } })).text).toBe(`${ROSTER}\n4. แมว`);
    });

    it('removes an unsent message', async () => {
      const { lineGroupId } = await linkedGroup();
      const id = randomUUID();
      await post([textEvent(lineGroupId, ROSTER, { id })]).expect(200);
      await post([{ type: 'unsend', timestamp: ts++, source: { type: 'group', groupId: lineGroupId }, unsend: { messageId: id } }]).expect(200);
      expect(await prisma.lineRosterMessage.count({ where: { lineMessageId: id } })).toBe(0);
    });

    it('unlinks and remembers when the bot leaves the group', async () => {
      const { code, lineGroupId } = await linkedGroup();
      const id = randomUUID();
      await post([textEvent(lineGroupId, ROSTER, { id })]).expect(200);
      await post([{ type: 'leave', timestamp: ts++, source: { type: 'group', groupId: lineGroupId } }]).expect(200);
      const group = await prisma.group.findUniqueOrThrow({ where: { code } });
      expect(group.lineGroupId).toBeNull();
      expect(group.lineLeftAt).not.toBeNull();
      expect(await prisma.lineRosterMessage.count({ where: { groupId: code } })).toBe(0);
    });

    it('ignores events it does not know', async () => {
      await post([{ type: 'follow', timestamp: ts++, source: { type: 'user', userId: 'U1' } }, { type: 'join', timestamp: ts++, source: { type: 'group', groupId: lineId() } }]).expect(200);
    });
  });

  describe('host direct messages', () => {
    const lineUser = () => `U${randomUUID().replace(/-/g, '')}`;

    function dm(userId: string, text: string, opts: { id?: string; replyToken?: string | null } = {}) {
      return {
        type: 'message',
        timestamp: ts++,
        ...(opts.replyToken === null ? {} : { replyToken: opts.replyToken ?? `rt-${randomUUID()}` }),
        source: { type: 'user', userId },
        message: { type: 'text', id: opts.id ?? randomUUID(), text },
      };
    }

    function postback(userId: string, data: string, opts: { replyToken?: string | null } = {}) {
      return {
        type: 'postback',
        timestamp: ts++,
        ...(opts.replyToken === null ? {} : { replyToken: opts.replyToken ?? `rt-${randomUUID()}` }),
        source: { type: 'user', userId },
        postback: { data },
      };
    }

    async function makeUser(lineUserId: string | null = null) {
      return (
        await prisma.user.create({
          data: {
            email: `wh-dm-${randomUUID()}@example.test`,
            passwordHash: 'x',
            role: 'host',
            plan: 'host',
            ...(lineUserId ? { lineUserId, lineLinkedAt: new Date() } : {}),
          },
        })
      ).id;
    }

    /** A group the host owns; DM capture is on unless said otherwise, since only those groups are offered. */
    async function ownedGroup(ownerId: string, lineDmEnabled = true) {
      const code = `wh-${randomUUID().slice(0, 10)}`;
      await prisma.group.create({ data: { code, name: `ก๊วน ${code}`, ownerId, lineDmEnabled } });
      return code;
    }

    /** The label and data of every Quick Reply button in the one replyMessages call. */
    function buttons(): { label: string; data: string }[] {
      expect(fakeClient.replyMessages).toHaveBeenCalledTimes(1);
      const [message] = fakeClient.replyMessages.mock.calls[0][1] as { quickReply: { items: { action: { label: string; data: string } }[] } }[];
      return message.quickReply.items.map(({ action }) => action);
    }

    it('links the LINE account on a valid host code and replies once', async () => {
      const userId = await makeUser();
      const { code } = await host.createCode(await ownedGroup(userId, false));
      const line = lineUser();
      await post([dm(line, `/link ${code}`)]).expect(200);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).lineUserId).toBe(line);
      expect(fakeClient.reply).toHaveBeenCalledTimes(1);
      const text = fakeClient.reply.mock.calls[0][1] as string;
      expect(text).not.toBe(FAIL_TEXT);
      expect(text).toContain('เฉพาะข้อความรายชื่อ');
    });

    it.each(['null', 'reject', 'write'] as const)('host link survives profile/directory failure: %s', async (failure) => {
      const userId = await makeUser();
      const groupCode = await ownedGroup(userId, false);
      const { code } = await host.createCode(groupCode);
      const line = lineUser();
      if (failure === 'null') fakeClient.userProfile.mockResolvedValueOnce(null);
      if (failure === 'reject') fakeClient.userProfile.mockRejectedValueOnce(new Error('profile offline'));
      const touch = vi.spyOn(app.get(LineAccountsService), 'touch');
      if (failure === 'write') touch.mockRejectedValueOnce(new Error('directory offline'));
      await post([dm(line, `/link ${code}`)]).expect(200);
      expect(fakeClient.userProfile).toHaveBeenCalledExactlyOnceWith(line);
      expect(touch).toHaveBeenCalledTimes(1);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).lineUserId).toBe(line);
      expect(fakeClient.reply.mock.calls[0][1]).not.toBe(FAIL_TEXT);
      expect(await host.redeem(line, code)).toBeNull();
      if (failure !== 'write') {
        expect(await prisma.lineAccount.findUnique({ where: { lineUserId: line } })).toMatchObject({ displayName: null, pictureUrl: null });
        expect(await prisma.lineAccountGroup.findFirst({ where: { groupId: groupCode, lineAccount: { lineUserId: line } } })).toMatchObject({ source: 'host' });
      }
    });

    it('names the group the code was made for in the reply, and switches only that group on', async () => {
      const userId = await makeUser();
      const first = await ownedGroup(userId, false);
      const second = await ownedGroup(userId, false);
      const { code } = await host.createCode(first);
      const line = lineUser();
      await post([dm(line, `/link ${code}`)]).expect(200);
      expect(fakeClient.reply).toHaveBeenCalledTimes(1);
      const text = fakeClient.reply.mock.calls[0][1] as string;
      expect(text).toContain(`«ก๊วน ${first}»`);
      expect(text).not.toContain(second);
      expect((await prisma.group.findUniqueOrThrow({ where: { code: first } })).lineDmEnabled).toBe(true);
      expect((await prisma.group.findUniqueOrThrow({ where: { code: second } })).lineDmEnabled).toBe(false);
      expect(fakeClient.userProfile).toHaveBeenCalledExactlyOnceWith(line);
      expect(await prisma.lineAccountGroup.findMany({ where: { lineAccount: { lineUserId: line } } })).toMatchObject([{ groupId: first, source: 'host' }]);
      expect(await prisma.lineAccountGroup.count({ where: { groupId: second } })).toBe(0);
      expect(await prisma.lineAccount.findUnique({ where: { lineUserId: line } })).toMatchObject({ displayName: 'Host', pictureUrl: 'https://p/host' });
      expect(await prisma.playerLineAccount.count({ where: { groupId: first } })).toBe(0);
    });

    it('replies without a group name when the group moved away before the code was used', async () => {
      const userId = await makeUser();
      const first = await ownedGroup(userId, false);
      const { code } = await host.createCode(first);
      await prisma.group.update({ where: { code: first }, data: { ownerId: await makeUser() } });
      await post([dm(lineUser(), `/link ${code}`)]).expect(200);
      expect(fakeClient.reply).toHaveBeenCalledTimes(1);
      const text = fakeClient.reply.mock.calls[0][1] as string;
      expect(text).not.toBe(FAIL_TEXT);
      expect(text).not.toContain('«');
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).lineUserId).not.toBeNull();
      expect(fakeClient.userProfile).not.toHaveBeenCalled();
      expect(await prisma.lineAccountGroup.count({ where: { groupId: first } })).toBe(0);
    });

    it('replies the generic failure on a wrong code and links nothing', async () => {
      const line = lineUser();
      await post([dm(line, '/link ZZZZZZ')]).expect(200);
      expect(fakeClient.reply).toHaveBeenCalledTimes(1);
      expect(fakeClient.reply.mock.calls[0][1]).toBe(FAIL_TEXT);
      expect(await prisma.user.count({ where: { lineUserId: line } })).toBe(0);
      expect(fakeClient.userProfile).not.toHaveBeenCalled();
      expect(await prisma.lineAccount.count({ where: { lineUserId: line } })).toBe(0);
    });

    it('replies the generic failure when the LINE user is already linked, and links no one else', async () => {
      const line = lineUser();
      await makeUser(line);
      const otherId = await makeUser();
      const { code } = await host.createCode(await ownedGroup(otherId));
      await post([dm(line, `/link ${code}`)]).expect(200);
      expect(fakeClient.reply.mock.calls.map((c) => c[1])).toEqual([FAIL_TEXT]);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: otherId } })).lineUserId).toBeNull();
    });

    it.each(['expired', 'used'] as const)('does not observe a sender using a %s host code', async (state) => {
      const userId = await makeUser();
      const groupCode = await ownedGroup(userId, false);
      const { code } = await host.createCode(groupCode);
      if (state === 'expired') {
        await prisma.lineUserLinkCode.updateMany({ where: { userId }, data: { expiresAt: new Date(0) } });
      } else {
        await post([dm(lineUser(), `/link ${code}`)]).expect(200);
      }
      fakeClient.userProfile.mockClear();
      fakeClient.reply.mockClear();
      const touch = vi.spyOn(app.get(LineAccountsService), 'touch');
      const line = lineUser();
      await post([dm(line, `/link ${code}`)]).expect(200);
      expect(fakeClient.userProfile).not.toHaveBeenCalled();
      expect(touch).not.toHaveBeenCalled();
      expect(fakeClient.reply.mock.calls[0][1]).toBe(FAIL_TEXT);
      expect(await prisma.lineAccount.count({ where: { lineUserId: line } })).toBe(0);
    });

    it('drops bad codes from one LINE user silently once throttled, on a key apart from the group throttle', async () => {
      const line = lineUser();
      for (let i = 0; i < MAX_ATTEMPTS; i++) await post([dm(line, '/link BADBAD')]).expect(200);
      expect(fakeClient.reply).toHaveBeenCalledTimes(MAX_ATTEMPTS);
      fakeClient.reply.mockClear();
      const userId = await makeUser();
      const { code } = await host.createCode(await ownedGroup(userId));
      await post([dm(line, `/link ${code}`)]).expect(200);
      expect(fakeClient.reply).not.toHaveBeenCalled();
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).lineUserId).toBeNull();

      // The same LINE user in a group is counted on its own key, so a group link still answers.
      const { code: groupCode, linkCode } = await groupWithCode();
      const lg = lineId();
      await post([textEvent(lg, `/link ${linkCode}`, { userId: line })]).expect(200);
      expect((await prisma.group.findUniqueOrThrow({ where: { code: groupCode } })).lineGroupId).toBe(lg);
      expect(fakeClient.reply).toHaveBeenCalledTimes(1);
    });

    it('stores a roster from a linked host with one group and replies naming it', async () => {
      const line = lineUser();
      const code = await ownedGroup(await makeUser(line));
      const id = randomUUID();
      await post([dm(line, ROSTER, { id })]).expect(200);
      const row = await prisma.lineRosterMessage.findUniqueOrThrow({ where: { lineMessageId: id } });
      expect(row).toMatchObject({ groupId: code, senderUserId: line, senderName: null, direct: true });
      expect(fakeClient.reply).toHaveBeenCalledTimes(1);
      expect(fakeClient.reply.mock.calls[0][1]).toContain(`ก๊วน ${code}`);
      expect(fakeClient.memberProfile).not.toHaveBeenCalled();
    });

    it('tells a stranger to link first and stores nothing', async () => {
      const line = lineUser();
      const id = randomUUID();
      await post([dm(line, ROSTER, { id })]).expect(200);
      expect(await prisma.lineRosterMessage.count({ where: { lineMessageId: id } })).toBe(0);
      expect(fakeClient.reply).toHaveBeenCalledTimes(1);
      expect(fakeClient.reply.mock.calls[0][1]).toContain('/link');
    });

    it('asks a host with two groups which one, then files the roster for the tapped group', async () => {
      const line = lineUser();
      const userId = await makeUser(line);
      const first = await ownedGroup(userId);
      const second = await ownedGroup(userId);
      const id = randomUUID();
      await post([dm(line, ROSTER, { id })]).expect(200);
      expect(fakeClient.reply).not.toHaveBeenCalled();
      const choices = buttons();
      expect(choices.map((c) => c.label).sort()).toEqual([`ก๊วน ${first}`, `ก๊วน ${second}`].sort());
      expect(await prisma.lineRosterMessage.count({ where: { lineMessageId: id } })).toBe(0);

      const tapped = choices.find((c) => c.data.endsWith(`:${second}`))!;
      await post([postback(line, tapped.data)]).expect(200);
      const row = await prisma.lineRosterMessage.findUniqueOrThrow({ where: { lineMessageId: id } });
      expect(row).toMatchObject({ groupId: second, direct: true, text: ROSTER });
      expect(await prisma.linePendingRoster.count({ where: { userId } })).toBe(0);
      expect(fakeClient.reply).toHaveBeenCalledTimes(1);
      expect(fakeClient.reply.mock.calls[0][1]).toContain(`ก๊วน ${second}`);
    });

    it('refuses a postback from another LINE user and moves nothing', async () => {
      const line = lineUser();
      const userId = await makeUser(line);
      await ownedGroup(userId);
      const target = await ownedGroup(userId);
      const id = randomUUID();
      await post([dm(line, ROSTER, { id })]).expect(200);
      const tapped = buttons().find((c) => c.data.endsWith(`:${target}`))!;

      const forger = lineUser();
      await makeUser(forger);
      await post([postback(forger, tapped.data)]).expect(200);
      expect(await prisma.lineRosterMessage.count({ where: { lineMessageId: id } })).toBe(0);
      expect(await prisma.linePendingRoster.count({ where: { userId } })).toBe(1);
      expect(fakeClient.reply).toHaveBeenCalledTimes(1);
    });

    it('still files a postback that carries no reply token, without replying', async () => {
      const line = lineUser();
      const userId = await makeUser(line);
      await ownedGroup(userId);
      const target = await ownedGroup(userId);
      const id = randomUUID();
      await post([dm(line, ROSTER, { id })]).expect(200);
      const tapped = buttons().find((c) => c.data.endsWith(`:${target}`))!;
      fakeClient.replyMessages.mockClear();
      await post([postback(line, tapped.data, { replyToken: null })]).expect(200);
      expect(fakeClient.reply).not.toHaveBeenCalled();
      expect(fakeClient.replyMessages).not.toHaveBeenCalled();
      expect((await prisma.lineRosterMessage.findUniqueOrThrow({ where: { lineMessageId: id } })).groupId).toBe(target);
    });

    it('greets a new friend with how to link', async () => {
      await post([{ type: 'follow', timestamp: ts++, replyToken: `rt-${randomUUID()}`, source: { type: 'user', userId: lineUser() } }]).expect(200);
      expect(fakeClient.reply).toHaveBeenCalledTimes(1);
      expect(fakeClient.reply.mock.calls[0][1]).toContain('/link');
    });

    describe('guest menu and sign-up', () => {
      const follow = (userId: string) => ({ type: 'follow', timestamp: ts++, replyToken: `rt-${randomUUID()}`, source: { type: 'user', userId } });
      const configure = (liff = true) => {
        process.env.LINE_GUEST_RICHMENU_ID = 'RM1';
        if (liff) {
          process.env.LINE_LIFF_ID = 'L1';
          process.env.LINE_LOGIN_CHANNEL_ID = '999';
        } else {
          delete process.env.LINE_LIFF_ID;
          delete process.env.LINE_LOGIN_CHANNEL_ID;
        }
      };
      /** The uri of the one button in the sign-up message the bot sent with replyMessages. */
      const signupButtonUri = () => {
        expect(fakeClient.replyMessages).toHaveBeenCalledTimes(1);
        const [message] = fakeClient.replyMessages.mock.calls[0][1] as { template: { actions: { type: string; label: string; uri: string }[] } }[];
        expect(message.template.actions).toEqual([{ type: 'uri', label: 'สมัครเลย', uri: 'https://liff.line.me/L1/signup' }]);
        return message.template.actions[0].uri;
      };

      it('a guest who follows gets the sign-up button and the guest menu', async () => {
        configure();
        const line = lineUser();
        await post([follow(line)]).expect(200);
        signupButtonUri();
        expect(fakeClient.linkRichMenu).toHaveBeenCalledExactlyOnceWith(line, 'RM1');
      });

      it('a linked host who follows gets the old text and no menu', async () => {
        configure();
        const line = lineUser();
        await makeUser(line);
        await post([follow(line)]).expect(200);
        expect(fakeClient.reply.mock.calls[0][1]).toContain('/link');
        expect(fakeClient.replyMessages).not.toHaveBeenCalled();
        expect(fakeClient.linkRichMenu).not.toHaveBeenCalled();
      });

      it.each(['สมัคร', '/signup', ' /สมัคร '])('"%s" from a guest replies with the sign-up button', async (text) => {
        configure();
        const line = lineUser();
        await post([dm(line, text)]).expect(200);
        signupButtonUri();
        expect(fakeClient.linkRichMenu).toHaveBeenCalledWith(line, 'RM1');
      });

      it('"สมัคร" from a linked host says they already have an account', async () => {
        configure();
        process.env.PUBLIC_APP_URL = 'https://jubbad.example';
        const line = lineUser();
        await makeUser(line);
        await post([dm(line, 'สมัคร')]).expect(200);
        expect(fakeClient.replyMessages).not.toHaveBeenCalled();
        const text = fakeClient.reply.mock.calls[0][1] as string;
        expect(text).toContain('มีบัญชี JubBad แล้ว');
        expect(text).toContain('https://jubbad.example/login');
      });

      it('a redeemed /link hides the guest menu; a failed one does not', async () => {
        configure();
        const userId = await makeUser();
        const { code } = await host.createCode(await ownedGroup(userId, false));
        const line = lineUser();
        await post([dm(line, '/link ZZZZZZ')]).expect(200);
        expect(fakeClient.unlinkRichMenu).not.toHaveBeenCalled();
        await post([dm(line, `/link ${code}`)]).expect(200);
        expect(fakeClient.unlinkRichMenu).toHaveBeenCalledExactlyOnceWith(line);
      });

      it('any other DM from a guest gets the sign-up button, not the Host-only code flow, and the menu', async () => {
        configure();
        const line = lineUser();
        await post([dm(line, ROSTER)]).expect(200);
        signupButtonUri();
        expect(fakeClient.reply).not.toHaveBeenCalled();
        expect(fakeClient.linkRichMenu).toHaveBeenCalledWith(line, 'RM1');
      });

      it('a guest’s sticker or photo gets the menu but no reply', async () => {
        configure();
        const line = lineUser();
        await post([{ ...dm(line, ''), message: { type: 'sticker', id: randomUUID() } }]).expect(200);
        expect(fakeClient.linkRichMenu).toHaveBeenCalledWith(line, 'RM1');
        expect(fakeClient.reply).not.toHaveBeenCalled();
        expect(fakeClient.replyMessages).not.toHaveBeenCalled();
      });

      it('a follow links the menu again even if this process already did, and unfollow forgets', async () => {
        configure();
        const line = lineUser();
        await post([follow(line)]).expect(200);
        await post([follow(line)]).expect(200);
        expect(fakeClient.linkRichMenu).toHaveBeenCalledTimes(2);
        await post([{ type: 'unfollow', timestamp: ts++, source: { type: 'user', userId: line } }]).expect(200);
        await post([dm(line, 'hello')]).expect(200);
        expect(fakeClient.linkRichMenu).toHaveBeenCalledTimes(3);
      });

      it('a linked host’s DMs never touch the menu', async () => {
        configure();
        const line = lineUser();
        await ownedGroup(await makeUser(line));
        await post([dm(line, ROSTER)]).expect(200);
        expect(fakeClient.linkRichMenu).not.toHaveBeenCalled();
        expect(fakeClient.unlinkRichMenu).not.toHaveBeenCalled();
      });

      it('a guest who follows with LIFF unconfigured gets the old follow text, and still the menu', async () => {
        configure(false);
        const line = lineUser();
        await post([follow(line)]).expect(200);
        expect(fakeClient.replyMessages).not.toHaveBeenCalled();
        expect(fakeClient.reply.mock.calls[0][1]).toContain('/link');
        expect(fakeClient.linkRichMenu).toHaveBeenCalledWith(line, 'RM1');
      });

      it('sends no menu call at all when the guest menu is not configured', async () => {
        delete process.env.LINE_GUEST_RICHMENU_ID;
        await post([follow(lineUser())]).expect(200);
        expect(fakeClient.linkRichMenu).not.toHaveBeenCalled();
        expect(fakeClient.unlinkRichMenu).not.toHaveBeenCalled();
      });

      it('a group chat event never touches the guest menu', async () => {
        configure();
        const { code, linkCode } = await groupWithCode();
        await post([textEvent(lineId(), `/link ${linkCode}`, { userId: lineUser() }), textEvent(lineId(), 'สมัคร', { userId: lineUser() })]).expect(200);
        expect(code).toBeTruthy();
        expect(fakeClient.linkRichMenu).not.toHaveBeenCalled();
        expect(fakeClient.unlinkRichMenu).not.toHaveBeenCalled();
        expect(fakeClient.replyMessages).not.toHaveBeenCalled();
      });
    });

    describe('forgotten password by DM', () => {
      const ask = (line: string, text = 'ลืมรหัสผ่าน') => post([dm(line, text)]).expect(200);
      const tokenIn = (reply: string) => /\/reset\/([A-Za-z0-9_-]+)/.exec(reply)?.[1];

      beforeEach(() => {
        process.env.PUBLIC_APP_URL = 'https://jubbad.example';
      });

      it('gives a linked host a one-time reset link that really sets a new password', async () => {
        const line = lineUser();
        const userId = await makeUser(line);
        await ask(line);
        const reply = fakeClient.reply.mock.calls[0][1] as string;
        expect(reply).toContain('https://jubbad.example/reset/');
        const token = tokenIn(reply)!;
        expect(await prisma.passwordReset.count({ where: { userId } })).toBe(1);
        const resets = app.get(PasswordResetService);
        expect(await resets.consume(token, 'a brand new password')).toBe(true);
        expect(await resets.consume(token, 'another password again')).toBe(false);
      });

      it.each(['/reset', 'รีเซ็ตรหัสผ่าน', ' ลืมรหัสผ่าน '])('answers "%s" the same way', async (text) => {
        const line = lineUser();
        await makeUser(line);
        await ask(line, text);
        expect(tokenIn(fakeClient.reply.mock.calls[0][1] as string)).toBeTruthy();
      });

      it('gives someone with no JubBad account the sign-up button, and makes no token', async () => {
        process.env.LINE_LIFF_ID = 'L1';
        process.env.LINE_LOGIN_CHANNEL_ID = '999';
        const before = await prisma.passwordReset.count();
        await ask(lineUser());
        expect(fakeClient.reply).not.toHaveBeenCalled();
        expect(fakeClient.replyMessages).toHaveBeenCalledTimes(1);
        expect(await prisma.passwordReset.count()).toBe(before);
      });

      it('gives an admin account no reset link: an admin takeover must not start from a LINE account alone', async () => {
        const line = lineUser();
        const userId = await makeUser(line);
        await prisma.user.update({ where: { id: userId }, data: { role: 'admin' } });
        await ask(line);
        expect(await prisma.passwordReset.count({ where: { userId } })).toBe(0);
        for (const call of fakeClient.reply.mock.calls) expect(String(call[1])).not.toContain('/reset/');
        expect(fakeClient.reply).toHaveBeenCalledTimes(1);
      });

      it('gives a disabled host nothing', async () => {
        const line = lineUser();
        const userId = await makeUser(line);
        await prisma.user.update({ where: { id: userId }, data: { disabled: true } });
        await ask(line);
        expect(await prisma.passwordReset.count({ where: { userId } })).toBe(0);
        for (const call of fakeClient.reply.mock.calls) expect(String(call[1])).not.toContain('/reset/');
      });

      it('never answers in a group chat', async () => {
        const line = lineUser();
        const userId = await makeUser(line);
        await post([textEvent(lineId(), 'ลืมรหัสผ่าน', { userId: line })]).expect(200);
        expect(fakeClient.reply).not.toHaveBeenCalled();
        expect(await prisma.passwordReset.count({ where: { userId } })).toBe(0);
      });

      it('makes no token when the site address is not configured', async () => {
        delete process.env.PUBLIC_APP_URL;
        const line = lineUser();
        const userId = await makeUser(line);
        await ask(line);
        expect(await prisma.passwordReset.count({ where: { userId } })).toBe(0);
        expect(fakeClient.reply).toHaveBeenCalledTimes(1);
        expect(tokenIn(fakeClient.reply.mock.calls[0][1] as string)).toBeUndefined();
      });

      it('goes silent after MAX_ATTEMPTS asks from one LINE account in the window', async () => {
        const line = lineUser();
        const userId = await makeUser(line);
        for (let i = 0; i < MAX_ATTEMPTS; i++) await ask(line);
        fakeClient.reply.mockClear();
        await ask(line);
        expect(fakeClient.reply).not.toHaveBeenCalled();
        expect(await prisma.passwordReset.count({ where: { userId } })).toBe(MAX_ATTEMPTS);
      });
    });

    it('forgets the pending roster on unfollow but keeps the link', async () => {
      const line = lineUser();
      const userId = await makeUser(line);
      await ownedGroup(userId);
      await ownedGroup(userId);
      await post([dm(line, ROSTER)]).expect(200);
      expect(await prisma.linePendingRoster.count({ where: { userId } })).toBe(1);
      await post([{ type: 'unfollow', timestamp: ts++, source: { type: 'user', userId: line } }]).expect(200);
      expect(await prisma.linePendingRoster.count({ where: { userId } })).toBe(0);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).lineUserId).toBe(line);
    });

    it('ignores an unsend or an edit in a DM', async () => {
      const line = lineUser();
      await ownedGroup(await makeUser(line));
      const id = randomUUID();
      await post([dm(line, ROSTER, { id })]).expect(200);
      fakeClient.reply.mockClear();
      await post([
        { ...dm(line, `${ROSTER}\n4. แมว`, { id }), type: 'messageEdited' },
        { type: 'unsend', timestamp: ts++, source: { type: 'user', userId: line }, unsend: { messageId: id } },
      ]).expect(200);
      expect((await prisma.lineRosterMessage.findUniqueOrThrow({ where: { lineMessageId: id } })).text).toBe(ROSTER);
      expect(fakeClient.reply).not.toHaveBeenCalled();
    });
  });
  describe('/bill', () => {
    const CARD = [{ type: 'flex' }, { type: 'textV2' }];
    let commands: LineGroupCommands;
    const handler = vi.fn();

    beforeAll(() => {
      commands = app.get(LineGroupCommands);
    });
    beforeEach(() => {
      handler.mockReset().mockResolvedValue(CARD);
      commands.setBillHandler(handler);
    });
    afterAll(() => commands.setBillHandler(async () => null));

    it.each(['/bill', '/บิล', '/BILL', '  /bill  '])('replies with the handler messages to %j and stores nothing', async (text) => {
      const { code, lineGroupId } = await linkedGroup();
      const event = textEvent(lineGroupId, text);
      await post([event]).expect(200);
      expect(handler).toHaveBeenCalledWith(lineGroupId, expect.any(Date));
      expect(fakeClient.replyMessages).toHaveBeenCalledWith(event.replyToken, CARD);
      expect(await prisma.lineRosterMessage.count({ where: { groupId: code } })).toBe(0);
    });

    it('ignores anything but the whole command', async () => {
      const { lineGroupId } = await linkedGroup();
      await post([
        textEvent(lineGroupId, 'bill'),
        textEvent(lineGroupId, '/bill now'),
        textEvent(lineGroupId, 'ขอ /bill หน่อย'),
        textEvent(lineGroupId, 'บิล'),
      ]).expect(200);
      expect(handler).not.toHaveBeenCalled();
      expect(fakeClient.replyMessages).not.toHaveBeenCalled();
    });

    it('answers a repeat within a minute with silence, and again after it', async () => {
      const { lineGroupId } = await linkedGroup();
      const first = Date.now();
      await post([textEvent(lineGroupId, '/bill', { at: first })]).expect(200);
      await post([textEvent(lineGroupId, '/bill', { at: first + 30_000 })]).expect(200);
      expect(fakeClient.replyMessages).toHaveBeenCalledTimes(1);
      await post([textEvent(lineGroupId, '/bill', { at: first + 61_000 })]).expect(200);
      expect(fakeClient.replyMessages).toHaveBeenCalledTimes(2);
    });

    it('keeps each LINE group on its own cooldown', async () => {
      const a = (await linkedGroup()).lineGroupId;
      const b = (await linkedGroup()).lineGroupId;
      await post([textEvent(a, '/bill'), textEvent(b, '/bill')]).expect(200);
      expect(fakeClient.replyMessages).toHaveBeenCalledTimes(2);
    });

    it('stays silent, and starts no cooldown, when the handler has nothing to say', async () => {
      const { lineGroupId } = await linkedGroup();
      handler.mockResolvedValueOnce(null);
      await post([textEvent(lineGroupId, '/bill')]).expect(200);
      expect(fakeClient.replyMessages).not.toHaveBeenCalled();
      await post([textEvent(lineGroupId, '/bill')]).expect(200);
      expect(fakeClient.replyMessages).toHaveBeenCalledTimes(1);
    });

    it('is silent when no handler is registered', async () => {
      commands.setBillHandler(async () => null);
      const { lineGroupId } = await linkedGroup();
      await post([textEvent(lineGroupId, '/bill')]).expect(200);
      expect(fakeClient.replyMessages).not.toHaveBeenCalled();
    });

    it('ignores /bill in a direct chat', async () => {
      await post([
        { type: 'message', timestamp: ts++, replyToken: 'rt-dm', source: { type: 'user', userId: 'Ustranger' }, message: { type: 'text', id: randomUUID(), text: '/bill' } },
      ]).expect(200);
      expect(handler).not.toHaveBeenCalled();
    });
  });
  describe('/list', () => {
    const WHEN = addDays(bangkokToday(new Date()), 10);
    const typed = `${Number(WHEN.slice(8))}/${Number(WHEN.slice(5, 7))}`;
    let at = Date.now();
    const later = () => (at += 120_000);

    async function listGroup(ownerId = hostId) {
      const g = await linkedGroup(ownerId);
      await prisma.group.update({ where: { code: g.code }, data: { playDays: '[0,1,2,3,4,5,6]', lineDmEnabled: true } });
      return g;
    }
    const tap = (groupId: string, data: string, when: number, params?: { date: string }) => ({
      type: 'postback', timestamp: when, replyToken: `rt-${randomUUID()}`,
      source: { type: 'group', groupId, userId: 'U1' }, postback: { data, ...(params ? { params } : {}) },
    });
    const replies = () => fakeClient.replyMessages.mock.calls.map((c) => c[1] as { type: string; text?: string }[]);
    const starters = (groupId: string) => prisma.lineStarterList.findMany({ where: { groupId } });

    it('answers /list and /ลิสต์, and captures nothing', async () => {
      const g = await listGroup();
      for (const command of ['/list', '/ลิสต์', ' /LIST ']) {
        fakeClient.replyMessages.mockClear();
        await post([textEvent(g.lineGroupId, command, { at: later() })]).expect(200);
        expect(replies(), command).toHaveLength(1);
        expect(replies()[0][0]).toMatchObject({ type: 'text', quickReply: expect.anything() });
      }
      expect(await prisma.lineRosterMessage.count({ where: { groupId: g.code } })).toBe(0);
    });

    it('is silent for other words, an unlinked group and a free plan', async () => {
      const g = await listGroup();
      const free = await listGroup(freeId);
      await post([
        textEvent(g.lineGroupId, '/list please', { at: later() }),
        textEvent(lineId(), '/list', { at: later() }),
        textEvent(free.lineGroupId, '/list', { at: later() }),
      ]).expect(200);
      expect(replies()).toEqual([]);
    });

    it('asks at most once per 10 seconds', async () => {
      const g = await listGroup();
      const start = later();
      await post([textEvent(g.lineGroupId, '/list', { at: start })]);
      await post([textEvent(g.lineGroupId, '/list', { at: start + 9_000 })]);
      expect(replies()).toHaveLength(1);
      await post([textEvent(g.lineGroupId, '/list', { at: start + 11_000 })]);
      expect(replies()).toHaveLength(2);
    });

    it('writes the list once per 10 seconds per date, and lets a remake through', async () => {
      const g = await listGroup();
      const start = later();
      await post([tap(g.lineGroupId, `ls:y:${WHEN}`, start)]);
      await post([tap(g.lineGroupId, `ls:y:${WHEN}`, start + 1000)]);
      await post([textEvent(g.lineGroupId, `/list ${typed}`, { at: start + 2000 })]);
      expect(replies()).toHaveLength(1);
      expect(replies()[0][0].type).toBe('text');
      await post([tap(g.lineGroupId, `ls:n:${WHEN}`, start + 3000)]);
      expect(replies()).toHaveLength(2);
    });

    it('takes the picked date, and only ever the group the tap came from', async () => {
      const g = await listGroup();
      const other = await listGroup();
      await post([tap(g.lineGroupId, `ls:p:${other.code}`, later(), { date: WHEN })]);
      expect((await starters(g.code)).map((r) => r.date)).toEqual([WHEN]);
      expect(await starters(other.code)).toEqual([]);
    });

    it('answers a linked host in their own chat, keeping the roster buttons working', async () => {
      const lineUserId = `U${randomUUID().replace(/-/g, '')}`;
      const owner = await prisma.user.create({
        data: { email: `wh-list-${randomUUID()}@example.test`, passwordHash: 'x', role: 'host', plan: 'host', lineUserId, lineLinkedAt: new Date() },
      });
      const g = await listGroup(owner.id);
      const dm = (from: string, message: string) => ({
        type: 'message', timestamp: later(), replyToken: `rt-${randomUUID()}`,
        source: { type: 'user', userId: from }, message: { type: 'text', id: randomUUID(), text: message },
      });
      const choose = (data: string) => ({ ...tap('', data, later()), source: { type: 'user', userId: lineUserId } });

      await post([dm(lineUserId, '/list')]);
      expect(replies()[0][0].type).toBe('template');
      await post([choose(`ls:y:${WHEN}:${g.code}`)]);
      expect(replies()[1][0].type).toBe('text');
      expect(await prisma.lineRosterMessage.count({ where: { groupId: g.code } })).toBe(0);

      fakeClient.replyMessages.mockClear();
      fakeClient.reply.mockClear();
      await post([dm('Uguest-list', '/list')]);
      expect(await starters(g.code)).toHaveLength(1);
      expect([...fakeClient.reply.mock.calls, ...fakeClient.replyMessages.mock.calls]).toHaveLength(1);
      expect(JSON.stringify(fakeClient.replyMessages.mock.calls)).not.toContain('ลิสต์');

      fakeClient.reply.mockClear();
      await post([choose('pr:gone:nowhere')]);
      expect(fakeClient.reply.mock.calls[0][1]).toContain('เลือกก๊วนไม่สำเร็จ');
    });
  });
});
