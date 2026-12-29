import { ArrowUpRight, Bot, MessageSquare, RotateCcw, Send, X } from 'lucide-react';
import { FormEvent, Fragment, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_NOSTA_QUICK_PROMPTS } from '../data/catalog';
import { loadAiPersona, sendAiAgentMessage } from '../services/aiApi';
import { AiAgentAction, AiChatMessage, AiPersonaConfig, BookingPrefillPayload } from '../types/ai';
import {
  AddonItem,
  BankConfig,
  BookedSlot,
  CustomPromoCode,
  DateOverride,
  PhotoPackage,
  ScheduleProfile,
  SeasonalCampaign,
  SiteContent,
} from '../types/studio';
import { getTodayVnIso, getUpcomingDates, resolveDaySlots } from '../utils/studioLogic';
import { AppRoute } from './Navbar';

interface CustomerAiWidgetProps {
  siteContent: SiteContent;
  activeCampaign: SeasonalCampaign;
  packages: PhotoPackage[];
  addons: AddonItem[];
  customPromos: CustomPromoCode[];
  bank: BankConfig;
  activeProfile: ScheduleProfile;
  dateOverrides: DateOverride[];
  bookedSlots: BookedSlot[];
  aiPersona?: AiPersonaConfig;
  position?: 'right' | 'left';
  greetingOverride?: string;
  quickPrompts?: string[];
  mobileBottomOffset?: boolean;
  onNavigate: (route: AppRoute, sectionId?: string) => void;
  onPrefillBooking: (payload: BookingPrefillPayload) => void;
  onHandoffToLiveChat?: (summaryText: string) => void;
}

function buildWelcomeText(assistantName: string, greetingOverride?: string): string {
  if (greetingOverride && greetingOverride.trim()) return greetingOverride.trim();
  return `Chào bạn! Mình là ${assistantName}. Mình có thể tư vấn gói chụp, kiểm tra lịch trống, tự điền sẵn form đặt lịch hoặc mở thẳng mục bạn cần trên web. Bạn đang muốn chụp concept gì?`;
}

/**
 * Safely renders lightweight markdown (**bold** and bullet lists) as React nodes without raw HTML injection.
 */
function renderInlineBold(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={`${keyPrefix}_b_${idx}`} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <Fragment key={`${keyPrefix}_t_${idx}`}>{part}</Fragment>;
  });
}

function renderFormattedAiText(raw: string, msgId: string): ReactNode {
  const lines = raw.split('\n');
  return (
    <div className="space-y-1">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={`${msgId}_sp_${idx}`} className="h-1" />;
        const bulletMatch = trimmed.match(/^[-•*]\s+(.+)$/);
        if (bulletMatch) {
          return (
            <div key={`${msgId}_li_${idx}`} className="flex items-start gap-1.5">
              <span aria-hidden="true" className="mt-0.5 text-season">
                ·
              </span>
              <span className="flex-1">{renderInlineBold(bulletMatch[1], `${msgId}_${idx}`)}</span>
            </div>
          );
        }
        return <p key={`${msgId}_p_${idx}`}>{renderInlineBold(line, `${msgId}_${idx}`)}</p>;
      })}
    </div>
  );
}

export function CustomerAiWidget({
  siteContent,
  activeCampaign,
  packages,
  addons,
  customPromos,
  bank,
  activeProfile,
  dateOverrides,
  bookedSlots,
  aiPersona,
  position = 'right',
  greetingOverride = '',
  quickPrompts,
  mobileBottomOffset = false,
  onNavigate,
  onPrefillBooking,
  onHandoffToLiveChat,
}: CustomerAiWidgetProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const persona = useMemo(() => aiPersona ?? loadAiPersona(), [aiPersona, open]);
  const activeQuickPrompts = useMemo(
    () => (quickPrompts && quickPrompts.length > 0 ? quickPrompts : DEFAULT_NOSTA_QUICK_PROMPTS),
    [quickPrompts],
  );

  const [messages, setMessages] = useState<AiChatMessage[]>(() => [
    {
      id: 'welcome',
      role: 'assistant',
      text: buildWelcomeText((aiPersona ?? loadAiPersona()).assistantName, greetingOverride),
      createdAtIso: new Date().toISOString(),
    },
  ]);

  // Keep fresh welcome message synced if Admin edits Nosta name or greeting before user chats
  useEffect(() => {
    setMessages((prev) => {
      if (prev.length === 1 && prev[0]?.id === 'welcome') {
        return [
          {
            ...prev[0],
            text: buildWelcomeText(persona.assistantName, greetingOverride),
          },
        ];
      }
      return prev;
    });
  }, [persona.assistantName, greetingOverride]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      requestSeqRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, loading, open]);

  const studioContext = useMemo(() => {
    const next7 = getUpcomingDates(new Date(), 7).map((date) => {
      const slots = resolveDaySlots(date, activeProfile, dateOverrides, bookedSlots);
      return {
        date,
        availableSlots: slots.filter((s) => s.state === 'available').map((s) => s.slotId),
      };
    });

    return {
      todayIso: getTodayVnIso(),
      brandName: siteContent.brandName,
      region: siteContent.region,
      zaloPhone: siteContent.zaloPhone,
      activeSeason: {
        name: activeCampaign.shortName,
        promoCode: activeCampaign.promoCode,
        promoLabel: activeCampaign.promoLabel,
        minOrder: activeCampaign.minOrder,
      },
      bank: {
        bankName: bank.bankName,
        bankAccount: bank.bankAccount,
        bankAccountName: bank.bankAccountName,
      },
      packages: packages
        .filter((p) => p.enabled !== false)
        .map((p) => ({
          id: p.id,
          name: p.name,
          category: p.category,
          price: p.price,
          isPerStudent: p.isPerStudent,
          duration: p.duration,
          retouchCount: p.retouchCount,
          description: p.description,
        })),
      addons: addons
        .filter((a) => a.enabled !== false)
        .map((a) => ({ id: a.id, name: a.name, price: a.price, type: a.type })),
      customPromos: customPromos
        .filter((c) => c.enabled)
        .map((c) => ({
          code: c.code,
          label: c.label,
          discountType: c.discountType,
          discountValue: c.discountValue,
          minOrder: c.minOrder,
        })),
      upcomingSchedule7Days: next7,
    };
  }, [
    activeCampaign,
    activeProfile,
    addons,
    bank,
    bookedSlots,
    customPromos,
    dateOverrides,
    packages,
    siteContent,
  ]);

  const buildHandoffSummary = (
    historyOverride?: AiChatMessage[],
    explicitSummary?: string,
  ): string => {
    if (explicitSummary && explicitSummary.trim()) {
      return explicitSummary.trim();
    }
    const source = historyOverride ?? messages;
    const userQueries = source
      .filter((m) => m.role === 'user')
      .slice(-2)
      .map((m) => m.text.trim())
      .filter(Boolean);
    if (userQueries.length === 0) return '';
    return `[Chuyển từ ${persona.assistantName}] Mình vừa hỏi: "${userQueries.join(' · ').slice(0, 220)}" — nhờ thợ chụp tư vấn thêm giúp mình nhé!`;
  };

  const triggerLiveChatHandoff = (
    historyOverride?: AiChatMessage[],
    explicitSummary?: string,
  ) => {
    const summary = buildHandoffSummary(historyOverride, explicitSummary);
    setOpen(false);
    if (onHandoffToLiveChat && summary) {
      onHandoffToLiveChat(summary);
    } else {
      onNavigate('chat');
    }
  };

  const executeSingleAction = (
    action: AiAgentAction,
    historyOverride?: AiChatMessage[],
  ) => {
    if (action.type === 'navigate_to_section') {
      onNavigate(action.route, action.sectionId);
    } else if (action.type === 'prefill_booking') {
      onPrefillBooking(action.payload);
      onNavigate('home', 'booking');
    } else if (action.type === 'open_live_chat') {
      triggerLiveChatHandoff(historyOverride, action.summary);
    }
  };

  const executeCustomerActions = (
    actions: AiAgentAction[],
    historyOverride?: AiChatMessage[],
  ) => {
    for (const action of actions) {
      executeSingleAction(action, historyOverride);
    }
  };

  const handleSend = async (e?: FormEvent, overrideText?: string) => {
    if (e) e.preventDefault();
    const text = (overrideText ?? draft).trim();
    if (!text || loading) return;

    const userMsg: AiChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text,
      createdAtIso: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (overrideText === undefined) setDraft('');
    setLoading(true);

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const reqSeq = ++requestSeqRef.current;

    try {
      const abortPromise = new Promise<never>((_, reject) => {
        if (controller.signal.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        controller.signal.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          { once: true },
        );
      });

      const result = await Promise.race([
        sendAiAgentMessage({
          scope: 'customer',
          messages: nextHistory
            .filter((m) => m.id !== 'welcome' && !m.isError)
            .map((m) => ({ role: m.role, text: m.text })),
          studioContext,
          persona,
        }),
        abortPromise,
      ]);

      if (controller.signal.aborted || reqSeq !== requestSeqRef.current) return;

      if (result.actions.length > 0) {
        executeCustomerActions(result.actions, nextHistory);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: result.reply,
          actions: result.actions,
          createdAtIso: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      if (
        controller.signal.aborted ||
        reqSeq !== requestSeqRef.current ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          text:
            err instanceof Error
              ? err.message
              : 'Trợ lý AI hiện chưa phản hồi. Bạn có thể chuyển sang Chat trực tiếp để gặp thợ chụp ngay.',
          isError: true,
          createdAtIso: new Date().toISOString(),
        },
      ]);
    } finally {
      if (reqSeq === requestSeqRef.current) {
        abortControllerRef.current = null;
        setLoading(false);
      }
    }
  };

  const handleReset = () => {
    requestSeqRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setLoading(false);
    setMessages([
      {
        id: 'welcome',
        role: 'assistant',
        text: buildWelcomeText(persona.assistantName, greetingOverride),
        createdAtIso: new Date().toISOString(),
      },
    ]);
  };

  const posClass =
    position === 'left'
      ? mobileBottomOffset
        ? 'left-4 bottom-20 sm:left-6 md:bottom-6'
        : 'left-4 bottom-4 sm:left-6 sm:bottom-6'
      : mobileBottomOffset
        ? 'right-4 bottom-20 sm:right-6 md:bottom-6'
        : 'right-4 bottom-4 sm:right-6 sm:bottom-6';

  return (
    <div className={`fixed z-50 ${posClass}`}>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Mở Trợ lý AI Nostaldern"
          className="inline-flex h-12 items-center gap-2.5 rounded-full border border-strong bg-surface px-4 text-xs font-semibold text-ink shadow-lg transition-transform duration-150 hover:-translate-y-0.5 hover:bg-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-season"
        >
          <Bot className="h-4 w-4 shrink-0 text-season" />
          <span className="max-w-[160px] truncate whitespace-nowrap">
            {persona.assistantName || 'Trợ lý AI'}
          </span>
        </button>
      ) : (
        <div
          role="dialog"
          aria-label={persona.assistantName}
          className={`flex w-[min(390px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-strong bg-surface shadow-2xl ${
            mobileBottomOffset
              ? 'h-[min(580px,calc(100dvh-6.5rem))] md:h-[min(580px,calc(100dvh-2rem))]'
              : 'h-[min(580px,calc(100dvh-2rem))]'
          }`}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-hairline bg-canvas px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-ink">{persona.assistantName}</p>
              <p className="truncate text-[11px] text-ink-muted">
                Tư vấn 24/7 · Tự động đặt lịch &amp; hỗ trợ trên web
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={handleReset}
                title="Bắt đầu hội thoại mới"
                aria-label="Làm mới hội thoại AI"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Đóng Trợ lý AI"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div ref={containerRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      isUser
                        ? 'whitespace-pre-wrap bg-season text-[var(--accent-on)]'
                        : msg.isError
                          ? 'whitespace-pre-wrap border border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200'
                          : 'border border-hairline bg-canvas text-ink'
                    }`}
                  >
                    {isUser || msg.isError ? msg.text : renderFormattedAiText(msg.text, msg.id)}
                  </div>
                  {msg.actions && msg.actions.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {msg.actions.map((act, idx) => (
                        <button
                          key={`${msg.id}_act_${idx}`}
                          type="button"
                          onClick={() => executeSingleAction(act, messages)}
                          className="inline-flex items-center gap-1 rounded-lg border border-season/40 bg-season-soft px-2.5 py-1 font-mono-num text-[11px] font-semibold text-season transition-colors hover:bg-season hover:text-[var(--accent-on)]"
                        >
                          <ArrowUpRight className="h-3 w-3 shrink-0" />
                          {act.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {loading && (
              <div className="flex items-start">
                <div className="rounded-2xl border border-hairline bg-canvas px-3.5 py-2.5 text-xs text-ink-muted">
                  Đang kiểm tra lịch trống &amp; bảng giá studio...
                </div>
              </div>
            )}
          </div>

          {/* Quick prompts on fresh chat (Admin-customizable) */}
          {messages.length <= 1 && (
            <div className="border-t border-hairline bg-canvas/60 px-3 py-2.5">
              <div className="flex flex-wrap gap-1.5">
                {activeQuickPrompts.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void handleSend(undefined, q)}
                    className="rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-left text-[11px] font-medium text-ink transition-colors hover:border-season hover:text-season"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Smart Handoff Strip once customer starts chatting */}
          {messages.length > 1 && (
            <div className="flex items-center justify-between gap-2 border-t border-hairline bg-canvas/70 px-3.5 py-1.5 text-[11px] text-ink-muted">
              <span>Cần chốt lịch trực tiếp với thợ chụp?</span>
              <button
                type="button"
                onClick={() => triggerLiveChatHandoff()}
                className="shrink-0 font-semibold text-season hover:underline"
              >
                Chuyển sang Chat →
              </button>
            </div>
          )}

          {/* Input */}
          <form
            onSubmit={(e) => void handleSend(e)}
            className="flex items-center gap-2 border-t border-hairline bg-surface px-3 py-2.5"
          >
            <button
              type="button"
              onClick={() => triggerLiveChatHandoff()}
              title="Chuyển sang Chat trực tiếp với thợ chụp"
              aria-label="Chuyển sang Chat trực tiếp với thợ chụp"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-hairline bg-canvas text-ink-secondary transition-colors hover:text-season"
            >
              <MessageSquare className="h-4 w-4" />
            </button>
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Hỏi giá, lịch trống hoặc nhờ đặt lịch..."
              aria-label="Nhập tin nhắn cho Trợ lý AI"
              className="h-9 flex-1 rounded-xl border border-hairline bg-canvas px-3 text-xs text-ink focus:border-season focus:outline-none"
            />
            <button
              type="submit"
              disabled={!draft.trim() || loading}
              aria-label="Gửi tin nhắn AI"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-season text-[var(--accent-on)] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
