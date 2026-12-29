import { ExternalLink, MessageSquare, RotateCcw, Send } from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  getSavedCustomerThreadId,
  markChatThreadRead,
  saveCustomerThreadId,
  sendChatMessage,
  startCustomerChatThread,
  subscribeChatMessages,
  subscribeSingleChatThread,
} from '../services/chatStore';
import { ChatMessage, ChatThread, SiteContent } from '../types/studio';
import {
  CUSTOMER_QUICK_TOPICS,
  formatChatClock,
  validateChatStartForm,
} from '../utils/chatLogic';

interface LiveChatViewProps {
  siteContent: SiteContent;
  initialDraftMessage?: string;
  onConsumeInitialDraft?: () => void;
  onGoBooking: () => void;
}

export function LiveChatView({
  siteContent,
  initialDraftMessage,
  onConsumeInitialDraft,
  onGoBooking,
}: LiveChatViewProps) {
  const [threadId, setThreadId] = useState<string | null>(() => getSavedCustomerThreadId());
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [bookingCode, setBookingCode] = useState('');
  const [firstMessage, setFirstMessage] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    const clean = initialDraftMessage?.trim();
    if (!clean) return;
    if (threadId) {
      setDraft((prev) => prev || clean);
    } else {
      setFirstMessage((prev) => prev || clean);
    }
    onConsumeInitialDraft?.();
  }, [initialDraftMessage, onConsumeInitialDraft, threadId]);

  useEffect(() => {
    if (!threadId) {
      setThread(null);
      setMessages([]);
      return;
    }
    const unsubThread = subscribeSingleChatThread(threadId, (next) => {
      if (!next) {
        setThread(null);
        setMessages([]);
        setThreadId(null);
        saveCustomerThreadId(null);
        const pendingDraft = draftRef.current.trim();
        if (pendingDraft) {
          setFirstMessage((prev) => prev || pendingDraft);
          setDraft('');
        }
        return;
      }
      setThread(next);
      if (next.unreadByCustomer > 0) {
        void markChatThreadRead(next, 'customer');
      }
    });
    const unsubMsgs = subscribeChatMessages(threadId, setMessages);
    return () => {
      unsubThread();
      unsubMsgs();
    };
  }, [threadId]);

  useEffect(() => {
    const el = messagesContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  const handleStartChat = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSendError(null);
    const validated = validateChatStartForm({ customerName, customerPhone, bookingCode });
    if (!validated.ok) {
      setFormError(validated.error || 'Thông tin chưa hợp lệ.');
      return;
    }
    const pendingFirstMessage = firstMessage.trim();
    setStarting(true);
    try {
      const created = await startCustomerChatThread({
        customerName: validated.customerName,
        customerPhone: validated.customerPhone,
        bookingCode: validated.bookingCode,
        strictSync: true,
      });
      setThreadId(created.threadId);
      setThread(created);
      if (pendingFirstMessage) {
        try {
          await sendChatMessage({
            thread: created,
            sender: 'customer',
            senderName: created.customerName,
            text: pendingFirstMessage,
            strictSync: true,
          });
          setFirstMessage('');
        } catch {
          setDraft(pendingFirstMessage);
          setFirstMessage('');
          setSendError(
            'Đã mở phòng chat nhưng tin nhắn đầu tiên chưa gửi được. Vui lòng bấm Gửi lại hoặc nhắn qua Zalo.',
          );
        }
      } else {
        setFirstMessage('');
      }
    } catch {
      setFormError(
        'Chưa thể kết nối phòng chat trực tuyến. Vui lòng kiểm tra mạng, thử lại hoặc nhắn trực tiếp qua Zalo.',
      );
    } finally {
      setStarting(false);
    }
  };

  const handleSend = async (e?: FormEvent, overrideText?: string) => {
    if (e) e.preventDefault();
    if (!thread) return;
    const textToSend = (overrideText ?? draft).trim();
    if (!textToSend || sending) return;

    setSendError(null);
    setSending(true);
    try {
      await sendChatMessage({
        thread,
        sender: 'customer',
        senderName: thread.customerName,
        text: textToSend,
        strictSync: true,
      });
      if (overrideText === undefined) {
        setDraft('');
      }
    } catch {
      if (overrideText !== undefined) {
        setDraft(overrideText);
      }
      setSendError(
        'Chưa gửi được tin nhắn. Vui lòng kiểm tra kết nối mạng rồi bấm Gửi lại, hoặc nhắn qua Zalo.',
      );
    } finally {
      setSending(false);
    }
  };

  const handleResetSession = () => {
    saveCustomerThreadId(null);
    setThreadId(null);
    setThread(null);
    setMessages([]);
    setFormError(null);
    setSendError(null);
  };

  const zaloHref =
    siteContent.zaloUrl && /^https?:\/\//i.test(siteContent.zaloUrl)
      ? siteContent.zaloUrl
      : `https://zalo.me/${siteContent.zaloPhone.replace(/\D/g, '')}`;

  return (
    <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
      {/* Header Row */}
      <div className="flex flex-col justify-between gap-4 border-b border-hairline pb-6 md:flex-row md:items-end">
        <div className="max-w-2xl">
          <p className="font-mono-num text-xs text-season">
            Hỗ trợ trực tiếp · {siteContent.brandName}
          </p>
          <h1 className="mt-1.5 font-editorial text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
            Chat trực tiếp với Studio
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
            Hỏi nhanh lịch chụp trống, tư vấn chọn gói phù hợp, hoặc kiểm tra tiến độ ảnh Gallery.
            Tin nhắn được đồng bộ trực tiếp về máy tính quản trị của {siteContent.brandName}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href={zaloHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-hairline bg-surface px-4 py-2.5 text-xs font-semibold text-ink transition-colors hover:bg-subtle"
          >
            Nhắn qua Zalo ({siteContent.zaloPhone})
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={onGoBooking}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-4 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90"
          >
            Xem bảng giá &amp; Đặt lịch
          </button>
        </div>
      </div>

      {/* Main Split Grid */}
      <div className="mt-8 grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* Left Sidebar: Customer Info & Quick Topics */}
        <aside className="space-y-5 lg:col-span-4">
          {thread ? (
            <div className="rounded-2xl border border-hairline bg-surface p-5">
              <h2 className="text-sm font-semibold text-ink">Thông tin trao đổi</h2>
              <dl className="mt-3 divide-y divide-hairline text-xs">
                <div className="flex items-center justify-between gap-2 py-2.5">
                  <dt className="text-ink-muted">Khách hàng</dt>
                  <dd className="font-semibold text-ink">{thread.customerName}</dd>
                </div>
                <div className="flex items-center justify-between gap-2 py-2.5">
                  <dt className="text-ink-muted">SĐT / Zalo</dt>
                  <dd className="font-mono-num font-semibold text-ink">{thread.customerPhone}</dd>
                </div>
                {thread.bookingCode && (
                  <div className="flex items-center justify-between gap-2 py-2.5">
                    <dt className="text-ink-muted">Mã đơn</dt>
                    <dd className="font-mono-num font-semibold text-season">
                      {thread.bookingCode}
                    </dd>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 py-2.5">
                  <dt className="text-ink-muted">Trạng thái</dt>
                  <dd className="font-semibold text-ink">
                    {thread.status === 'resolved' ? 'Đã hoàn tất' : 'Đang trao đổi'}
                  </dd>
                </div>
              </dl>

              <button
                type="button"
                onClick={handleResetSession}
                className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Tạo cuộc trò chuyện mới
              </button>
            </div>
          ) : (
            <div className="rounded-2xl border border-hairline bg-surface p-5">
              <h2 className="text-sm font-semibold text-ink">Hướng dẫn trao đổi nhanh</h2>
              <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-ink-secondary">
                <li>1. Nhập tên và SĐT/Zalo để Studio tiện gọi lại hoặc gửi báo giá.</li>
                <li>2. Tin nhắn hiển thị trực tiếp trong Hộp thư Admin trên máy tính Studio.</li>
                <li>3. Phòng chat tự lưu trên máy bạn để lần sau mở lại vẫn xem được phản hồi.</li>
              </ul>
            </div>
          )}

          <div className="rounded-2xl border border-hairline bg-surface p-5">
            <h2 className="text-sm font-semibold text-ink">Câu hỏi thường gặp</h2>
            <p className="mt-1 text-xs text-ink-muted">
              Bấm chọn nhanh một nội dung để gửi ngay cho Studio:
            </p>
            <div className="mt-3 space-y-2">
              {CUSTOMER_QUICK_TOPICS.map((topic) => (
                <button
                  key={topic}
                  type="button"
                  onClick={() => {
                    if (thread) {
                      void handleSend(undefined, topic);
                    } else {
                      setFirstMessage(topic);
                    }
                  }}
                  className="w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-left text-xs font-medium text-ink transition-colors hover:border-season/60 hover:bg-season-soft/40"
                >
                  {topic}
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Right Main Area: Start Form or Active Realtime Chat Thread */}
        <div className="rounded-2xl border border-hairline bg-surface lg:col-span-8">
          {!thread ? (
            <form onSubmit={handleStartChat} className="p-6 sm:p-8">
              <div className="flex items-center gap-2.5">
                <MessageSquare className="h-5 w-5 text-season" />
                <h2 className="text-lg font-semibold text-ink">Bắt đầu cuộc trò chuyện</h2>
              </div>
              <p className="mt-1 text-xs text-ink-secondary">
                Không cần đăng nhập tài khoản. Chỉ mất 10 giây để kết nối trực tiếp với{' '}
                {siteContent.brandName}.
              </p>

              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="chat-customer-name"
                    className="block text-xs font-semibold text-ink"
                  >
                    Tên của bạn *
                  </label>
                  <input
                    id="chat-customer-name"
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="VD: Nguyễn Minh Anh"
                    className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm text-ink"
                  />
                </div>
                <div>
                  <label
                    htmlFor="chat-customer-phone"
                    className="block text-xs font-semibold text-ink"
                  >
                    Số điện thoại / Zalo *
                  </label>
                  <input
                    id="chat-customer-phone"
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="VD: 0942 035 977"
                    className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm text-ink"
                  />
                </div>
              </div>

              <div className="mt-4">
                <label
                  htmlFor="chat-booking-code"
                  className="block text-xs font-semibold text-ink"
                >
                  Mã đơn đặt lịch (nếu đã có — tùy chọn)
                </label>
                <input
                  id="chat-booking-code"
                  type="text"
                  value={bookingCode}
                  onChange={(e) => setBookingCode(e.target.value)}
                  placeholder="VD: NL-2026-01"
                  className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 font-mono-num text-sm text-ink"
                />
              </div>

              <div className="mt-4">
                <label
                  htmlFor="chat-first-message"
                  className="block text-xs font-semibold text-ink"
                >
                  Nội dung muốn hỏi Studio
                </label>
                <textarea
                  id="chat-first-message"
                  rows={3}
                  value={firstMessage}
                  onChange={(e) => setFirstMessage(e.target.value)}
                  placeholder="VD: Chào shop, cuối tuần này còn ca chụp chiều ở Long Xuyên không ạ?"
                  className="mt-1.5 w-full resize-none rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm text-ink"
                />
              </div>

              {formError && (
                <p className="mt-3 text-xs font-medium text-red-700 dark:text-red-300" role="alert">
                  {formError}
                </p>
              )}

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-ink-muted">
                  Khu vực {siteContent.region} · Hỗ trợ trả lời sớm nhất trong ngày
                </p>
                <button
                  type="submit"
                  disabled={starting}
                  className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-season px-5 py-2.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  {starting ? 'Đang kết nối...' : 'Bắt đầu Chat trực tiếp'}
                </button>
              </div>
            </form>
          ) : (
            <div className="flex h-[560px] flex-col">
              {/* Active Thread Header */}
              <div className="flex items-center justify-between gap-3 border-b border-hairline px-5 py-4">
                <div>
                  <h2 className="text-sm font-semibold text-ink">
                    {siteContent.brandName} · Hỗ trợ trực tuyến
                  </h2>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Khu vực {siteContent.region} · Phản hồi sớm nhất trong ngày
                  </p>
                </div>
                <span className="font-mono-num shrink-0 text-xs text-ink-muted">
                  {messages.length} tin nhắn
                </span>
              </div>

              {/* Message Stream */}
              <div
                ref={messagesContainerRef}
                className="flex-1 space-y-3 overflow-y-auto bg-canvas/40 p-5"
              >
                {messages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-center">
                    <MessageSquare className="h-8 w-8 text-ink-muted opacity-40" />
                    <p className="mt-2.5 text-sm font-medium text-ink">
                      Phòng chat đã sẵn sàng
                    </p>
                    <p className="mt-1 max-w-xs text-xs text-ink-muted">
                      Hãy nhập tin nhắn đầu tiên bên dưới hoặc chọn một câu hỏi gợi ý bên trái.
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isCustomer = msg.sender === 'customer';
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isCustomer ? 'items-end' : 'items-start'}`}
                      >
                        <div className="mb-1 flex items-center gap-1.5 text-[11px] text-ink-muted">
                          <span className="font-medium text-ink-secondary">
                            {isCustomer ? 'Bạn' : `${siteContent.brandName} Studio`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-num">{formatChatClock(msg.createdAtIso)}</span>
                        </div>
                        <div
                          className={`max-w-[82%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                            isCustomer
                              ? 'rounded-br-sm bg-season'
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

              {/* Message Composer */}
              {sendError && (
                <p
                  role="alert"
                  className="border-t border-red-200 bg-red-50 px-4 py-2 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                >
                  {sendError}
                </p>
              )}
              <form
                onSubmit={handleSend}
                className="flex items-end gap-2.5 border-t border-hairline bg-surface p-4"
              >
                <label htmlFor="customer-chat-input" className="sr-only">
                  Nhập tin nhắn gửi Studio
                </label>
                <textarea
                  id="customer-chat-input"
                  rows={1}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={`Nhập tin nhắn gửi ${siteContent.brandName}... (Enter để gửi)`}
                  className="max-h-28 flex-1 resize-none rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-sm text-ink"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45"
                >
                  <Send className="h-3.5 w-3.5" />
                  Gửi
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
