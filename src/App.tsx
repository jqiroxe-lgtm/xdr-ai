import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  Check,
  ChevronRight,
  Cpu,
  Database,
  FileText,
  Menu,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
  Zap
} from 'lucide-react';
import { LumenOrb } from './components/LumenOrb';
import { MarkdownText } from './components/MarkdownText';
import { ModelSelector } from './components/ModelSelector';
import {
  fetchAllModels,
  getDefaultVisionModel,
  getProviderStatus,
  isVisionModel,
  PRESET_MODELS,
  processImageFile,
  streamChatCompletion,
  transcribeAudioWithGroq
} from './services/groq';
import {
  AppSettings,
  Attachment,
  ChatMessage,
  ChatSession,
  ModelOption
} from './types';
import {
  loadActiveChatId,
  loadChats,
  loadSettings,
  saveActiveChatId,
  saveChats,
  saveSettings
} from './utils/storage';

function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function pickFallbackModel(list: ModelOption[]): string {
  if (list.length === 0) return 'openai/gpt-oss-120b';
  const preferred = [
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'qwen/qwen3.8-27b',
    'llama-3.3-70b-versatile',
    'google/gemma-3-27b-it:free'
  ];
  for (const id of preferred) {
    if (list.some((m) => m.id === id)) return id;
  }
  return list[0].id;
}

function createNewChat(settings: AppSettings): ChatSession {
  return {
    id: uid(),
    title: 'New chat',
    systemPrompt: settings.defaultSystemPrompt,
    model: settings.defaultModel,
    messages: [],
    updatedAt: Date.now()
  };
}

const PROMPT_PRESETS = [
  {
    label: 'Balanced',
    prompt: 'You are Lumen, a helpful, concise, and intelligent AI assistant.'
  },
  {
    label: 'Concise',
    prompt:
      'You are Lumen. Give ultra-concise, direct answers with zero fluff.'
  },
  {
    label: 'Coder',
    prompt:
      'You are Lumen, a senior software engineer. Provide clean, production-ready code and brief technical explanations.'
  },
  {
    label: 'Tutor',
    prompt:
      'You are Lumen, a patient tutor. Explain concepts clearly step-by-step using simple examples.'
  }
];

interface MessageBubbleProps {
  msg: ChatMessage;
  onSpeak: (text: string) => void;
}

const MessageBubble = memo(({ msg, onSpeak }: MessageBubbleProps) => {
  return (
    <div className={`msg-row ${msg.role}`}>
      <div className="msg-bubble">
        {msg.attachments && msg.attachments.length > 0 && (
          <div className="msg-attachments">
            {msg.attachments.map((att) =>
              att.type === 'image' ? (
                att.data ? (
                  <img
                    key={att.id}
                    src={att.data}
                    alt={att.name}
                    className="msg-image-thumb"
                    loading="lazy"
                  />
                ) : (
                  <div key={att.id} className="file-chip">
                    <FileText size={14} />
                    <span>{att.name} (archived)</span>
                  </div>
                )
              ) : (
                <div key={att.id} className="file-chip">
                  <FileText size={14} />
                  <span>{att.name}</span>
                </div>
              )
            )}
          </div>
        )}

        {msg.role === 'assistant' ? (
          msg.content ? (
            <MarkdownText text={msg.content} />
          ) : (
            <div className="typing-dots" aria-label="Thinking">
              <span />
              <span />
              <span />
            </div>
          )
        ) : (
          <span>{msg.content}</span>
        )}
      </div>

      {msg.role === 'assistant' && msg.content && (
        <div className="msg-actions">
          <button
            type="button"
            className="icon-btn-xs"
            onClick={() => onSpeak(msg.content)}
          >
            <Volume2 size={12} />
            <span>Listen</span>
          </button>
        </div>
      )}
    </div>
  );
});

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [chats, setChats] = useState<ChatSession[]>(() => {
    const stored = loadChats();
    return stored.length > 0 ? stored : [createNewChat(loadSettings())];
  });
  const [activeChatId, setActiveChatId] = useState<string>(() => {
    const storedId = loadActiveChatId();
    const storedChats = loadChats();
    if (storedId && storedChats.some((c) => c.id === storedId)) {
      return storedId;
    }
    return storedChats[0]?.id ?? '';
  });

  const [models, setModels] = useState<ModelOption[]>(PRESET_MODELS);
  const [loadingModels, setLoadingModels] = useState(false);

  const [input, setInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [banner, setBanner] = useState<{
    type: 'error' | 'info';
    text: string;
  } | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);

  const activeChat = chats.find((c) => c.id === activeChatId) ?? chats[0];

  useEffect(() => {
    if (!activeChatId && chats[0]) {
      setActiveChatId(chats[0].id);
    }
  }, [activeChatId, chats]);

  // Persist chats only when idle (never on every streaming token!)
  useEffect(() => {
    if (isStreaming) return;
    const timer = window.setTimeout(() => {
      saveChats(chats);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [chats, isStreaming]);

  useEffect(() => {
    saveActiveChatId(activeChat?.id ?? null);
  }, [activeChat?.id]);

  // Keep layout locked cleanly to iOS visualViewport when soft keyboard opens/closes
  useEffect(() => {
    const vv = window.visualViewport;
    let baselineHeight = vv ? vv.height : window.innerHeight;

    const syncViewport = () => {
      const currentHeight = vv ? vv.height : window.innerHeight;
      if (currentHeight > baselineHeight) {
        baselineHeight = currentHeight;
      }
      document.documentElement.style.setProperty(
        '--app-height',
        `${currentHeight}px`
      );
      const isKb = currentHeight < baselineHeight - 120;
      setKeyboardOpen(isKb);
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
      if (isKb && isNearBottomRef.current) {
        requestAnimationFrame(() => {
          const el = messagesScrollRef.current;
          if (el) el.scrollTop = el.scrollHeight;
        });
      }
    };

    const handleOrientation = () => {
      baselineHeight = window.visualViewport
        ? window.visualViewport.height
        : window.innerHeight;
      syncViewport();
    };

    syncViewport();
    vv?.addEventListener('resize', syncViewport);
    vv?.addEventListener('scroll', syncViewport);
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', handleOrientation);
    return () => {
      vv?.removeEventListener('resize', syncViewport);
      vv?.removeEventListener('scroll', syncViewport);
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', handleOrientation);
    };
  }, []);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 130)}px`;
  }, [input]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = messagesScrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  const handleScroll = () => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 110;
    isNearBottomRef.current = nearBottom;
    setShowScrollBottom(!nearBottom && el.scrollHeight > el.clientHeight + 200);
  };

  useEffect(() => {
    if (isNearBottomRef.current) {
      scrollToBottom(isStreaming ? 'auto' : 'smooth');
    }
  }, [
    activeChat?.messages.length,
    activeChat?.messages[activeChat.messages.length - 1]?.content,
    isStreaming,
    scrollToBottom
  ]);

  useEffect(() => {
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
    scrollToBottom('auto');
  }, [activeChatId, scrollToBottom]);

  const syncModelList = (
    list: ModelOption[],
    baseSettings: AppSettings = settings
  ) => {
    setModels(list);
    if (list.length === 0) return;

    const fallback = pickFallbackModel(list);
    if (!list.some((m) => m.id === baseSettings.defaultModel)) {
      const updated = { ...baseSettings, defaultModel: fallback };
      setSettings(updated);
      saveSettings(updated);
    }

    setChats((prev) =>
      prev.map((c) =>
        list.some((m) => m.id === c.model) ? c : { ...c, model: fallback }
      )
    );
  };

  const refreshModels = async (showBanner = true) => {
    setLoadingModels(true);
    try {
      const { models: list, errors } = await fetchAllModels();
      syncModelList(list);
      if (showBanner) {
        if (errors.length > 0 && list.length === 0) {
          setBanner({ type: 'error', text: errors.join(' | ') });
        } else {
          setBanner({
            type: 'info',
            text: `Synced ${list.length} models (Groq & OpenRouter).`
          });
        }
      }
    } catch (err) {
      if (showBanner) {
        setBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to load models.'
        });
      }
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    refreshModels(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateActiveChat = useCallback(
    (updater: (chat: ChatSession) => ChatSession) => {
      const targetId = activeChat?.id;
      if (!targetId) return;
      setChats((prev) =>
        prev.map((c) => (c.id === targetId ? updater(c) : c))
      );
    },
    [activeChat?.id]
  );

  const handleNewChat = () => {
    const next = createNewChat(settings);
    setChats((prev) => [next, ...prev]);
    setActiveChatId(next.id);
    setSidebarOpen(false);
    setBanner(null);
  };

  const handleDeleteChat = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setChats((prev) => {
      const filtered = prev.filter((c) => c.id !== id);
      if (filtered.length === 0) {
        const fresh = createNewChat(settings);
        setActiveChatId(fresh.id);
        return [fresh];
      }
      if (id === activeChat?.id) {
        setActiveChatId(filtered[0].id);
      }
      return filtered;
    });
  };

  const handleClearAllChats = () => {
    const fresh = createNewChat(settings);
    setChats([fresh]);
    setActiveChatId(fresh.id);
    setSettingsOpen(false);
    setBanner({ type: 'info', text: 'All conversations cleared.' });
  };

  const speakText = useCallback((text: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    window.speechSynthesis.speak(utterance);
  }, []);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const loaded: Attachment[] = [];
    let hasImage = false;

    for (const file of files) {
      if (file.type.startsWith('image/')) {
        hasImage = true;
        const compressedDataUrl = await processImageFile(file);
        loaded.push({
          id: uid(),
          name: file.name,
          type: 'image',
          mimeType: 'image/jpeg',
          data: compressedDataUrl,
          size: file.size
        });
      } else {
        const text = await file.text();
        loaded.push({
          id: uid(),
          name: file.name,
          type: 'text',
          mimeType: file.type || 'text/plain',
          data: text.slice(0, 30000),
          size: file.size
        });
      }
    }

    if (hasImage && activeChat && !isVisionModel(activeChat.model, models)) {
      const visionOption = getDefaultVisionModel(models);
      if (visionOption) {
        updateActiveChat((c) => ({ ...c, model: visionOption.id }));
        setBanner({
          type: 'info',
          text: `Switched to ${visionOption.label} (${visionOption.providerName}) to analyze your image.`
        });
      } else {
        setBanner({
          type: 'error',
          text: 'No vision model available right now. Refresh models in Settings.'
        });
      }
    }

    setPendingAttachments((prev) => [...prev, ...loaded]);
    e.target.value = '';
  };

  const toggleVoiceRecording = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm'
        });
        if (blob.size < 500) return;

        setIsTranscribing(true);
        try {
          const text = await transcribeAudioWithGroq(blob);
          if (text) {
            setInput((prev) => (prev ? `${prev} ${text}` : text));
          }
          setBanner(null);
        } catch (err) {
          setBanner({
            type: 'error',
            text:
              err instanceof Error ? err.message : 'Voice transcription failed.'
          });
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setBanner(null);
    } catch {
      setBanner({
        type: 'error',
        text: 'Microphone access denied. Check your permissions.'
      });
    }
  };

  const handleStopStreaming = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
  };

  const handleSend = async () => {
    if (!activeChat || isStreaming) return;
    const trimmed = input.trim();
    if (!trimmed && pendingAttachments.length === 0) return;

    setBanner(null);
    isNearBottomRef.current = true;

    const userMsg: ChatMessage = {
      id: uid(),
      role: 'user',
      content: trimmed,
      attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
      createdAt: Date.now()
    };

    const assistantId = uid();
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      createdAt: Date.now(),
      model: activeChat.model
    };

    const nextTitle =
      activeChat.messages.length === 0 && trimmed
        ? trimmed.slice(0, 36) + (trimmed.length > 36 ? '...' : '')
        : activeChat.title;

    const historyForApi = [...activeChat.messages, userMsg];
    const targetChatId = activeChat.id;

    setChats((prev) =>
      prev.map((c) =>
        c.id === targetChatId
          ? {
              ...c,
              title: nextTitle,
              updatedAt: Date.now(),
              messages: [...c.messages, userMsg, assistantMsg]
            }
          : c
      )
    );

    setInput('');
    setPendingAttachments([]);
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let receivedAnyToken = false;
    let bufferedDelta = '';
    let rafHandle: number | null = null;

    const flushTokens = () => {
      rafHandle = null;
      if (!bufferedDelta) return;
      const chunk = bufferedDelta;
      bufferedDelta = '';
      setChats((prev) =>
        prev.map((c) =>
          c.id === targetChatId
            ? {
                ...c,
                updatedAt: Date.now(),
                messages: c.messages.map((m) =>
                  m.id === assistantId ? { ...m, content: m.content + chunk } : m
                )
              }
            : c
        )
      );
    };

    try {
      const finalReply = await streamChatCompletion({
        model: activeChat.model,
        models,
        systemPrompt: activeChat.systemPrompt,
        messages: historyForApi,
        temperature: settings.temperature,
        signal: controller.signal,
        onToken: (delta) => {
          receivedAnyToken = true;
          bufferedDelta += delta;
          if (rafHandle === null) {
            rafHandle = requestAnimationFrame(flushTokens);
          }
        }
      });

      if (rafHandle !== null) {
        cancelAnimationFrame(rafHandle);
      }
      flushTokens();

      if (settings.autoSpeak && finalReply) {
        speakText(finalReply);
      }
    } catch (err) {
      if (rafHandle !== null) {
        cancelAnimationFrame(rafHandle);
      }
      flushTokens();

      if ((err as Error).name !== 'AbortError') {
        const msg = err instanceof Error ? err.message : 'Network error';
        if (!receivedAnyToken) {
          setChats((prev) =>
            prev.map((c) =>
              c.id === targetChatId
                ? {
                    ...c,
                    messages: c.messages.filter((m) => m.id !== assistantId)
                  }
                : c
            )
          );
        }

        if (msg.includes('404') || msg.toLowerCase().includes('does not exist')) {
          try {
            const { models: list } = await fetchAllModels();
            syncModelList(list);
            const nextId = pickFallbackModel(list);
            const nextLabel =
              list.find((m) => m.id === nextId)?.label ?? nextId;
            setBanner({
              type: 'info',
              text: `Model unavailable. Switched to ${nextLabel} — tap send to retry.`
            });
          } catch {
            setBanner({ type: 'error', text: msg });
          }
        } else {
          setBanner({ type: 'error', text: msg });
        }
      } else if (!receivedAnyToken) {
        setChats((prev) =>
          prev.map((c) =>
            c.id === targetChatId
              ? {
                  ...c,
                  messages: c.messages.filter((m) => m.id !== assistantId)
                }
              : c
          )
        );
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
    }
  };

  const handleSaveSettings = (
    nextSettings: AppSettings,
    nextChatPrompt: string
  ) => {
    setSettings(nextSettings);
    saveSettings(nextSettings);
    if (activeChat) {
      updateActiveChat((c) => ({ ...c, systemPrompt: nextChatPrompt }));
    }
    if (!nextSettings.autoSpeak && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSettingsOpen(false);
  };

  const totalMessages = chats.reduce((acc, c) => acc + c.messages.length, 0);

  return (
    <div className={`app-shell ${keyboardOpen ? 'keyboard-open' : ''}`}>
      <div
        className={`sidebar-backdrop ${sidebarOpen ? 'open' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <div className="brand-wrap">
            <LumenOrb size="sm" />
            <span className="brand">Lumen</span>
          </div>
          <button
            type="button"
            className="icon-btn sidebar-close-btn"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
          >
            <X size={18} />
          </button>
        </div>

        <button type="button" className="new-chat-btn" onClick={handleNewChat}>
          <Plus size={16} />
          New chat
        </button>

        <div className="chat-list">
          {chats.map((chat) => (
            <div
              key={chat.id}
              className={`chat-item ${chat.id === activeChat?.id ? 'active' : ''}`}
              onClick={() => {
                setActiveChatId(chat.id);
                setSidebarOpen(false);
              }}
            >
              <span className="chat-item-title">{chat.title}</span>
              <button
                type="button"
                className="icon-btn-xs"
                onClick={(e) => handleDeleteChat(chat.id, e)}
                aria-label="Delete chat"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            className="settings-trigger-btn"
            onClick={() => {
              setSettingsOpen(true);
              setSidebarOpen(false);
            }}
          >
            <span className="settings-trigger-left">
              <Settings size={16} />
              <span>Settings</span>
            </span>
            <ChevronRight size={15} style={{ color: 'var(--text-muted)' }} />
          </button>
        </div>
      </aside>

      <main className="main-pane">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn topbar-menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
            >
              <Menu size={20} />
            </button>

            <ModelSelector
              models={models}
              selectedModel={activeChat?.model ?? settings.defaultModel}
              onSelect={(modelId) => {
                updateActiveChat((c) => ({ ...c, model: modelId }));
                setBanner(null);
              }}
            />
          </div>
        </header>

        <div
          className="messages-scroll"
          ref={messagesScrollRef}
          onScroll={handleScroll}
        >
          {activeChat?.messages.length === 0 ? (
            <div className="empty-state">
              <LumenOrb size="lg" />
              <h2>Lumen</h2>
              <p>
                Fast free AI powered by Groq & OpenRouter. Attach photos, code
                files, or tap the mic to speak.
              </p>
            </div>
          ) : (
            activeChat?.messages.map((msg) => (
              <MessageBubble key={msg.id} msg={msg} onSpeak={speakText} />
            ))
          )}
        </div>

        {showScrollBottom && (
          <button
            type="button"
            className="scroll-bottom-btn"
            onClick={() => {
              isNearBottomRef.current = true;
              setShowScrollBottom(false);
              scrollToBottom('smooth');
            }}
            aria-label="Scroll to latest message"
          >
            <ArrowDown size={16} />
          </button>
        )}

        {banner && (
          <div className={`banner ${banner.type}`}>
            <span>{banner.text}</span>
            <button
              type="button"
              className="icon-btn-xs"
              onClick={() => setBanner(null)}
              aria-label="Dismiss"
            >
              <X size={13} />
            </button>
          </div>
        )}

        <div className="composer-wrap">
          {pendingAttachments.length > 0 && (
            <div className="pending-attachments">
              {pendingAttachments.map((att) => (
                <div key={att.id} className="pending-chip">
                  {att.type === 'image' ? (
                    <img src={att.data} alt={att.name} />
                  ) : (
                    <FileText size={14} />
                  )}
                  <span>{att.name}</span>
                  <button
                    type="button"
                    className="icon-btn-xs"
                    onClick={() =>
                      setPendingAttachments((prev) =>
                        prev.filter((p) => p.id !== att.id)
                      )
                    }
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="composer-box">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.txt,.md,.json,.js,.ts,.tsx,.py,.csv,.html,.css"
              style={{ display: 'none' }}
              onChange={handleFilePick}
            />

            <button
              type="button"
              className="icon-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Attach image or file"
            >
              <Paperclip size={18} />
            </button>

            <textarea
              ref={textareaRef}
              className="composer-input"
              rows={1}
              enterKeyHint="send"
              placeholder={
                isTranscribing ? 'Transcribing voice...' : 'Message Lumen...'
              }
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
            />

            <button
              type="button"
              className={`icon-btn mic-btn ${isRecording ? 'recording' : ''}`}
              onClick={toggleVoiceRecording}
              disabled={isTranscribing}
              title={isRecording ? 'Stop recording' : 'Voice input'}
            >
              {isRecording ? <MicOff size={18} /> : <Mic size={18} />}
            </button>

            {isStreaming ? (
              <button
                type="button"
                className="send-btn stop"
                onClick={handleStopStreaming}
                title="Stop"
              >
                <Square size={15} />
              </button>
            ) : (
              <button
                type="button"
                className="send-btn"
                onClick={handleSend}
                disabled={!input.trim() && pendingAttachments.length === 0}
                title="Send"
              >
                <Send size={16} />
              </button>
            )}
          </div>
        </div>
      </main>

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          chatSystemPrompt={
            activeChat?.systemPrompt ?? settings.defaultSystemPrompt
          }
          models={models}
          chatCount={chats.length}
          messageCount={totalMessages}
          loadingModels={loadingModels}
          onRefreshModels={() => refreshModels(true)}
          onClearChats={handleClearAllChats}
          onClose={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
        />
      )}
    </div>
  );
}

type SettingsTab = 'models' | 'prompts' | 'voice';
const TAB_INDEX: Record<SettingsTab, number> = {
  models: 0,
  prompts: 1,
  voice: 2
};

function SettingsModal({
  settings,
  chatSystemPrompt,
  models,
  chatCount,
  messageCount,
  loadingModels,
  onRefreshModels,
  onClearChats,
  onClose,
  onSave
}: {
  settings: AppSettings;
  chatSystemPrompt: string;
  models: ModelOption[];
  chatCount: number;
  messageCount: number;
  loadingModels: boolean;
  onRefreshModels: () => void;
  onClearChats: () => void;
  onClose: () => void;
  onSave: (next: AppSettings, nextChatPrompt: string) => void;
}) {
  const [tab, setTab] = useState<SettingsTab>('models');
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [chatPrompt, setChatPrompt] = useState(chatSystemPrompt);
  const [confirmClear, setConfirmClear] = useState(false);

  const providers = getProviderStatus();
  const groqCount = models.filter((m) => m.providerId === 'groq').length;
  const openRouterCount = models.filter(
    (m) => m.providerId === 'openrouter'
  ).length;
  const visionCount = models.filter((m) => m.vision).length;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card settings-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grabber" />

        <div className="modal-header">
          <div className="modal-title-wrap">
            <LumenOrb size="sm" />
            <div>
              <h3>Settings</h3>
              <p className="modal-subtitle">Models, prompts & preferences</p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={18} />
          </button>
        </div>

        <div
          className="settings-tabs"
          role="tablist"
          style={{ '--tab-idx': TAB_INDEX[tab] } as React.CSSProperties}
        >
          <div className="settings-tab-indicator" aria-hidden="true" />
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'models'}
            className={`settings-tab ${tab === 'models' ? 'active' : ''}`}
            onClick={() => setTab('models')}
          >
            <Cpu size={14} />
            <span>Models</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'prompts'}
            className={`settings-tab ${tab === 'prompts' ? 'active' : ''}`}
            onClick={() => setTab('prompts')}
          >
            <Sparkles size={14} />
            <span>Prompts</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'voice'}
            className={`settings-tab ${tab === 'voice' ? 'active' : ''}`}
            onClick={() => setTab('voice')}
          >
            <SlidersHorizontal size={14} />
            <span>Voice & Data</span>
          </button>
        </div>

        <div className="settings-body" key={tab}>
          {tab === 'models' && (
            <div className="settings-panel">
              <div className="ios-group">
                <div className="ios-cell">
                  <div className="ios-cell-left">
                    <div className="setting-icon-badge orange">
                      <Zap size={16} />
                    </div>
                    <div>
                      <div className="toggle-title">Groq</div>
                      <div className="toggle-desc">
                        {groqCount} fast models & Whisper voice
                      </div>
                    </div>
                  </div>
                  <span
                    className={`status-pill ${providers.groq ? 'online' : 'offline'}`}
                  >
                    {providers.groq ? 'Connected' : 'Missing'}
                  </span>
                </div>

                <div className="ios-cell">
                  <div className="ios-cell-left">
                    <div className="setting-icon-badge emerald">
                      <Sparkles size={16} />
                    </div>
                    <div>
                      <div className="toggle-title">OpenRouter Free</div>
                      <div className="toggle-desc">
                        {openRouterCount} free · {visionCount} vision
                      </div>
                    </div>
                  </div>
                  <span
                    className={`status-pill ${providers.openrouter ? 'online' : 'offline'}`}
                  >
                    {providers.openrouter ? 'Connected' : 'Missing'}
                  </span>
                </div>
              </div>

              <div className="ios-group">
                <div className="ios-cell">
                  <div className="ios-cell-left">
                    <div className="setting-icon-badge blue">
                      <Cpu size={16} />
                    </div>
                    <div>
                      <div className="toggle-title">Model Catalog</div>
                      <div className="toggle-desc">
                        {models.length} models ready · last 30 msgs context
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={onRefreshModels}
                    disabled={loadingModels}
                  >
                    <RefreshCw
                      size={14}
                      className={loadingModels ? 'spin' : ''}
                    />
                    <span>{loadingModels ? 'Syncing' : 'Refresh'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'prompts' && (
            <div className="settings-panel">
              <div className="glass-group">
                <div className="preset-row">
                  {PROMPT_PRESETS.map((preset) => {
                    const selected = chatPrompt.trim() === preset.prompt;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        className={`preset-chip ${selected ? 'active' : ''}`}
                        onClick={() => setChatPrompt(preset.prompt)}
                      >
                        {selected && <Check size={12} />}
                        <span>{preset.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="field">
                  <label>Current Chat System Prompt</label>
                  <textarea
                    rows={3}
                    value={chatPrompt}
                    onChange={(e) => setChatPrompt(e.target.value)}
                  />
                </div>

                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Default Prompt (New Chats)</label>
                  <textarea
                    rows={2}
                    value={draft.defaultSystemPrompt}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        defaultSystemPrompt: e.target.value
                      })
                    }
                  />
                </div>
              </div>

              <div className="glass-group">
                <div className="slider-header">
                  <span className="toggle-title">Creativity (Temperature)</span>
                  <span className="temp-badge">
                    {draft.temperature.toFixed(1)}
                  </span>
                </div>
                <input
                  className="styled-range"
                  type="range"
                  min="0"
                  max="1.5"
                  step="0.1"
                  value={draft.temperature}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      temperature: Number(e.target.value)
                    })
                  }
                />
                <div className="slider-scale">
                  <span>Precise (0.0)</span>
                  <span>Balanced (0.7)</span>
                  <span>Creative (1.5)</span>
                </div>
              </div>
            </div>
          )}

          {tab === 'voice' && (
            <div className="settings-panel">
              <div className="ios-group">
                <div className="ios-cell">
                  <div className="ios-cell-left">
                    <div className="setting-icon-badge blue">
                      <Volume2 size={16} />
                    </div>
                    <div className="toggle-info">
                      <span className="toggle-title">Auto-speak responses</span>
                      <span className="toggle-desc">
                        Read Lumen replies aloud automatically
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`switch-btn ${draft.autoSpeak ? 'on' : ''}`}
                    onClick={() =>
                      setDraft({ ...draft, autoSpeak: !draft.autoSpeak })
                    }
                    aria-pressed={draft.autoSpeak}
                  >
                    <span className="switch-knob" />
                  </button>
                </div>

                <div className="ios-cell">
                  <div className="ios-cell-left">
                    <div className="setting-icon-badge purple">
                      <Database size={16} />
                    </div>
                    <div className="toggle-info">
                      <span className="toggle-title">Local Storage</span>
                      <span className="toggle-desc">
                        {chatCount} {chatCount === 1 ? 'chat' : 'chats'} ·{' '}
                        {messageCount}{' '}
                        {messageCount === 1 ? 'message' : 'messages'} saved
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="glass-group danger-zone">
                <button
                  type="button"
                  className={`btn-danger-ghost ${confirmClear ? 'confirming' : ''}`}
                  style={{ width: '100%' }}
                  onClick={() => {
                    if (!confirmClear) {
                      setConfirmClear(true);
                      return;
                    }
                    onClearChats();
                  }}
                >
                  <Trash2 size={14} />
                  <span>
                    {confirmClear
                      ? 'Tap again to delete all chats'
                      : 'Clear all chats'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="settings-footer-actions">
          <button
            type="button"
            className="btn-primary save-glow-btn"
            onClick={() => onSave(draft, chatPrompt)}
          >
            <Check size={16} />
            <span>Save Changes</span>
          </button>
        </div>
      </div>
    </div>
  );
}
