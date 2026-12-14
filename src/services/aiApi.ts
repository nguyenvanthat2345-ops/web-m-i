import {
  AiAgentAction,
  AiPersonaConfig,
  AiRetouchResult,
  AiScope,
  DEFAULT_AI_PERSONA,
} from '../types/ai';
import { sanitizeAdjustments } from '../utils/photoRetouchCanvas';
import { auth } from './firebase';

const PERSONA_STORAGE_KEY = 'nostaldern_ai_persona_v1';

async function buildApiAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'NostaldernWeb',
  };
  try {
    const user = auth.currentUser;
    if (user) {
      const token = await user.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }
  } catch {
    // Public customer requests proceed without auth header
  }
  return headers;
}

export function loadAiPersona(): AiPersonaConfig {
  try {
    const raw = window.localStorage.getItem(PERSONA_STORAGE_KEY);
    if (!raw) return DEFAULT_AI_PERSONA;
    const parsed = JSON.parse(raw) as Partial<AiPersonaConfig>;
    const rawName = typeof parsed.assistantName === 'string' ? parsed.assistantName.trim() : '';
    const migratedName =
      !rawName || rawName === 'Trợ lý Nostaldern'
        ? DEFAULT_AI_PERSONA.assistantName
        : rawName.slice(0, 60);
    return {
      assistantName: migratedName,
      customInstructions:
        typeof parsed.customInstructions === 'string'
          ? parsed.customInstructions.slice(0, 2000)
          : DEFAULT_AI_PERSONA.customInstructions,
      autoReplyInLiveChat:
        typeof parsed.autoReplyInLiveChat === 'boolean'
          ? parsed.autoReplyInLiveChat
          : DEFAULT_AI_PERSONA.autoReplyInLiveChat,
    };
  } catch {
    return DEFAULT_AI_PERSONA;
  }
}

export function saveAiPersona(config: AiPersonaConfig): void {
  try {
    window.localStorage.setItem(PERSONA_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota issues
  }
}

export interface AiAgentTurnPayload {
  scope: AiScope;
  messages: { role: 'user' | 'assistant'; text: string }[];
  studioContext: Record<string, unknown>;
  persona?: AiPersonaConfig;
}

export interface AiAgentResponse {
  reply: string;
  actions: AiAgentAction[];
}

export async function sendAiAgentMessage(payload: AiAgentTurnPayload): Promise<AiAgentResponse> {
  const headers = await buildApiAuthHeaders();
  const response = await fetch('/api/ai/agent', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as {
    reply?: string;
    actions?: AiAgentAction[];
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || `Không thể kết nối Trợ lý AI (HTTP ${response.status}).`);
  }

  return {
    reply: (data.reply || '').trim() || 'Mình đã xử lý yêu cầu của bạn.',
    actions: Array.isArray(data.actions) ? data.actions : [],
  };
}

export async function analyzePhotoWithAi(params: {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  instruction: string;
}): Promise<AiRetouchResult> {
  const headers = await buildApiAuthHeaders();
  const response = await fetch('/api/ai/retouch', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });

  const data = (await response.json().catch(() => ({}))) as Partial<AiRetouchResult> & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || `Không thể phân tích ảnh bằng AI (HTTP ${response.status}).`);
  }

  return {
    title: data.title || 'Công thức chỉnh màu Nostaldern AI',
    diagnosis: data.diagnosis || 'Đã phân tích ánh sáng và cân bằng màu tự nhiên cho ảnh.',
    adjustments: sanitizeAdjustments(data.adjustments || {}),
    lightroomTips: Array.isArray(data.lightroomTips) ? data.lightroomTips.slice(0, 6) : [],
  };
}

export async function requestAiChatReplySuggestion(params: {
  customerName: string;
  bookingCode?: string;
  conversation: { sender: 'customer' | 'admin'; text: string }[];
  studioContext: Record<string, unknown>;
  persona?: AiPersonaConfig;
}): Promise<string> {
  const headers = await buildApiAuthHeaders();
  const response = await fetch('/api/ai/suggest-reply', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });

  const data = (await response.json().catch(() => ({}))) as {
    reply?: string;
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || `Không thể tạo gợi ý trả lời (HTTP ${response.status}).`);
  }

  return (data.reply || '').trim();
}
