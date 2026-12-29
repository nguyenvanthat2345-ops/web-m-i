import {
  collection,
  deleteDoc,
  doc,
  DocumentReference,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  WriteBatch,
  writeBatch,
} from 'firebase/firestore';
import { ChatMessage, ChatSenderRole, ChatThread, ChatThreadStatus } from '../types/studio';
import {
  generateChatMessageId,
  generateChatThreadId,
  isValidChatThreadId,
  mergeChatMessagesIdempotent,
  sanitizeChatText,
  sortChatThreads,
} from '../utils/chatLogic';
import { db } from './firebase';
import { notifyAdminEventFireAndForget } from './pushNotifications';

const LOCAL_ACTIVE_THREAD_KEY = 'nostaldern_customer_chat_thread_id_v1';
const LOCAL_THREADS_KEY = 'nostaldern_chat_threads_cache_v1';
const LOCAL_MESSAGES_PREFIX = 'nostaldern_chat_msgs_v1_';
const BROADCAST_CHANNEL_NAME = 'nostaldern_live_chat_bus_v1';

type ChatBusEvent =
  | { type: 'threads_updated' }
  | { type: 'messages_updated'; threadId: string };

/**
 * Writes the thread summary and its message in one Firestore batch. Keeping this
 * helper explicit makes it harder for strict-sync paths to persist only one side.
 */
export async function commitStrictChatWrites(
  batch: WriteBatch,
  threadRef: DocumentReference,
  messageRef: DocumentReference,
  thread: ChatThread,
  message: ChatMessage,
  options?: { updateExisting?: boolean },
): Promise<void> {
  if (options?.updateExisting) {
    batch.update(threadRef, {
      status: 'open',
      lastMessage: thread.lastMessage,
      lastMessageAtIso: thread.lastMessageAtIso,
      unreadByAdmin: message.sender === 'customer' ? increment(1) : 0,
      unreadByCustomer: message.sender === 'admin' ? increment(1) : 0,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(
      threadRef,
      {
        ...thread,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  }
  batch.set(messageRef, {
    ...message,
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}

async function persistChatMessageToFirestore(
  threadRef: DocumentReference,
  messageRef: DocumentReference,
  nextThread: ChatThread,
  message: ChatMessage,
): Promise<void> {
  try {
    await commitStrictChatWrites(writeBatch(db), threadRef, messageRef, nextThread, message, {
      updateExisting: true,
    });
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    if (code === 'not-found' || code === 'firestore/not-found') {
      await setDoc(threadRef, {
        ...nextThread,
        unreadByAdmin: message.sender === 'customer' ? 1 : 0,
        unreadByCustomer: message.sender === 'admin' ? 1 : 0,
        updatedAt: serverTimestamp(),
      });
      await setDoc(messageRef, {
        ...message,
        createdAt: serverTimestamp(),
      });
      return;
    }
    throw err;
  }
}

function broadcastChatUpdate(event: ChatBusEvent) {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    channel.postMessage(event);
    channel.close();
  } catch {
    // BroadcastChannel unavailable
  }
}

export function getSavedCustomerThreadId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_ACTIVE_THREAD_KEY);
    return raw && isValidChatThreadId(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function saveCustomerThreadId(threadId: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!threadId) {
      window.localStorage.removeItem(LOCAL_ACTIVE_THREAD_KEY);
    } else {
      window.localStorage.setItem(LOCAL_ACTIVE_THREAD_KEY, threadId);
    }
  } catch {
    // ignore storage errors
  }
}

export function loadLocalChatThreads(): ChatThread[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_THREADS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatThread[];
    return Array.isArray(parsed) ? sortChatThreads(parsed) : [];
  } catch {
    return [];
  }
}

function saveLocalChatThreads(threads: ChatThread[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_THREADS_KEY, JSON.stringify(sortChatThreads(threads)));
  } catch {
    // ignore quota errors
  }
}

function upsertLocalThread(thread: ChatThread) {
  const existing = loadLocalChatThreads();
  const next = existing.some((t) => t.threadId === thread.threadId)
    ? existing.map((t) => (t.threadId === thread.threadId ? thread : t))
    : [thread, ...existing];
  saveLocalChatThreads(next);
  broadcastChatUpdate({ type: 'threads_updated' });
}

function removeLocalThread(threadId: string) {
  const existing = loadLocalChatThreads();
  saveLocalChatThreads(existing.filter((t) => t.threadId !== threadId));
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(`${LOCAL_MESSAGES_PREFIX}${threadId}`);
    } catch {
      // ignore
    }
  }
  broadcastChatUpdate({ type: 'threads_updated' });
}

export function loadLocalChatMessages(threadId: string): ChatMessage[] {
  if (typeof window === 'undefined' || !isValidChatThreadId(threadId)) return [];
  try {
    const raw = window.localStorage.getItem(`${LOCAL_MESSAGES_PREFIX}${threadId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatMessage[];
    return Array.isArray(parsed) ? mergeChatMessagesIdempotent([], parsed) : [];
  } catch {
    return [];
  }
}

function saveLocalChatMessages(threadId: string, messages: ChatMessage[]) {
  if (typeof window === 'undefined' || !isValidChatThreadId(threadId)) return;
  try {
    window.localStorage.setItem(
      `${LOCAL_MESSAGES_PREFIX}${threadId}`,
      JSON.stringify(mergeChatMessagesIdempotent([], messages)),
    );
  } catch {
    // ignore
  }
}

function normalizeThreadFromDoc(id: string, data: Record<string, unknown>): ChatThread {
  const nowIso = new Date().toISOString();
  return {
    threadId: String(data.threadId || id),
    customerName: String(data.customerName || 'Khách hàng'),
    customerPhone: String(data.customerPhone || ''),
    bookingCode: String(data.bookingCode || ''),
    status: data.status === 'resolved' ? 'resolved' : 'open',
    lastMessage: String(data.lastMessage || ''),
    lastMessageAtIso: String(data.lastMessageAtIso || nowIso),
    unreadByAdmin: typeof data.unreadByAdmin === 'number' ? data.unreadByAdmin : 0,
    unreadByCustomer: typeof data.unreadByCustomer === 'number' ? data.unreadByCustomer : 0,
    createdAtIso: String(data.createdAtIso || nowIso),
  };
}

function normalizeMessageFromDoc(
  id: string,
  threadId: string,
  data: Record<string, unknown>,
): ChatMessage {
  return {
    id: String(data.id || id),
    threadId: String(data.threadId || threadId),
    sender: data.sender === 'admin' ? 'admin' : 'customer',
    senderName: String(
      data.senderName || (data.sender === 'admin' ? 'Nostaldern Studio' : 'Khách'),
    ),
    text: String(data.text || ''),
    createdAtIso: String(data.createdAtIso || new Date().toISOString()),
  };
}

/**
 * Starts a new customer live chat session and writes it to Firestore + local cache.
 */
export async function startCustomerChatThread(params: {
  customerName: string;
  customerPhone: string;
  bookingCode?: string;
  initialMessage?: string;
  strictSync?: boolean;
}): Promise<ChatThread> {
  const threadId = generateChatThreadId();
  const nowIso = new Date().toISOString();
  const firstText = sanitizeChatText(params.initialMessage || '');

  const thread: ChatThread = {
    threadId,
    customerName: sanitizeChatText(params.customerName, 80),
    customerPhone: sanitizeChatText(params.customerPhone, 24),
    bookingCode: sanitizeChatText(params.bookingCode || '', 32).toUpperCase(),
    status: 'open',
    // A strict initial message is saved by the following atomic batch. If that
    // batch fails, keep the already-created thread summary truthful.
    lastMessage:
      params.strictSync && firstText
        ? 'Khách vừa mở cuộc trò chuyện mới'
        : firstText || 'Khách vừa mở cuộc trò chuyện mới',
    lastMessageAtIso: nowIso,
    // Keep 0 here so the subsequent sendChatMessage(firstText) increments unreadByAdmin to exactly 1
    unreadByAdmin: 0,
    unreadByCustomer: 0,
    createdAtIso: nowIso,
  };

  if (params.strictSync) {
    await setDoc(doc(db, 'chat_threads', threadId), {
      ...thread,
      updatedAt: serverTimestamp(),
    });
    saveCustomerThreadId(threadId);
    upsertLocalThread(thread);
  } else {
    saveCustomerThreadId(threadId);
    upsertLocalThread(thread);
    try {
      await setDoc(doc(db, 'chat_threads', threadId), {
        ...thread,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('Firestore chat thread sync fallback (local cache active):', err);
    }
  }

  if (firstText) {
    const sent = await sendChatMessage({
      thread,
      sender: 'customer',
      senderName: thread.customerName,
      text: firstText,
      strictSync: params.strictSync,
    });
    if (params.strictSync && sent) {
      return {
        ...thread,
        lastMessage: firstText,
        lastMessageAtIso: sent.createdAtIso,
        unreadByAdmin: 1,
      };
    }
  }

  return thread;
}

/**
 * Sends a message in an existing chat thread (used by both Customer web and Admin Desktop).
 */
export async function sendChatMessage(params: {
  thread: ChatThread;
  sender: ChatSenderRole;
  senderName: string;
  text: string;
  strictSync?: boolean;
}): Promise<ChatMessage | null> {
  const cleanText = sanitizeChatText(params.text);
  if (!cleanText || !isValidChatThreadId(params.thread.threadId)) return null;

  const nowIso = new Date().toISOString();
  const message: ChatMessage = {
    id: generateChatMessageId(),
    threadId: params.thread.threadId,
    sender: params.sender,
    senderName: sanitizeChatText(params.senderName, 80) || 'Khách',
    text: cleanText,
    createdAtIso: nowIso,
  };

  const nextThread: ChatThread = {
    ...params.thread,
    status: 'open',
    lastMessage: cleanText,
    lastMessageAtIso: nowIso,
    unreadByAdmin: params.sender === 'customer' ? (params.thread.unreadByAdmin || 0) + 1 : 0,
    unreadByCustomer: params.sender === 'admin' ? (params.thread.unreadByCustomer || 0) + 1 : 0,
  };

  const threadRef = doc(db, 'chat_threads', params.thread.threadId);
  const messageRef = doc(db, 'chat_threads', params.thread.threadId, 'messages', message.id);

  if (params.strictSync) {
    await persistChatMessageToFirestore(threadRef, messageRef, nextThread, message);
    const currentLocal = loadLocalChatMessages(params.thread.threadId);
    saveLocalChatMessages(
      params.thread.threadId,
      mergeChatMessagesIdempotent(currentLocal, [message]),
    );
    upsertLocalThread(nextThread);
    broadcastChatUpdate({ type: 'messages_updated', threadId: params.thread.threadId });
    if (params.sender === 'customer') {
      notifyAdminEventFireAndForget({
        type: 'new_chat',
        threadId: params.thread.threadId,
        customerName: params.thread.customerName,
        preview: cleanText.slice(0, 120),
      });
    }
    return message;
  }

  const currentLocal = loadLocalChatMessages(params.thread.threadId);
  saveLocalChatMessages(
    params.thread.threadId,
    mergeChatMessagesIdempotent(currentLocal, [message]),
  );
  upsertLocalThread(nextThread);
  broadcastChatUpdate({ type: 'messages_updated', threadId: params.thread.threadId });

  try {
    await persistChatMessageToFirestore(threadRef, messageRef, nextThread, message);
    if (params.sender === 'customer') {
      notifyAdminEventFireAndForget({
        type: 'new_chat',
        threadId: params.thread.threadId,
        customerName: params.thread.customerName,
        preview: cleanText.slice(0, 120),
      });
    }
  } catch (err) {
    console.warn('Firestore chat message sync fallback (local cache active):', err);
  }

  return message;
}

export async function markChatThreadRead(thread: ChatThread, role: ChatSenderRole): Promise<void> {
  if (role === 'admin' && thread.unreadByAdmin === 0) return;
  if (role === 'customer' && thread.unreadByCustomer === 0) return;

  const nextThread: ChatThread = {
    ...thread,
    unreadByAdmin: role === 'admin' ? 0 : thread.unreadByAdmin,
    unreadByCustomer: role === 'customer' ? 0 : thread.unreadByCustomer,
  };
  upsertLocalThread(nextThread);

  try {
    await updateDoc(doc(db, 'chat_threads', thread.threadId), {
      ...(role === 'admin' ? { unreadByAdmin: 0 } : { unreadByCustomer: 0 }),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // local cache already updated
  }
}

export async function updateChatThreadStatus(
  thread: ChatThread,
  status: ChatThreadStatus,
): Promise<void> {
  const nextThread: ChatThread = {
    ...thread,
    status,
    unreadByAdmin: 0,
  };
  upsertLocalThread(nextThread);

  try {
    await setDoc(
      doc(db, 'chat_threads', thread.threadId),
      {
        ...nextThread,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch {
    // local cache already updated
  }
}

export async function deleteChatThread(threadId: string): Promise<void> {
  if (!isValidChatThreadId(threadId)) return;
  removeLocalThread(threadId);
  try {
    // Delete child messages in batches before removing the parent thread so no orphaned subcollection docs remain
    while (true) {
      const msgSnap = await getDocs(
        query(collection(db, 'chat_threads', threadId, 'messages'), limit(100)),
      );
      if (msgSnap.empty) break;
      const batch = writeBatch(db);
      msgSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (msgSnap.size < 100) break;
    }
    await deleteDoc(doc(db, 'chat_threads', threadId));
  } catch {
    // local delete already done
  }
}

/**
 * Realtime subscription to a single customer thread metadata (Firestore + local BroadcastChannel).
 */
export function subscribeSingleChatThread(
  threadId: string,
  onChange: (thread: ChatThread | null) => void,
): () => void {
  if (!isValidChatThreadId(threadId)) {
    onChange(null);
    return () => {};
  }

  const emitLocal = () => {
    const local = loadLocalChatThreads().find((t) => t.threadId === threadId) ?? null;
    if (local) onChange(local);
  };
  emitLocal();

  let unsubFirestore: Unsubscribe | null = null;
  try {
    unsubFirestore = onSnapshot(
      doc(db, 'chat_threads', threadId),
      (snap) => {
        if (!snap.exists()) {
          removeLocalThread(threadId);
          saveCustomerThreadId(null);
          onChange(null);
          return;
        }
        const normalized = normalizeThreadFromDoc(snap.id, snap.data() as Record<string, unknown>);
        upsertLocalThread(normalized);
        onChange(normalized);
      },
      () => {
        // Fallback silently to local bus if offline or rules not yet deployed
      },
    );
  } catch {
    // ignore
  }

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.onmessage = () => emitLocal();
    } catch {
      channel = null;
    }
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key === LOCAL_THREADS_KEY) emitLocal();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  return () => {
    unsubFirestore?.();
    channel?.close();
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
  };
}

/**
 * Realtime subscription to all messages inside a thread (Firestore + local BroadcastChannel).
 */
export function subscribeChatMessages(
  threadId: string,
  onChange: (messages: ChatMessage[]) => void,
): () => void {
  if (!isValidChatThreadId(threadId)) {
    onChange([]);
    return () => {};
  }

  const emitLocal = () => {
    onChange(loadLocalChatMessages(threadId));
  };
  emitLocal();

  let unsubFirestore: Unsubscribe | null = null;
  try {
    const q = query(
      collection(db, 'chat_threads', threadId, 'messages'),
      orderBy('createdAtIso', 'desc'),
      limit(100),
    );
    unsubFirestore = onSnapshot(
      q,
      (snap) => {
        const remote = snap.docs
          .map((d) =>
            normalizeMessageFromDoc(d.id, threadId, d.data() as Record<string, unknown>),
          )
          .reverse();
        const merged = mergeChatMessagesIdempotent(loadLocalChatMessages(threadId), remote);
        saveLocalChatMessages(threadId, merged);
        onChange(merged);
      },
      () => {
        // Fallback silently to local cache
      },
    );
  } catch {
    // ignore
  }

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.onmessage = (ev: MessageEvent<ChatBusEvent>) => {
        if (ev.data?.type === 'messages_updated' && ev.data.threadId === threadId) {
          emitLocal();
        }
      };
    } catch {
      channel = null;
    }
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key === `${LOCAL_MESSAGES_PREFIX}${threadId}`) emitLocal();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  return () => {
    unsubFirestore?.();
    channel?.close();
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
  };
}

/**
 * Realtime subscription to ALL customer chat threads for the Desktop Admin Inbox.
 */
export function subscribeAllChatThreadsForAdmin(
  isCloudAdmin: boolean,
  onChange: (threads: ChatThread[]) => void,
): () => void {
  const emitLocal = () => {
    onChange(loadLocalChatThreads());
  };

  emitLocal();

  let unsubFirestore: Unsubscribe | null = null;
  if (isCloudAdmin) {
    try {
      const q = query(collection(db, 'chat_threads'), limit(100));
      unsubFirestore = onSnapshot(
        q,
        (snap) => {
          const remoteThreads = sortChatThreads(
            snap.docs.map((d) =>
              normalizeThreadFromDoc(d.id, d.data() as Record<string, unknown>),
            ),
          );
          saveLocalChatThreads(remoteThreads);
          onChange(remoteThreads);
        },
        () => {
          // fallback to local threads
        },
      );
    } catch {
      // ignore
    }
  }

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channel.onmessage = () => emitLocal();
    } catch {
      channel = null;
    }
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key === LOCAL_THREADS_KEY) emitLocal();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  return () => {
    unsubFirestore?.();
    channel?.close();
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
  };
}
