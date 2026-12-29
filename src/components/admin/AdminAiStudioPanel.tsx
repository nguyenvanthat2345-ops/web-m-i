import {
  ArrowUpRight,
  Bot,
  Check,
  Copy,
  Download,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Upload,
} from 'lucide-react';
import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzePhotoWithAi,
  loadAiPersona,
  saveAiPersona,
  sendAiAgentMessage,
} from '../../services/aiApi';
import { sendChatMessage } from '../../services/chatStore';
import {
  AiAgentAction,
  AiChatMessage,
  AiPersonaConfig,
  AiRetouchResult,
  DEFAULT_AI_PERSONA,
  DEFAULT_RETOUCH_ADJUSTMENTS,
  RetouchAdjustments,
} from '../../types/ai';
import {
  BookingRecord,
  ChatThread,
  CustomPromoCode,
  PhotoPackage,
  SeasonalCampaign,
} from '../../types/studio';
import {
  preparePhotoForAiAnalysis,
  renderRetouchedImageToCanvas,
  RETOUCH_PRESETS,
} from '../../utils/photoRetouchCanvas';
import { formatVnd, getTodayVnIso } from '../../utils/studioLogic';
import { AdminSectionId } from './AdminOverviewPanel';

interface AdminAiStudioPanelProps {
  brandName: string;
  bookings: BookingRecord[];
  packages: PhotoPackage[];
  customPromos: CustomPromoCode[];
  campaigns: SeasonalCampaign[];
  chatThreads: ChatThread[];
  aiPersona?: AiPersonaConfig;
  isCloudSynced?: boolean;
  onUpdateAiPersona?: (next: AiPersonaConfig) => void;
  onSwitchTab: (tabId: AdminSectionId) => void;
  onUpdateBooking: (updated: BookingRecord) => void;
  onUpsertPromo: (promo: CustomPromoCode) => void;
}

type AiSubTab = 'copilot' | 'retouch' | 'persona';

const ADMIN_QUICK_COMMANDS = [
  'Tổng kết tình hình đơn chụp, doanh thu và hộp thư chat hiện tại',
  'Liệt kê các đơn đang chờ duyệt cọc và đề xuất việc cần làm ngay',
  'Tạo giúp mã ưu đãi HSSV10 giảm 10% cho đơn từ 69.000đ',
  'Mở mục Hộp thư Chat để mình kiểm tra tin nhắn khách',
];

const SLIDER_META: {
  key: keyof RetouchAdjustments;
  label: string;
  min: number;
  max: number;
}[] = [
  { key: 'exposure', label: 'Độ sáng (Exposure)', min: -40, max: 40 },
  { key: 'contrast', label: 'Tương phản (Contrast)', min: -40, max: 40 },
  { key: 'highlights', label: 'Vùng sáng (Highlights)', min: -50, max: 50 },
  { key: 'shadows', label: 'Vùng tối (Shadows)', min: -50, max: 50 },
  { key: 'warmth', label: 'Độ ấm (Temp)', min: -40, max: 40 },
  { key: 'tint', label: 'Sắc độ (Tint)', min: -30, max: 30 },
  { key: 'saturation', label: 'Bão hòa (Saturation)', min: -40, max: 40 },
  { key: 'vibrance', label: 'Rực rỡ (Vibrance)', min: -40, max: 40 },
  { key: 'skinSmooth', label: 'Mịn da tự nhiên', min: 0, max: 40 },
  { key: 'fade', label: 'Mờ Film (Fade)', min: 0, max: 35 },
  { key: 'vignette', label: 'Viền tối (Vignette)', min: 0, max: 50 },
];

export function AdminAiStudioPanel({
  brandName,
  bookings,
  packages,
  customPromos,
  campaigns,
  chatThreads,
  aiPersona,
  isCloudSynced = false,
  onUpdateAiPersona,
  onSwitchTab,
  onUpdateBooking,
  onUpsertPromo,
}: AdminAiStudioPanelProps) {
  const [subTab, setSubTab] = useState<AiSubTab>('copilot');

  // --- Persona state (Cloud-synced when available, localStorage fallback) ---
  const [persona, setPersona] = useState<AiPersonaConfig>(() => aiPersona ?? loadAiPersona());
  const [personaSaved, setPersonaSaved] = useState(false);

  useEffect(() => {
    if (aiPersona) {
      setPersona(aiPersona);
    }
  }, [aiPersona]);

  // --- Admin Copilot state ---
  const [copilotDraft, setCopilotDraft] = useState('');
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [executedActionKeys, setExecutedActionKeys] = useState<Record<string, string>>({});
  const [executingActionKeys, setExecutingActionKeys] = useState<Record<string, boolean>>({});
  const [copilotMessages, setCopilotMessages] = useState<AiChatMessage[]>([
    {
      id: 'admin_welcome',
      role: 'assistant',
      text: `Chào chủ studio! Mình là ${(aiPersona ?? loadAiPersona()).assistantName} — đã kết nối trực tiếp dữ liệu đơn chụp, doanh thu, khuyến mãi và Hộp thư Chat của Nostaldern. Bạn có thể yêu cầu mình phân tích, duyệt cọc đơn, tạo mã ưu đãi hoặc trả lời khách ngay tại đây.`,
      createdAtIso: new Date().toISOString(),
    },
  ]);
  const copilotListRef = useRef<HTMLDivElement | null>(null);

  // --- AI Photo Retouch Lab state ---
  const [sourcePhotoUrl, setSourcePhotoUrl] = useState<string | null>(null);
  const [sourcePhotoName, setSourcePhotoName] = useState<string>('nostaldern-photo.jpg');
  const [sourceAiPayload, setSourceAiPayload] = useState<{
    base64: string;
    mimeType: 'image/jpeg';
  } | null>(null);
  const [retouchPrompt, setRetouchPrompt] = useState(RETOUCH_PRESETS[0].prompt);
  const [retouchLoading, setRetouchLoading] = useState(false);
  const [retouchError, setRetouchError] = useState<string | null>(null);
  const [retouchResult, setRetouchResult] = useState<AiRetouchResult | null>(null);
  const [adjustments, setAdjustments] = useState<RetouchAdjustments>(DEFAULT_RETOUCH_ADJUSTMENTS);
  const [splitPercent, setSplitPercent] = useState<number>(50);
  const [copiedTips, setCopiedTips] = useState(false);

  const loadedImgRef = useRef<HTMLImageElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourcePhotoUrlRef = useRef<string | null>(null);
  sourcePhotoUrlRef.current = sourcePhotoUrl;

  useEffect(() => {
    return () => {
      const url = sourcePhotoUrlRef.current;
      if (url && url.startsWith('blob:')) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  useEffect(() => {
    const el = copilotListRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [copilotMessages.length, copilotLoading]);

  // Re-render retouched canvas whenever image, adjustments, or active subTab changes
  useEffect(() => {
    if (subTab !== 'retouch') return;
    const img = loadedImgRef.current;
    const canvas = previewCanvasRef.current;
    if (!img || !canvas || !sourcePhotoUrl) return;
    renderRetouchedImageToCanvas(img, canvas, adjustments, 1280);
  }, [sourcePhotoUrl, adjustments, subTab]);

  const adminContext = useMemo(() => {
    const activeBookings = bookings.filter((b) => b.status !== 'cancelled');
    const pendingBookings = activeBookings.filter((b) => b.status === 'pending');
    const totalRevenue = activeBookings.reduce((sum, b) => sum + b.totalAmount, 0);
    const totalPaid = activeBookings.reduce((sum, b) => sum + b.paidAmount, 0);
    return {
      todayIso: getTodayVnIso(),
      brandName,
      metrics: {
        totalBookings: activeBookings.length,
        cancelledBookingsCount: bookings.length - activeBookings.length,
        pendingDepositCount: pendingBookings.length,
        totalRevenueVnd: totalRevenue,
        totalPaidVnd: totalPaid,
        openChatsCount: chatThreads.filter((t) => t.status === 'open').length,
        unreadChatsCount: chatThreads.filter((t) => t.unreadByAdmin > 0).length,
      },
      recentBookings: bookings.slice(0, 15).map((b) => ({
        bookingCode: b.bookingCode,
        customerName: b.customerName,
        customerPhone: b.customerPhone,
        packageName: b.packageName,
        date: b.date,
        slotLabel: b.slotLabel,
        totalAmount: b.totalAmount,
        depositAmount: b.depositAmount,
        paidAmount: b.paidAmount,
        status: b.status,
      })),
      chatThreads: chatThreads.slice(0, 12).map((t) => ({
        threadId: t.threadId,
        customerName: t.customerName,
        bookingCode: t.bookingCode,
        lastMessage: t.lastMessage,
        unreadByAdmin: t.unreadByAdmin,
        status: t.status,
      })),
      packages: packages.map((p) => ({ id: p.id, name: p.name, price: p.price })),
      customPromos: customPromos.map((c) => ({
        code: c.code,
        label: c.label,
        enabled: c.enabled,
        discountType: c.discountType,
        discountValue: c.discountValue,
      })),
      activeSeasonsCount: campaigns.filter((c) => c.enabled).length,
    };
  }, [bookings, brandName, campaigns, chatThreads, customPromos, packages]);

  const executeAdminActions = async (actions: AiAgentAction[]): Promise<string[]> => {
    const logs: string[] = [];
    for (const action of actions) {
      if (action.type === 'switch_admin_tab') {
        onSwitchTab(action.tabId);
        logs.push(action.label);
      } else if (action.type === 'approve_booking_deposit') {
        const target = bookings.find(
          (b) => b.bookingCode.toUpperCase() === action.bookingCode.toUpperCase(),
        );
        if (target) {
          onUpdateBooking({
            ...target,
            status: 'deposited',
            paidAmount: Math.max(target.paidAmount, target.depositAmount),
            bankRef: target.bankRef || 'AI-ADMIN-APPROVED',
            confirmedAtIso: new Date().toISOString(),
          });
          logs.push(`Đã duyệt cọc đơn ${target.bookingCode}`);
        } else {
          logs.push(`Không tìm thấy đơn ${action.bookingCode}`);
        }
      } else if (action.type === 'update_booking_status') {
        const target = bookings.find(
          (b) => b.bookingCode.toUpperCase() === action.bookingCode.toUpperCase(),
        );
        if (target) {
          onUpdateBooking({ ...target, status: action.status });
          logs.push(`Đã chuyển đơn ${target.bookingCode} sang ${action.status}`);
        } else {
          logs.push(`Không tìm thấy đơn ${action.bookingCode}`);
        }
      } else if (action.type === 'create_custom_promo') {
        onUpsertPromo({
          id: `promo_${Date.now()}`,
          code: action.code,
          label: action.promoLabel,
          discountType: action.discountType,
          discountValue: action.discountValue,
          minOrder: action.minOrder,
          enabled: true,
        });
        logs.push(`Đã tạo mã ${action.code}`);
      } else if (action.type === 'draft_or_send_chat_reply') {
        const thread = chatThreads.find((t) => t.threadId === action.threadId);
        if (thread && action.autoSend) {
          await sendChatMessage({
            thread,
            sender: 'admin',
            senderName: `${brandName} Studio`,
            text: action.message,
          });
          logs.push(`Đã gửi tin tới ${thread.customerName}`);
        } else if (thread) {
          onSwitchTab('chat');
          logs.push(`Đã mở Hộp thư Chat cho ${thread.customerName}`);
        }
      } else if (action.type === 'update_ai_persona') {
        const nextPersona: AiPersonaConfig = {
          ...persona,
          customInstructions: action.instructions,
        };
        setPersona(nextPersona);
        saveAiPersona(nextPersona);
        onUpdateAiPersona?.(nextPersona);
        logs.push('Đã lưu quy tắc mới cho Trợ lý AI');
      }
    }
    return logs;
  };

  const handleCopilotSend = async (e?: FormEvent, overrideText?: string) => {
    if (e) e.preventDefault();
    const text = (overrideText ?? copilotDraft).trim();
    if (!text || copilotLoading) return;

    const userMsg: AiChatMessage = {
      id: `au_${Date.now()}`,
      role: 'user',
      text,
      createdAtIso: new Date().toISOString(),
    };
    const nextHistory = [...copilotMessages, userMsg];
    setCopilotMessages(nextHistory);
    if (overrideText === undefined) setCopilotDraft('');
    setCopilotLoading(true);

    try {
      const result = await sendAiAgentMessage({
        scope: 'admin',
        messages: nextHistory
          .filter((m) => m.id !== 'admin_welcome' && !m.isError)
          .map((m) => ({ role: m.role, text: m.text })),
        studioContext: adminContext,
        persona,
      });

      // Security: Only auto-execute harmless navigation (`switch_admin_tab`).
      // Mutating actions require explicit Admin click confirmation to prevent indirect prompt injection.
      const navOnly = result.actions.filter((a) => a.type === 'switch_admin_tab');
      if (navOnly.length > 0) {
        await executeAdminActions(navOnly);
      }

      setCopilotMessages((prev) => [
        ...prev,
        {
          id: `aa_${Date.now()}`,
          role: 'assistant',
          text: result.reply,
          actions: result.actions,
          createdAtIso: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      setCopilotMessages((prev) => [
        ...prev,
        {
          id: `aerr_${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Không thể gọi Trợ lý AI Quản trị.',
          isError: true,
          createdAtIso: new Date().toISOString(),
        },
      ]);
    } finally {
      setCopilotLoading(false);
    }
  };

  const handleConfirmAdminAction = async (actionKey: string, action: AiAgentAction) => {
    if (executedActionKeys[actionKey] || executingActionKeys[actionKey]) return;
    setExecutingActionKeys((prev) => ({ ...prev, [actionKey]: true }));
    try {
      const logs = await executeAdminActions([action]);
      const resultLog = logs.join(' · ') || `Đã thực thi: ${action.label}`;
      setExecutedActionKeys((prev) => ({ ...prev, [actionKey]: resultLog }));
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Thực thi thất bại';
      setExecutedActionKeys((prev) => ({ ...prev, [actionKey]: `Lỗi: ${errMsg}` }));
    } finally {
      setExecutingActionKeys((prev) => {
        const next = { ...prev };
        delete next[actionKey];
        return next;
      });
    }
  };

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRetouchError(null);
    setRetouchResult(null);
    setAdjustments(DEFAULT_RETOUCH_ADJUSTMENTS);
    setSourcePhotoName(file.name.replace(/\.[^.]+$/, '') + '_nostaldern_ai.jpg');

    try {
      const prepared = await preparePhotoForAiAnalysis(file, 1024);
      setSourceAiPayload({ base64: prepared.base64, mimeType: prepared.mimeType });

      // Load full-resolution source image for crisp export
      const fullUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        loadedImgRef.current = img;
        setSourcePhotoUrl((prev) => {
          if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
          return fullUrl;
        });
      };
      img.onerror = () => {
        URL.revokeObjectURL(fullUrl);
        setRetouchError('Không đọc được ảnh gốc. Hãy thử tệp JPG hoặc PNG khác.');
      };
      img.src = fullUrl;
    } catch (err) {
      setRetouchError(err instanceof Error ? err.message : 'Lỗi đọc tệp ảnh.');
    }
  };

  const handleRunAiRetouch = async (overridePrompt?: string) => {
    if (!sourceAiPayload) {
      setRetouchError('Vui lòng tải lên 1 ảnh trước khi nhờ AI phân tích và chỉnh màu.');
      return;
    }
    const promptToUse = (overridePrompt ?? retouchPrompt).trim();
    if (!promptToUse) return;
    if (overridePrompt !== undefined) setRetouchPrompt(overridePrompt);

    setRetouchLoading(true);
    setRetouchError(null);
    try {
      const result = await analyzePhotoWithAi({
        imageBase64: sourceAiPayload.base64,
        mimeType: sourceAiPayload.mimeType,
        instruction: promptToUse,
      });
      setRetouchResult(result);
      setAdjustments(result.adjustments);
    } catch (err) {
      setRetouchError(err instanceof Error ? err.message : 'Không thể phân tích ảnh bằng AI.');
    } finally {
      setRetouchLoading(false);
    }
  };

  const handleDownloadRetouched = () => {
    const img = loadedImgRef.current;
    if (!img) return;
    const exportCanvas = document.createElement('canvas');
    renderRetouchedImageToCanvas(img, exportCanvas, adjustments, 3000);
    const dataUrl = exportCanvas.toDataURL('image/jpeg', 0.94);
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = sourcePhotoName;
    link.click();
  };

  const handleCopyLightroomTips = async () => {
    if (!retouchResult) return;
    const text = [
      `[${retouchResult.title}]`,
      retouchResult.diagnosis,
      '',
      'Công thức Lightroom / Camera Raw:',
      ...retouchResult.lightroomTips.map((t, i) => `${i + 1}. ${t}`),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTips(true);
      window.setTimeout(() => setCopiedTips(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSavePersona = (e: FormEvent) => {
    e.preventDefault();
    const cleaned: AiPersonaConfig = {
      assistantName: persona.assistantName.trim() || DEFAULT_AI_PERSONA.assistantName,
      customInstructions: persona.customInstructions,
      autoReplyInLiveChat: persona.autoReplyInLiveChat,
    };
    setPersona(cleaned);
    saveAiPersona(cleaned);
    onUpdateAiPersona?.(cleaned);
    setPersonaSaved(true);
    window.setTimeout(() => setPersonaSaved(false), 2000);
  };

  return (
    <div className="space-y-5">
      {/* Header & Sub-tab Switcher */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-hairline bg-surface p-5 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-base font-bold text-ink">Trung tâm Trợ lý AI &amp; Chỉnh ảnh Studio</h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            {bookings.length} đơn chụp · {formatVnd(adminContext.metrics.totalPaidVnd)} đã thu cọc ·{' '}
            {adminContext.metrics.unreadChatsCount} tin nhắn khách chưa đọc
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-canvas p-1">
          <button
            type="button"
            onClick={() => setSubTab('copilot')}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              subTab === 'copilot'
                ? 'bg-season text-[var(--accent-on)]'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <Bot className="h-3.5 w-3.5" />
            AI Quản lý Studio
          </button>
          <button
            type="button"
            onClick={() => setSubTab('retouch')}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              subTab === 'retouch'
                ? 'bg-season text-[var(--accent-on)]'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            AI Chỉnh ảnh Studio
          </button>
          <button
            type="button"
            onClick={() => setSubTab('persona')}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              subTab === 'persona'
                ? 'bg-season text-[var(--accent-on)]'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Luật riêng của AI
          </button>
        </div>
      </div>

      {/* SUB-TAB 1: ADMIN COPILOT */}
      {subTab === 'copilot' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="flex h-[560px] flex-col overflow-hidden rounded-2xl border border-hairline bg-surface lg:col-span-8">
            <div ref={copilotListRef} className="flex-1 space-y-3 overflow-y-auto p-5">
              {copilotMessages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                        isUser
                          ? 'bg-season text-[var(--accent-on)]'
                          : msg.isError
                            ? 'border border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200'
                            : 'border border-hairline bg-canvas text-ink'
                      }`}
                    >
                      {msg.text}
                    </div>
                    {msg.actions && msg.actions.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {msg.actions.map((act, idx) => {
                          const actionKey = `${msg.id}_a_${idx}`;
                          const executedLog = executedActionKeys[actionKey];
                          const isExecuting = Boolean(executingActionKeys[actionKey]);
                          if (act.type === 'switch_admin_tab') {
                            return (
                              <span
                                key={actionKey}
                                className="inline-flex items-center gap-1 font-mono-num text-xs font-semibold text-season"
                              >
                                <ArrowUpRight className="h-3.5 w-3.5" />
                                {act.label}
                              </span>
                            );
                          }
                          if (executedLog) {
                            return (
                              <span
                                key={actionKey}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-900 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                              >
                                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                                {executedLog}
                              </span>
                            );
                          }
                          return (
                            <button
                              key={actionKey}
                              type="button"
                              disabled={isExecuting}
                              onClick={() => void handleConfirmAdminAction(actionKey, act)}
                              className="inline-flex items-center gap-1 rounded-lg border border-season/40 bg-season-soft px-2.5 py-1 text-xs font-semibold text-ink hover:border-season disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5 text-season" />
                              {isExecuting ? 'Đang thực thi...' : `Xác nhận: ${act.label}`}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              {copilotLoading && (
                <div className="inline-block rounded-2xl border border-hairline bg-canvas px-4 py-2.5 text-xs text-ink-muted">
                  AI đang phân tích dữ liệu quản trị &amp; thực thi lệnh...
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => void handleCopilotSend(e)}
              className="flex items-center gap-2 border-t border-hairline bg-canvas px-4 py-3"
            >
              <input
                type="text"
                value={copilotDraft}
                onChange={(e) => setCopilotDraft(e.target.value)}
                placeholder="Ra lệnh cho AI: duyệt cọc đơn..., tạo mã giảm giá..., tóm tắt doanh thu..."
                className="h-10 flex-1 rounded-xl border border-hairline bg-surface px-3.5 text-sm text-ink focus:border-season focus:outline-none"
              />
              <button
                type="submit"
                disabled={!copilotDraft.trim() || copilotLoading}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-4 text-xs font-semibold text-[var(--accent-on)] transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                Gửi lệnh
              </button>
            </form>
          </div>

          <div className="space-y-4 lg:col-span-4">
            <div className="rounded-2xl border border-hairline bg-surface p-5">
              <h3 className="text-sm font-semibold text-ink">Lệnh quản lý nhanh</h3>
              <p className="mt-1 text-xs text-ink-muted">
                AI có thể tự thao tác trực tiếp lên đơn chụp, mã ưu đãi và Hộp thư Chat.
              </p>
              <div className="mt-3 space-y-2">
                {ADMIN_QUICK_COMMANDS.map((cmd) => (
                  <button
                    key={cmd}
                    type="button"
                    disabled={copilotLoading}
                    onClick={() => void handleCopilotSend(undefined, cmd)}
                    className="w-full rounded-xl border border-hairline bg-canvas px-3 py-2.5 text-left text-xs font-medium text-ink transition-colors hover:border-season hover:text-season disabled:opacity-50"
                  >
                    {cmd}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-hairline bg-surface p-5 text-xs leading-relaxed text-ink-secondary">
              <p className="font-semibold text-ink">Quyền tự do của AI trong Admin</p>
              <ul className="mt-2 space-y-1.5">
                <li>· Duyệt cọc &amp; khóa lịch đơn hàng theo mã đơn</li>
                <li>· Chuyển trạng thái đơn (Đã chụp / Retouch / Đã giao)</li>
                <li>· Tạo mã khuyến mãi mới áp dụng ngay lên web khách</li>
                <li>· Đọc &amp; gửi tin nhắn trả lời khách trong Hộp thư Chat</li>
                <li>· Phân tích &amp; chỉnh màu ảnh trực tiếp ở tab AI Chỉnh ảnh</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: AI PHOTO RETOUCH LAB */}
      {subTab === 'retouch' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Photo Upload + Before/After Split Viewport */}
          <div className="space-y-4 lg:col-span-7">
            <div className="rounded-2xl border border-hairline bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-ink">
                    Phòng chỉnh ảnh AI (Giữ nguyên khuôn mặt thật)
                  </h3>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    AI phân tích ánh sáng, da &amp; màu sắc rồi áp dụng trực tiếp độ phân giải gốc.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-strong bg-canvas px-3.5 py-2 text-xs font-semibold text-ink hover:bg-subtle">
                    <Upload className="h-3.5 w-3.5" />
                    Tải ảnh lên
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => void handlePhotoUpload(e)}
                      className="hidden"
                    />
                  </label>
                  {sourcePhotoUrl && (
                    <button
                      type="button"
                      onClick={handleDownloadRetouched}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-season px-3.5 py-2 text-xs font-semibold text-[var(--accent-on)] hover:opacity-90"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Tải ảnh đã chỉnh (.JPG)
                    </button>
                  )}
                </div>
              </div>

              {/* Viewport */}
              <div className="mt-4">
                {!sourcePhotoUrl ? (
                  <label className="flex min-h-[340px] cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-strong bg-canvas p-8 text-center transition-colors hover:bg-subtle/60">
                    <Upload className="h-8 w-8 text-ink-muted" />
                    <p className="mt-3 text-sm font-semibold text-ink">
                      Chọn ảnh JPG / PNG để AI phân tích &amp; chỉnh màu
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-ink-muted">
                      Phù hợp cứu sáng ảnh chụp đêm, kéo tone film Nhật, kỷ yếu hoặc chỉnh da tự
                      nhiên rồi xuất file JPG chất lượng cao.
                    </p>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => void handlePhotoUpload(e)}
                      className="hidden"
                    />
                  </label>
                ) : (
                  <div className="space-y-3">
                    <div className="relative overflow-hidden rounded-xl border border-hairline bg-black">
                      {/* Base layer: AI Retouched Canvas */}
                      <canvas
                        ref={previewCanvasRef}
                        className="block max-h-[460px] w-full object-contain"
                      />
                      {/* Top clipped layer: Original Before photo */}
                      <img
                        src={sourcePhotoUrl}
                        alt="Ảnh gốc trước khi chỉnh"
                        style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
                        className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                      />
                      {/* Divider line */}
                      <div
                        style={{ left: `${splitPercent}%` }}
                        className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/90 shadow"
                      />
                      <span className="pointer-events-none absolute top-3 left-3 rounded bg-black/65 px-2 py-0.5 font-mono-num text-[11px] font-semibold text-white">
                        Gốc (Before)
                      </span>
                      <span className="pointer-events-none absolute top-3 right-3 rounded bg-black/65 px-2 py-0.5 font-mono-num text-[11px] font-semibold text-white">
                        AI Retouch (After)
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="font-mono-num text-[11px] text-ink-muted">Gốc</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={splitPercent}
                        onChange={(e) => setSplitPercent(Number(e.target.value))}
                        aria-label="Thanh trượt so sánh trước và sau"
                        className="flex-1 accent-[var(--accent-season)]"
                      />
                      <span className="font-mono-num text-[11px] text-ink-muted">Sau chỉnh</span>
                    </div>
                  </div>
                )}
              </div>

              {/* AI Diagnosis & Lightroom Recipe */}
              {retouchResult && (
                <div className="mt-4 rounded-xl border border-hairline bg-canvas p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-ink">{retouchResult.title}</p>
                      <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                        {retouchResult.diagnosis}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyLightroomTips()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:bg-subtle"
                    >
                      {copiedTips ? <Check className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedTips ? 'Đã chép' : 'Chép công thức'}
                    </button>
                  </div>
                  {retouchResult.lightroomTips.length > 0 && (
                    <ul className="mt-3 space-y-1 border-t border-hairline pt-2.5 font-mono-num text-[11px] text-ink-secondary">
                      {retouchResult.lightroomTips.map((tip, i) => (
                        <li key={i}>
                          {i + 1}. {tip}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right: AI Style Prompt + Manual Sliders */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-hairline bg-surface p-5">
              <h3 className="text-sm font-semibold text-ink">1. Yêu cầu AI phân tích &amp; kéo màu</h3>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {RETOUCH_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={retouchLoading}
                    onClick={() => void handleRunAiRetouch(preset.prompt)}
                    className="rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-season hover:text-season disabled:opacity-50"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={3}
                value={retouchPrompt}
                onChange={(e) => setRetouchPrompt(e.target.value)}
                placeholder="Mô tả phong cách bạn muốn (VD: cứu ảnh ngược sáng, làm da sáng hồng, tone film xanh dịu)..."
                className="mt-3 w-full rounded-xl border border-hairline bg-canvas p-3 text-xs leading-relaxed text-ink focus:border-season focus:outline-none"
              />

              {retouchError && (
                <p role="alert" className="mt-2 text-xs font-medium text-amber-800 dark:text-amber-300">
                  {retouchError}
                </p>
              )}

              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  disabled={!sourceAiPayload || retouchLoading}
                  onClick={() => void handleRunAiRetouch()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-season px-4 py-2.5 text-xs font-semibold text-[var(--accent-on)] transition-opacity hover:opacity-90 disabled:opacity-45"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {retouchLoading ? 'AI đang phân tích ảnh...' : 'AI Tự động chỉnh màu'}
                </button>
                <button
                  type="button"
                  onClick={() => setAdjustments(DEFAULT_RETOUCH_ADJUSTMENTS)}
                  title="Đặt lại về ảnh gốc"
                  className="inline-flex items-center gap-1 rounded-xl border border-hairline bg-canvas px-3 py-2.5 text-xs font-medium text-ink hover:bg-subtle"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Gốc
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-hairline bg-surface p-5">
              <h3 className="text-sm font-semibold text-ink">2. Tinh chỉnh thủ công trực tiếp</h3>
              <div className="mt-3 space-y-2.5">
                {SLIDER_META.map((item) => (
                  <div key={item.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-ink-secondary">{item.label}</span>
                      <span className="font-mono-num font-bold text-ink">
                        {adjustments[item.key] > 0 ? `+${adjustments[item.key]}` : adjustments[item.key]}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={item.min}
                      max={item.max}
                      value={adjustments[item.key]}
                      onChange={(e) =>
                        setAdjustments((prev) => ({
                          ...prev,
                          [item.key]: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-[var(--accent-season)]"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: CUSTOM AI PERSONA & RULES */}
      {subTab === 'persona' && (
        <form
          onSubmit={handleSavePersona}
          className="max-w-3xl space-y-5 rounded-2xl border border-hairline bg-surface p-6"
        >
          <div>
            <h3 className="text-base font-bold text-ink">Huấn luyện luật riêng cho Trợ lý AI</h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
              Mọi thay đổi ở đây sẽ áp dụng đồng thời cho Trợ lý AI tiếp khách ngoài web và Trợ lý
              quản trị trong Admin (không cần sửa code).
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink">Tên hiển thị của Trợ lý AI</label>
            <input
              type="text"
              value={persona.assistantName}
              onChange={(e) => setPersona((p) => ({ ...p, assistantName: e.target.value }))}
              className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-sm font-semibold text-ink"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink">
              Phong cách xưng hô, kiến thức bổ sung &amp; quy tắc ứng xử
            </label>
            <textarea
              rows={6}
              value={persona.customInstructions}
              onChange={(e) => setPersona((p) => ({ ...p, customInstructions: e.target.value }))}
              className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas p-3.5 text-xs leading-relaxed text-ink"
            />
          </div>

          <label className="flex items-start gap-2.5 rounded-xl border border-hairline bg-canvas p-3.5 text-xs text-ink">
            <input
              type="checkbox"
              checked={persona.autoReplyInLiveChat}
              onChange={(e) => setPersona((p) => ({ ...p, autoReplyInLiveChat: e.target.checked }))}
              className="mt-0.5 accent-[var(--accent-season)]"
            />
            <span>
              <strong>Bật nút hỏi nhanh AI ngay trong trang Chat trực tiếp:</strong> giúp khách nhận
              tư vấn tức thì trong lúc chờ chủ studio vào trả lời trực tiếp.
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-xl bg-season px-5 py-2.5 text-xs font-semibold text-[var(--accent-on)] hover:opacity-90"
            >
              {personaSaved ? <Check className="h-4 w-4" /> : null}
              {personaSaved
                ? isCloudSynced
                  ? 'Đã lưu & đồng bộ Cloud'
                  : 'Đã lưu quy tắc AI'
                : 'Lưu cấu hình Trợ lý AI'}
            </button>
            <button
              type="button"
              onClick={() => {
                setPersona(DEFAULT_AI_PERSONA);
                saveAiPersona(DEFAULT_AI_PERSONA);
                onUpdateAiPersona?.(DEFAULT_AI_PERSONA);
              }}
              className="rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-xs font-medium text-ink hover:bg-subtle"
            >
              Khôi phục mặc định
            </button>
            <span className="text-[11px] text-ink-muted">
              {isCloudSynced
                ? 'Tự đồng bộ lên mọi thiết bị khách hàng qua Firebase.'
                : 'Đăng nhập Google Admin để đồng bộ lên web online.'}
            </span>
          </div>
        </form>
      )}
    </div>
  );
}
