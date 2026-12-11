import { Attachment, ChatMessage, ModelOption, ProviderId } from '../types';

const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

const GROQ_API_KEY = (import.meta.env.VITE_GROQ_API_KEY ?? '').trim();
const OPENROUTER_API_KEY = (import.meta.env.VITE_OPENROUTER_API_KEY ?? '').trim();

export function getProviderStatus() {
  return {
    groq: Boolean(GROQ_API_KEY),
    openrouter: Boolean(OPENROUTER_API_KEY)
  };
}

export const PRESET_MODELS: ModelOption[] = [
  {
    id: 'openai/gpt-oss-120b',
    label: 'GPT OSS 120B',
    providerId: 'groq',
    providerName: 'Groq',
    tag: 'Pro'
  },
  {
    id: 'openai/gpt-oss-20b',
    label: 'GPT OSS 20B',
    providerId: 'groq',
    providerName: 'Groq',
    tag: 'Fast'
  },
  {
    id: 'qwen/qwen3.8-27b',
    label: 'Qwen 3.8 27B',
    providerId: 'groq',
    providerName: 'Groq'
  },
  {
    id: 'allam-2-7b',
    label: 'Allam 2 7B',
    providerId: 'groq',
    providerName: 'Groq'
  },
  {
    id: 'google/gemma-3-27b-it:free',
    label: 'Gemma 3 27B',
    providerId: 'openrouter',
    providerName: 'OpenRouter',
    tag: 'Vision',
    vision: true
  },
  {
    id: 'qwen/qwen2.5-vl-72b-instruct:free',
    label: 'Qwen 2.5 VL 72B',
    providerId: 'openrouter',
    providerName: 'OpenRouter',
    tag: 'Vision',
    vision: true
  }
];

export function isVisionModel(modelId: string, models?: ModelOption[]): boolean {
  const match = models?.find((m) => m.id === modelId);
  if (match && typeof match.vision === 'boolean') {
    return match.vision;
  }
  const lower = modelId.toLowerCase();
  return (
    lower.includes('llama-4-scout') ||
    lower.includes('llama-4-maverick') ||
    lower.includes('-vl') ||
    lower.includes('vision') ||
    lower.includes('gemma-3') ||
    lower.includes('pixtral') ||
    lower.includes('llava') ||
    lower.includes('gpt-4o') ||
    lower.includes('gemini')
  );
}

export function getDefaultVisionModel(models: ModelOption[]): ModelOption | null {
  const openRouterVision = models.find(
    (m) => m.providerId === 'openrouter' && m.vision
  );
  if (openRouterVision) return openRouterVision;

  const anyVision = models.find((m) => m.vision || isVisionModel(m.id, models));
  return anyVision ?? null;
}

function prettifyModelId(id: string): string {
  const withoutFree = id.replace(/:free$/i, '');
  const parts = withoutFree.split('/');
  const raw = parts.length > 1 ? parts[1] : withoutFree;
  return raw
    .replace(/-/g, ' ')
    .replace(/\b(gpt|oss|vl|it|ai)\b/gi, (m) => m.toUpperCase())
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

async function fetchGroqModels(): Promise<ModelOption[]> {
  if (!GROQ_API_KEY) return [];
  const res = await fetch(`${GROQ_BASE_URL}/models`, {
    headers: { Authorization: `Bearer ${GROQ_API_KEY}` }
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Groq ${res.status}: ${errText || res.statusText}`);
  }
  const json = await res.json();
  const data = Array.isArray(json?.data) ? json.data : [];

  return data
    .map((m: { id: string }) => m.id)
    .filter(
      (id: string) =>
        typeof id === 'string' &&
        !id.toLowerCase().includes('whisper') &&
        !id.toLowerCase().includes('tts') &&
        !id.toLowerCase().includes('guard') &&
        !id.toLowerCase().includes('orpheus')
    )
    .sort()
    .map((id: string) => {
      const preset = PRESET_MODELS.find(
        (p) => p.id === id && p.providerId === 'groq'
      );
      if (preset) return preset;
      const vision = isVisionModel(id);
      return {
        id,
        label: prettifyModelId(id),
        providerId: 'groq' as const,
        providerName: 'Groq',
        tag: vision ? 'Vision' : undefined,
        vision
      };
    });
}

interface OpenRouterRawModel {
  id: string;
  name?: string;
  pricing?: { prompt?: string; completion?: string };
  architecture?: {
    input_modalities?: string[];
    output_modalities?: string[];
  };
}

const EXCLUDED_MODEL_KEYWORDS = [
  'toolcall',
  'guard',
  'shield',
  'moderation',
  'embed',
  'rerank',
  'whisper',
  'tts',
  'orpheus',
  'lyria',
  'imagen',
  'flux'
];

function isSupportedChatModel(id: string, name = ''): boolean {
  const combined = `${id} ${name}`.toLowerCase();
  return !EXCLUDED_MODEL_KEYWORDS.some((kw) => combined.includes(kw));
}

function getProviderPopularityScore(id: string): number {
  const lower = id.toLowerCase();
  if (lower.startsWith('google/')) return 6;
  if (lower.startsWith('qwen/')) return 5;
  if (lower.startsWith('meta-llama/')) return 4;
  if (lower.startsWith('deepseek/')) return 3;
  if (lower.startsWith('mistralai/')) return 2;
  if (lower.startsWith('nvidia/') || lower.startsWith('openai/')) return 1;
  return 0;
}

async function fetchOpenRouterFreeModels(): Promise<ModelOption[]> {
  if (!OPENROUTER_API_KEY) return [];
  const res = await fetch(`${OPENROUTER_BASE_URL}/models`, {
    headers: {
      Authorization: `Bearer ${OPENROUTER_API_KEY}`
    }
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OpenRouter ${res.status}: ${errText || res.statusText}`);
  }
  const json = await res.json();
  const data: OpenRouterRawModel[] = Array.isArray(json?.data) ? json.data : [];

  const freeModels = data
    .filter((m) => {
      if (!m?.id || m.id === 'openrouter/auto') return false;
      if (!isSupportedChatModel(m.id, m.name)) return false;

      const outMods = m.architecture?.output_modalities;
      if (Array.isArray(outMods) && !outMods.includes('text')) return false;

      const isFreeId = m.id.endsWith(':free');
      const zeroCost =
        Number(m.pricing?.prompt) === 0 && Number(m.pricing?.completion) === 0;
      return isFreeId || zeroCost;
    })
    .map((m) => {
      const modalities = m.architecture?.input_modalities ?? [];
      const vision =
        modalities.includes('image') || isVisionModel(m.id);
      const cleanName = (m.name || prettifyModelId(m.id))
        .replace(/\s*\(free\)\s*$/i, '')
        .trim();
      return {
        id: m.id,
        label: cleanName,
        providerId: 'openrouter' as const,
        providerName: 'OpenRouter',
        tag: vision ? 'Vision' : 'Free',
        vision
      };
    });

  // Put Vision models and top families first
  freeModels.sort((a, b) => {
    if (Boolean(a.vision) !== Boolean(b.vision)) {
      return a.vision ? -1 : 1;
    }
    const scoreDiff =
      getProviderPopularityScore(b.id) - getProviderPopularityScore(a.id);
    if (scoreDiff !== 0) return scoreDiff;
    return a.label.localeCompare(b.label);
  });

  return freeModels;
}

export async function fetchAllModels(): Promise<{
  models: ModelOption[];
  errors: string[];
}> {
  const errors: string[] = [];
  const [groqResult, orResult] = await Promise.allSettled([
    fetchGroqModels(),
    fetchOpenRouterFreeModels()
  ]);

  const combined: ModelOption[] = [];
  if (groqResult.status === 'fulfilled') {
    combined.push(...groqResult.value);
  } else {
    errors.push(groqResult.reason?.message || 'Groq sync failed');
  }

  if (orResult.status === 'fulfilled') {
    combined.push(...orResult.value);
  } else {
    errors.push(orResult.reason?.message || 'OpenRouter sync failed');
  }

  return {
    models: combined.length > 0 ? combined : PRESET_MODELS,
    errors
  };
}

export function resolveProviderForModel(
  modelId: string,
  models: ModelOption[]
): ProviderId {
  const found = models.find((m) => m.id === modelId);
  if (found) return found.providerId;
  if (modelId.endsWith(':free')) return 'openrouter';
  return 'groq';
}

export async function processImageFile(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.84));
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

type OpenAIMessageContent =
  | string
  | Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string } }
    >;

function formatMessageForApi(
  msg: ChatMessage,
  modelSupportsVision: boolean,
  includeImagePayload: boolean
): {
  role: 'system' | 'user' | 'assistant';
  content: OpenAIMessageContent;
} {
  const attachments: Attachment[] = msg.attachments ?? [];
  const textFiles = attachments.filter((a) => a.type === 'text');
  const images = attachments.filter((a) => a.type === 'image' && a.data);

  let combinedText = msg.content || '';
  if (textFiles.length > 0) {
    const filesBlock = textFiles
      .map((f) => `\n\n--- File: ${f.name} ---\n${f.data}`)
      .join('');
    combinedText = `${combinedText}${filesBlock}`.trim();
  }

  if (
    modelSupportsVision &&
    includeImagePayload &&
    images.length > 0 &&
    msg.role === 'user'
  ) {
    const parts: Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string } }
    > = [
      {
        type: 'text',
        text: combinedText || 'Analyze the attached image.'
      }
    ];
    for (const img of images) {
      parts.push({ type: 'image_url', image_url: { url: img.data } });
    }
    return { role: msg.role, content: parts };
  }

  if (images.length > 0) {
    const imageNotes = images
      .map((img) => `[Attached image: ${img.name}]`)
      .join('\n');
    combinedText = combinedText
      ? `${combinedText}\n\n${imageNotes}`
      : imageNotes;
  }

  return { role: msg.role, content: combinedText || ' ' };
}

export interface StreamOptions {
  model: string;
  models: ModelOption[];
  systemPrompt: string;
  messages: ChatMessage[];
  temperature: number;
  signal: AbortSignal;
  onToken: (delta: string) => void;
}

const MAX_CONTEXT_MESSAGES = 30;
const MAX_IMAGE_TURNS = 2;

export async function streamChatCompletion({
  model,
  models,
  systemPrompt,
  messages,
  temperature,
  signal,
  onToken
}: StreamOptions): Promise<string> {
  const provider = resolveProviderForModel(model, models);
  const apiKey = provider === 'openrouter' ? OPENROUTER_API_KEY : GROQ_API_KEY;
  const baseUrl =
    provider === 'openrouter' ? OPENROUTER_BASE_URL : GROQ_BASE_URL;

  if (!apiKey) {
    throw new Error(`Missing API key for ${provider}.`);
  }

  const url = `${baseUrl}/chat/completions`;
  const supportsVision = isVisionModel(model, models);

  const apiMessages: Array<{
    role: 'system' | 'user' | 'assistant';
    content: OpenAIMessageContent;
  }> = [];

  if (systemPrompt.trim()) {
    apiMessages.push({ role: 'system', content: systemPrompt.trim() });
  }

  // Keep long chats fast & within context limits
  const recentMessages = messages
    .filter((m) => m.role !== 'system')
    .slice(-MAX_CONTEXT_MESSAGES);

  // Only include heavy base64 image payloads for the newest image turns
  const imageTurnIds = new Set(
    recentMessages
      .filter(
        (m) =>
          m.role === 'user' &&
          m.attachments?.some((a) => a.type === 'image' && a.data)
      )
      .slice(-MAX_IMAGE_TURNS)
      .map((m) => m.id)
  );

  for (const m of recentMessages) {
    apiMessages.push(
      formatMessageForApi(m, supportsVision, imageTurnIds.has(m.id))
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`
  };

  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = window.location.origin || 'https://lumen.app';
    headers['X-Title'] = 'Lumen';
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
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
    throw new Error(`${provider === 'openrouter' ? 'OpenRouter' : 'Groq'} ${res.status}: ${detail}`);
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('Streaming is not supported in this browser.');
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

export async function transcribeAudioWithGroq(audioBlob: Blob): Promise<string> {
  if (!GROQ_API_KEY) {
    throw new Error('Groq API key is missing for voice transcription.');
  }
  const url = `${GROQ_BASE_URL}/audio/transcriptions`;
  const formData = new FormData();
  const ext = audioBlob.type.includes('mp4') ? 'm4a' : 'webm';
  formData.append('file', audioBlob, `voice.${ext}`);
  formData.append('model', 'whisper-large-v3-turbo');

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${GROQ_API_KEY}`
    },
    body: formData
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Transcription error (${res.status}): ${text}`);
  }

  const json = await res.json();
  return typeof json?.text === 'string' ? json.text.trim() : '';
}
