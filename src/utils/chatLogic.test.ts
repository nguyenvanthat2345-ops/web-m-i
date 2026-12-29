import assert from 'node:assert/strict';
import test from 'node:test';
import { commitStrictChatWrites } from '../services/chatStore';
import { ChatMessage, ChatThread } from '../types/studio';
import {
  countTotalUnreadForAdmin,
  generateChatThreadId,
  isValidChatThreadId,
  mergeChatMessagesIdempotent,
  sortChatThreads,
  validateChatStartForm,
} from './chatLogic';

test('generateChatThreadId produces high-entropy valid thread IDs', () => {
  const id1 = generateChatThreadId();
  const id2 = generateChatThreadId();
  assert.equal(isValidChatThreadId(id1), true);
  assert.equal(isValidChatThreadId(id2), true);
  assert.notEqual(id1, id2);
  assert.equal(isValidChatThreadId('chat_short'), false);
  assert.equal(isValidChatThreadId('../escape'), false);
});

test('validateChatStartForm rejects short inputs and normalizes bookingCode', () => {
  assert.equal(
    validateChatStartForm({ customerName: 'A', customerPhone: '0942035977' }).ok,
    false,
  );
  assert.equal(
    validateChatStartForm({ customerName: 'Minh Anh', customerPhone: '1234' }).ok,
    false,
  );
  const res = validateChatStartForm({
    customerName: '  Nguyễn Minh Anh ',
    customerPhone: '0942 035 977',
    bookingCode: '  nl-2026-01 ',
  });
  assert.equal(res.ok, true);
  assert.equal(res.customerName, 'Nguyễn Minh Anh');
  assert.equal(res.bookingCode, 'NL-2026-01');
});

test('mergeChatMessagesIdempotent deduplicates by id and sorts chronologically', () => {
  const m1: ChatMessage = {
    id: 'msg_1',
    threadId: 'chat_0123456789abcdef0123456789abcdef',
    sender: 'customer',
    senderName: 'Khách',
    text: 'Xin chào',
    createdAtIso: '2026-12-13T10:00:00.000Z',
  };
  const m2: ChatMessage = {
    id: 'msg_2',
    threadId: 'chat_0123456789abcdef0123456789abcdef',
    sender: 'admin',
    senderName: 'Nostaldern',
    text: 'Chào bạn!',
    createdAtIso: '2026-12-13T10:01:00.000Z',
  };
  const merged = mergeChatMessagesIdempotent([m2, m1], [m1]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'msg_1');
  assert.equal(merged[1].id, 'msg_2');
});

test('strict chat persistence stages thread and message together and commits once', async () => {
  const thread: ChatThread = {
    threadId: 'chat_0123456789abcdef0123456789abcdef',
    customerName: 'Minh Anh',
    customerPhone: '0942035977',
    bookingCode: '',
    status: 'open',
    lastMessage: 'Xin chào',
    lastMessageAtIso: '2026-12-28T10:00:00.000Z',
    unreadByAdmin: 1,
    unreadByCustomer: 0,
    createdAtIso: '2026-12-28T10:00:00.000Z',
  };
  const message: ChatMessage = {
    id: 'msg_0123456789abcdef0123456789abcdef',
    threadId: thread.threadId,
    sender: 'customer',
    senderName: thread.customerName,
    text: thread.lastMessage,
    createdAtIso: thread.lastMessageAtIso,
  };
  const threadRef = { path: `chat_threads/${thread.threadId}` };
  const messageRef = { path: `chat_threads/${thread.threadId}/messages/${message.id}` };
  const writes: Array<{ ref: unknown; data: Record<string, unknown>; options?: unknown }> = [];
  let commitCount = 0;
  const batch = {
    set(ref: unknown, data: unknown, options?: unknown) {
      writes.push({ ref, data: data as Record<string, unknown>, options });
    },
    async commit() {
      commitCount += 1;
    },
  } as unknown as Parameters<typeof commitStrictChatWrites>[0];

  await commitStrictChatWrites(
    batch,
    threadRef as unknown as Parameters<typeof commitStrictChatWrites>[1],
    messageRef as unknown as Parameters<typeof commitStrictChatWrites>[2],
    thread,
    message,
  );

  assert.equal(writes.length, 2);
  assert.equal(writes[0].ref, threadRef);
  assert.equal(writes[0].data.lastMessage, message.text);
  assert.ok('updatedAt' in writes[0].data);
  assert.deepEqual(writes[0].options, { merge: true });
  assert.equal(writes[1].ref, messageRef);
  assert.equal(writes[1].data.text, message.text);
  assert.ok('createdAt' in writes[1].data);
  assert.equal(writes[1].options, undefined);
  assert.equal(commitCount, 1);
});

test('sortChatThreads prioritizes open threads by latest timestamp and sums admin unread counts', () => {
  const threads: ChatThread[] = [
    {
      threadId: 'chat_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      customerName: 'A',
      customerPhone: '0900000001',
      bookingCode: '',
      status: 'resolved',
      lastMessage: 'Done',
      lastMessageAtIso: '2026-12-13T12:00:00.000Z',
      unreadByAdmin: 2,
      unreadByCustomer: 0,
      createdAtIso: '2026-12-13T09:00:00.000Z',
    },
    {
      threadId: 'chat_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      customerName: 'B',
      customerPhone: '0900000002',
      bookingCode: '',
      status: 'open',
      lastMessage: 'Hi',
      lastMessageAtIso: '2026-12-13T10:00:00.000Z',
      unreadByAdmin: 1,
      unreadByCustomer: 0,
      createdAtIso: '2026-12-13T09:00:00.000Z',
    },
    {
      threadId: 'chat_cccccccccccccccccccccccccccccccc',
      customerName: 'C',
      customerPhone: '0900000003',
      bookingCode: '',
      status: 'open',
      lastMessage: 'Newest',
      lastMessageAtIso: '2026-12-13T11:00:00.000Z',
      unreadByAdmin: 3,
      unreadByCustomer: 0,
      createdAtIso: '2026-12-13T09:00:00.000Z',
    },
  ];
  const sorted = sortChatThreads(threads);
  assert.deepEqual(
    sorted.map((t) => t.customerName),
    ['C', 'B', 'A'],
  );
  assert.equal(countTotalUnreadForAdmin(threads), 4);
});
