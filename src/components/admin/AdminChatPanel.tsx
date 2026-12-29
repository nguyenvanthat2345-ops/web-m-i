import { CheckCircle2, MessageSquare, RotateCcw, Search, Send, Sparkles, Trash2 } from 'lucide-react';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { loadAiPersona, requestAiChatReplySuggestion } from '../../services/aiApi';
import {
  deleteChatThread,
  markChatThreadRead,
  sendChatMessage,
  subscribeChatMessages,
  updateChatThreadStatus,
} from '../../services/chatStore';
import { ChatMessage, ChatThread } from '../../types/studio';
import { ADMIN_QUICK_REPLIES, formatChatClock } from '../../utils/chatLogic';

interface AdminChatPanelProps {
  brandName: string;
  threads: ChatThread[];
  isCloudSynced: boolean;
  studioContext?: Record<string, unknown>;
}

export function AdminChatPanel({
  brandName,
  threads,
  isCloudSynced,
  studioContext,
}: AdminChatPanelProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unread' | 'resolved'>('all');
  const [selectedThreadId, setSelectedThreadId] = useState<string>(threads[0]?.threadId || '');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [replyDraft, setReplyDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [aiDrafting, setAiDrafting] = useState(false);
  const [aiDraftError, setAiDraftError] = useState<string | null>(null);
  const [confirmDeleteThreadId, setConfirmDeleteThreadId] = useState<string | null>(null);
  const [localReplyWarning, setLocalReplyWarning] = useState<string | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return threads.filter((t) => {
      if (statusFilter === 'unread' && t.unreadByAdmin <= 0) return false;
      if (statusFilter === 'resolved' && t.status !== 'resolved') return false;
      if (!q) return true;
      return (
        t.customerName.toLowerCase().includes(q) ||
        t.customerPhone.toLowerCase().includes(q) ||
        t.bookingCode.toLowerCase().includes(q) ||
        t.lastMessage.toLowerCase().includes(q)
      );
    });
  }, [threads, search, statusFilter]);

  const selectedThread = useMemo(
    () =>
      threads.find((t) => t.threadId === selectedThreadId) ??
      filteredThreads[0] ??
      null,
    [threads, filteredThreads, selectedThreadId],
  );

  // Subscribe to messages strictly on selected threadId (never re-subscribing on unreadByAdmin flips)
  useEffect(() => {
    const tid = selectedThread?.threadId;
    if (!tid) {
      setMessages([]);
      return;
    }
    if (tid !== selectedThreadId) {
      setSelectedThreadId(tid);
    }
    setConfirmDeleteThreadId(null);
    setLocalReplyWarning(null);
    const unsub = subscribeChatMessages(tid, setMessages);
    return () => unsub();
  }, [selectedThread?.threadId]);

  // Separate effect for marking unread count as read
  useEffect(() => {
    if (selectedThread && selectedThread.unreadByAdmin > 0) {
      void markChatThreadRead(selectedThread, 'admin');
    }
  }, [selectedThread?.threadId, selectedThread?.unreadByAdmin]);

  useEffect(() => {
    if (isCloudSynced) {
      setLocalReplyWarning(null);
    }
  }, [isCloudSynced]);

  useEffect(() => {
    const el = messagesContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  const unreadCount = useMemo(
    () => threads.filter((t) => t.unreadByAdmin > 0 && t.status === 'open').length,
    [threads],
  );
  const resolvedCount = useMemo(
    () => threads.filter((t) => t.status === 'resolved').length,
    [threads],
  );

  const handleSendReply = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedThread || !replyDraft.trim() || sending) return;
    setSending(true);
    try {
      await sendChatMessage({
        thread: selectedThread,
        sender: 'admin',
        senderName: `${brandName} Studio`,
        text: replyDraft,
      });
      setReplyDraft('');
      if (!isCloudSynced) {
        setLocalReplyWarning(
          'Cảnh báo: Bạn chưa đăng nhập Google Cloud nên tin trả lời mới lưu cục bộ trên máy này, chưa gửi realtime ra thiết bị khách. Hãy bấm "Đồng bộ Google Cloud" ở góc trên.',
        );
      } else {
        setLocalReplyWarning(null);
      }
    } finally {
      setSending(false);
    }
  };

  const handleDelete = async (threadId: string) => {
    await deleteChatThread(threadId);
    setConfirmDeleteThreadId(null);
    if (selectedThreadId === threadId) {
      setSelectedThreadId('');
    }
  };

  const handleAiSuggestReply = async () => {
    if (!selectedThread || aiDrafting) return;
    setAiDrafting(true);
    setAiDraftError(null);
    try {
      const suggestion = await requestAiChatReplySuggestion({
        customerName: selectedThread.customerName,
        bookingCode: selectedThread.bookingCode,
        conversation: messages.slice(-10).map((m) => ({ sender: m.sender, text: m.text })),
        studioContext: studioContext ?? { brandName },
        persona: loadAiPersona(),
      });
      if (suggestion) {
        setReplyDraft(suggestion);
      }
    } catch (err) {
      setAiDraftError(err instanceof Error ? err.message : 'Không thể tạo gợi ý AI.');
    } finally {
      setAiDrafting(false);
    }
  };

  return (
    <div className="space-y-4">
      {!isCloudSynced && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-3.5 text-xs leading-relaxed text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
          Để nhận tin nhắn realtime từ khách ngoài Internet (dự án Firebase{' '}
          <strong className="font-mono-num">nostaldern-drive</strong>), hãy bấm{' '}
          <strong>Đồng bộ Google Cloud</strong> ở góc trên và đăng nhập tài khoản Admin. Hiện đang
          hiển thị tin nhắn đồng bộ cục bộ trên máy này.
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
        {/* Left Pane: Thread List */}
        <div className="rounded-2xl border border-hairline bg-surface p-4 xl:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-ink">Hộp thư khách hàng</h2>
            <span className="font-mono-num text-xs text-ink-muted">
              {threads.length} hội thoại
            </span>
          </div>

          <div className="relative mt-3">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên khách, SĐT, mã đơn..."
              aria-label="Tìm cuộc trò chuyện"
              className="w-full rounded-xl border border-hairline bg-canvas py-2 pr-3 pl-9 text-xs text-ink"
            />
          </div>

          {/* Segmented Status Filter */}
          <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-subtle p-1">
            {[
              { id: 'all' as const, label: `Tất cả (${threads.length})` },
              { id: 'unread' as const, label: `Chưa đọc (${unreadCount})` },
              { id: 'resolved' as const, label: `Đã xong (${resolvedCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Thread Rows */}
          <div className="mt-3 max-h-[500px] overflow-y-auto">
            {filteredThreads.length === 0 ? (
              <div className="py-10 text-center text-xs text-ink-muted">
                Chưa có hội thoại nào khớp bộ lọc.
              </div>
            ) : (
              filteredThreads.map((t) => {
                const isSelected = selectedThread?.threadId === t.threadId;
                return (
                  <button
                    key={t.threadId}
                    type="button"
                    onClick={() => setSelectedThreadId(t.threadId)}
                    className={`w-full border-b border-hairline px-2.5 py-3 text-left transition-colors last:border-b-0 ${
                      isSelected ? 'rounded-xl bg-season-soft/75' : 'hover:bg-canvas/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-ink">
                        {t.customerName}
                      </span>
                      <span className="font-mono-num shrink-0 text-[11px] text-ink-muted">
                        {formatChatClock(t.lastMessageAtIso)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 font-mono-num text-[11px] text-ink-muted">
                      <span>{t.customerPhone}</span>
                      {t.bookingCode && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-bold text-season">{t.bookingCode}</span>
                        </>
                      )}
                      {t.status === 'resolved' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700 dark:text-emerald-400">Đã xong</span>
                        </>
                      )}
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <p className="min-w-0 flex-1 truncate text-xs text-ink-secondary">
                        {t.lastMessage}
                      </p>
                      {t.unreadByAdmin > 0 && (
                        <span className="font-mono-num shrink-0 rounded-md bg-season px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-on)]">
                          +{t.unreadByAdmin}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Pane: Active Conversation + Quick Replies */}
        <div className="rounded-2xl border border-hairline bg-surface xl:col-span-7">
          {!selectedThread ? (
            <div className="flex h-[580px] flex-col items-center justify-center p-8 text-center">
              <MessageSquare className="h-9 w-9 text-ink-muted opacity-40" />
              <p className="mt-3 text-sm font-semibold text-ink">Chọn 1 khách hàng để trả lời</p>
              <p className="mt-1 max-w-sm text-xs text-ink-muted">
                Mọi tin nhắn khách gửi từ nút Chat trực tiếp ngoài web sẽ đồng bộ trực tiếp vào đây.
              </p>
            </div>
          ) : (
            <div className="flex h-[620px] flex-col">
              {/* Thread Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-4">
                <div className="min-w-0">
                  <h3 className="truncate text-base font-semibold text-ink">
                    {selectedThread.customerName}
                  </h3>
                  <p className="mt-0.5 font-mono-num text-xs text-ink-muted">
                    {selectedThread.customerPhone}
                    {selectedThread.bookingCode ? ` · Mã đơn ${selectedThread.bookingCode}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void updateChatThreadStatus(
                        selectedThread,
                        selectedThread.status === 'resolved' ? 'open' : 'resolved',
                      )
                    }
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-xs font-semibold text-ink hover:bg-subtle"
                  >
                    {selectedThread.status === 'resolved' ? (
                      <>
                        <RotateCcw className="h-3.5 w-3.5" />
                        Mở lại
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                        Đánh dấu đã xong
                      </>
                    )}
                  </button>
                  {confirmDeleteThreadId === selectedThread.threadId ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleDelete(selectedThread.threadId)}
                        className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                      >
                        Xóa hẳn
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteThreadId(null)}
                        className="rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-subtle"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteThreadId(selectedThread.threadId)}
                      aria-label="Xóa hội thoại"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted transition-colors hover:border-red-300 hover:text-red-700 dark:hover:border-red-700 dark:hover:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Message Feed */}
              <div
                ref={messagesContainerRef}
                className="flex-1 space-y-3 overflow-y-auto bg-canvas/40 p-5"
              >
                {messages.length === 0 ? (
                  <p className="py-10 text-center text-xs text-ink-muted">
                    Khách vừa mở phòng chat nhưng chưa gửi tin nhắn.
                  </p>
                ) : (
                  messages.map((msg) => {
                    const isAdmin = msg.sender === 'admin';
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isAdmin ? 'items-end' : 'items-start'}`}
                      >
                        <div className="mb-1 flex items-center gap-1.5 text-[11px] text-ink-muted">
                          <span className="font-medium text-ink-secondary">
                            {isAdmin ? `${brandName} (Admin)` : selectedThread.customerName}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-num">{formatChatClock(msg.createdAtIso)}</span>
                        </div>
                        <div
                          className={`max-w-[82%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                            isAdmin
                              ? 'rounded-br-sm bg-season text-[var(--accent-on)]'
                              : 'rounded-bl-sm border border-hairline bg-surface text-ink'
                          }`}
                        >
                          {msg.text}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Quick Studio Reply Templates + AI Draft */}
              <div className="border-t border-hairline bg-surface px-4 pt-3 pb-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] font-medium text-ink-muted">Mẫu trả lời nhanh:</p>
                  <button
                    type="button"
                    disabled={aiDrafting}
                    onClick={() => void handleAiSuggestReply()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-season/50 bg-season-soft px-2.5 py-1 text-[11px] font-semibold text-season transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <Sparkles className="h-3 w-3" />
                    {aiDrafting ? 'AI đang soạn...' : 'AI soạn trả lời'}
                  </button>
                </div>
                {aiDraftError && (
                  <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
                    {aiDraftError}
                  </p>
                )}
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {[
                    { label: 'Đã nhận tin', text: ADMIN_QUICK_REPLIES[0] },
                    { label: 'Còn lịch trống', text: ADMIN_QUICK_REPLIES[1] },
                    { label: 'Đã đăng ảnh Gallery', text: ADMIN_QUICK_REPLIES[2] },
                    { label: 'Chuyển sang Zalo', text: ADMIN_QUICK_REPLIES[3] },
                  ]
                    .filter((item) => Boolean(item.text))
                    .map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => setReplyDraft(item.text)}
                        title={item.text}
                        className="rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:border-season/60 hover:text-ink"
                      >
                        {item.label}
                      </button>
                    ))}
                </div>
              </div>

              {/* Offline / Local Cloud Sync Warning before/after replying */}
              {localReplyWarning && (
                <p
                  role="alert"
                  className="border-t border-amber-300 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  {localReplyWarning}
                </p>
              )}

              {/* Admin Reply Composer */}
              <form
                onSubmit={handleSendReply}
                className="flex items-end gap-2.5 border-t border-hairline bg-surface p-4"
              >
                <label htmlFor="admin-chat-reply-input" className="sr-only">
                  Nhập tin nhắn trả lời khách hàng
                </label>
                <textarea
                  id="admin-chat-reply-input"
                  rows={1}
                  value={replyDraft}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendReply();
                    }
                  }}
                  placeholder={`Trả lời ${selectedThread.customerName}... (Enter để gửi)`}
                  className="max-h-28 flex-1 resize-none rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-sm text-ink"
                />
                <button
                  type="submit"
                  disabled={sending || !replyDraft.trim()}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-4 text-xs font-semibold text-[var(--accent-on)] transition-opacity hover:opacity-90 disabled:opacity-45"
                >
                  <Send className="h-3.5 w-3.5" />
                  Gửi trả lời
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
