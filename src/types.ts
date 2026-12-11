export type Role = 'system' | 'user' | 'assistant';

export interface Attachment {
  id: string;
  name: string;
  type: 'image' | 'text';
  mimeType: string;
  /** Data URL for images, or raw text content for text/code files */
  data: string;
  size: number;
}

export interface ChatMessage {
  id: string;
  role: Role;
  content: string;
  attachments?: Attachment[];
  createdAt: number;
  model?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  systemPrompt: string;
  model: string;
  messages: ChatMessage[];
  updatedAt: number;
}

export interface AppSettings {
  apiKey: string;
  baseUrl: string;
  defaultModel: string;
  defaultSystemPrompt: string;
  temperature: number;
  autoSpeak: boolean;
}

export interface ModelOption {
  id: string;
  label: string;
  vision?: boolean;
}
