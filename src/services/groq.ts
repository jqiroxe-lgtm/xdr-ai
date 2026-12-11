import { Attachment, ChatMessage, ModelOption } from '../types';

export const PRESET_GROQ_MODELS: ModelOption[] = [
  { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile' },
  { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant (Ultra rápido)' },
  {
    id: 'meta-llama/llama-4-scout-17b-16e-instruct',
    label: 'Llama 4 Scout 17B (Visión)',
    vision: true
  },
  {
    id: 'meta-llama/llama-4-maverick-17b-128e-instruct',
    label: 'Llama 4 Maverick 17B (Visión)',
    vision: true
  },
  { id: 'qwen/qwen3-32b', label: 'Qwen 3 32B' },
  { id: 'openai/gpt-oss-120b', label: 'GPT OSS 120B' }
];

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

export async function fetchAvailableModels(
  apiKey: string,
  baseUrl: string
): Promise<ModelOption[]> {
  const url = `${normalizeBaseUrl(baseUrl)}/models`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`
    }
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Error ${res.status}: ${errText || res.statusText}`);
  }
  const json = await res.json();
  const data = Array.isArray(json?.data) ? json.data : [];
  const fetched: ModelOption[] = data
    .map((m: { id: string }) => m.id)
    .filter(
      (id: string) =>
        typeof id === 'string' &&
        !id.toLowerCase().includes('whisper') &&
        !id.toLowerCase().includes('tts') &&
        !id.toLowerCase().includes('guard')
    )
    .sort()
    .map((id: string) => {
      const preset = PRESET_GROQ_MODELS.find((p) => p.id === id);
      return (
        preset || {
          id,
          label: id,
          vision: id.includes('llama-4') || id.includes('vision')
        }
      );
    });

  return fetched.length > 0 ? fetched : PRESET_GROQ_MODELS;
}

type OpenAIMessageContent =
  | string
  | Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string } }
    >;

function formatMessageForApi(msg: ChatMessage): {
  role: 'system' | 'user' | 'assistant';
  content: OpenAIMessageContent;
} {
  const attachments: Attachment[] = msg.attachments ?? [];
  const textFiles = attachments.filter((a) => a.type === 'text');
  const images = attachments.filter((a) => a.type === 'image');

  let combinedText = msg.content || '';
  if (textFiles.length > 0) {
    const filesBlock = textFiles
      .map((f) => `\n\n--- Archivo: ${f.name} ---\n${f.data}`)
      .join('');
    combinedText = `${combinedText}${filesBlock}`.trim();
  }

  if (images.length > 0 && msg.role === 'user') {
    const parts: Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string } }
    > = [];
    if (combinedText) {
      parts.push({ type: 'text', text: combinedText });
    }
    for (const img of images) {
      parts.push({ type: 'image_url', image_url: { url: img.data } });
    }
    return { role: msg.role, content: parts };
  }

  return { role: msg.role, content: combinedText };
}

export interface StreamOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  systemPrompt: string;
  messages: ChatMessage[];
  temperature: number;
  signal: AbortSignal;
  onToken: (delta: string) => void;
}

export async function streamChatCompletion({
  apiKey,
  baseUrl,
  model,
  systemPrompt,
  messages,
  temperature,
  signal,
  onToken
}: StreamOptions): Promise<string> {
  const url = `${normalizeBaseUrl(baseUrl)}/chat/completions`;
  const apiMessages: Array<{
    role: 'system' | 'user' | 'assistant';
    content: OpenAIMessageContent;
  }> = [];

  if (systemPrompt.trim()) {
    apiMessages.push({ role: 'system', content: systemPrompt.trim() });
  }

  for (const m of messages) {
    if (m.role === 'system') continue;
    apiMessages.push(formatMessageForApi(m));
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages: apiMessages,
      temperature,
      stream: true
    }),
    signal
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let detail = text || res.statusText;
    try {
      const parsed = JSON.parse(text);
      if (parsed?.error?.message) detail = parsed.error.message;
    } catch {
      // keep raw text
    }
    throw new Error(`API ${res.status}: ${detail}`);
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('El navegador no soporta streaming en esta respuesta.');
  }

  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return fullText;

      try {
        const parsed = JSON.parse(data);
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          fullText += delta;
          onToken(delta);
        }
      } catch {
        // ignore partial SSE JSON chunks
      }
    }
  }

  return fullText;
}

export async function transcribeAudioWithGroq(
  apiKey: string,
  baseUrl: string,
  audioBlob: Blob
): Promise<string> {
  const url = `${normalizeBaseUrl(baseUrl)}/audio/transcriptions`;
  const formData = new FormData();
  const ext = audioBlob.type.includes('mp4') ? 'm4a' : 'webm';
  formData.append('file', audioBlob, `voice.${ext}`);
  formData.append('model', 'whisper-large-v3-turbo');

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`
    },
    body: formData
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Error transcribiendo audio (${res.status}): ${text}`);
  }

  const json = await res.json();
  return typeof json?.text === 'string' ? json.text.trim() : '';
}
