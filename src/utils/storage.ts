import { AppSettings, ChatSession } from '../types';

const SETTINGS_KEY = 'lumen_ai_settings_v2';
const CHATS_KEY = 'lumen_ai_chats_v1';
const ACTIVE_CHAT_KEY = 'lumen_ai_active_chat_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  defaultModel: 'openai/gpt-oss-120b',
  defaultSystemPrompt:
    'You are Lumen, a helpful, concise, and intelligent AI assistant.',
  temperature: 0.7,
  autoSpeak: false
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore quota errors for small settings
  }
}

export function loadChats(): ChatSession[] {
  try {
    const raw = localStorage.getItem(CHATS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveChats(chats: ChatSession[]): void {
  try {
    localStorage.setItem(CHATS_KEY, JSON.stringify(chats));
  } catch {
    // If localStorage quota is exceeded (e.g., many base64 photos), strip old image data URLs
    try {
      const trimmed = chats.map((chat, chatIdx) => ({
        ...chat,
        messages: chat.messages.map((msg, msgIdx) => {
          const isRecent =
            chatIdx === 0 && msgIdx >= chat.messages.length - 6;
          if (isRecent || !msg.attachments) return msg;
          return {
            ...msg,
            attachments: msg.attachments.map((att) =>
              att.type === 'image' ? { ...att, data: '' } : att
            )
          };
        })
      }));
      localStorage.setItem(CHATS_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore if still out of storage
    }
  }
}

export function loadActiveChatId(): string | null {
  return localStorage.getItem(ACTIVE_CHAT_KEY);
}

export function saveActiveChatId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(ACTIVE_CHAT_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_CHAT_KEY);
    }
  } catch {
    // ignore
  }
}
