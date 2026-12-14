export type AiScope = 'customer' | 'admin';

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAtIso: string;
  actions?: AiAgentAction[];
  isError?: boolean;
}

export type AiAgentAction =
  | {
      type: 'navigate_to_section';
      route: 'home' | 'gallery' | 'chat';
      sectionId?: 'top' | 'portfolio' | 'pricing' | 'booking';
      label: string;
    }
  | {
      type: 'prefill_booking';
      payload: BookingPrefillPayload;
      label: string;
    }
  | {
      type: 'calculate_quote';
      summary: string;
      label: string;
    }
  | {
      type: 'open_live_chat';
      summary?: string;
      label: string;
    }
  | {
      type: 'switch_admin_tab';
      tabId:
        | 'overview'
        | 'chat'
        | 'ai_studio'
        | 'photos'
        | 'promos'
        | 'pricing'
        | 'site'
        | 'seasons'
        | 'schedule'
        | 'kanban'
        | 'gallery_raw'
        | 'qr_bank';
      label: string;
    }
  | {
      type: 'approve_booking_deposit';
      bookingCode: string;
      label: string;
    }
  | {
      type: 'update_booking_status';
      bookingCode: string;
      status: 'pending' | 'deposited' | 'shot' | 'selecting' | 'retouching' | 'delivered';
      label: string;
    }
  | {
      type: 'create_custom_promo';
      code: string;
      promoLabel: string;
      discountType: 'percent' | 'fixed';
      discountValue: number;
      minOrder: number;
      label: string;
    }
  | {
      type: 'draft_or_send_chat_reply';
      threadId: string;
      message: string;
      autoSend: boolean;
      label: string;
    }
  | {
      type: 'update_ai_persona';
      instructions: string;
      label: string;
    };

export interface BookingPrefillPayload {
  requestId: string;
  packageId?: string;
  studentCount?: number;
  date?: string;
  slotId?: 'morning' | 'afternoon' | 'evening';
  location?: string;
  customerName?: string;
  customerPhone?: string;
  promoCode?: string;
  notes?: string;
}

export interface RetouchAdjustments {
  exposure: number; // -40 .. 40
  contrast: number; // -40 .. 40
  highlights: number; // -50 .. 50
  shadows: number; // -50 .. 50
  warmth: number; // -40 .. 40
  tint: number; // -30 .. 30
  saturation: number; // -40 .. 40
  vibrance: number; // -40 .. 40
  fade: number; // 0 .. 35
  vignette: number; // 0 .. 50
  skinSmooth: number; // 0 .. 40
}

export interface AiRetouchResult {
  title: string;
  diagnosis: string;
  adjustments: RetouchAdjustments;
  lightroomTips: string[];
}

export interface AiPersonaConfig {
  assistantName: string;
  customInstructions: string;
  autoReplyInLiveChat: boolean;
}

export const DEFAULT_RETOUCH_ADJUSTMENTS: RetouchAdjustments = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  warmth: 0,
  tint: 0,
  saturation: 0,
  vibrance: 0,
  fade: 0,
  vignette: 0,
  skinSmooth: 0,
};

export const DEFAULT_AI_PERSONA: AiPersonaConfig = {
  assistantName: 'Nosta',
  customInstructions:
    'Xưng "mình" hoặc "Nosta", gọi khách là "bạn". Trả lời tự nhiên, gần gũi với học sinh – sinh viên tại Châu Thành & Long Xuyên (An Giang), không dùng giọng văn máy móc. Ưu tiên giúp khách chọn gói tiết kiệm đúng nhu cầu và chủ động điền sẵn form đặt lịch khi khách cung cấp thông tin.',
  autoReplyInLiveChat: true,
};
