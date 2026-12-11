import React, { useEffect, useRef, useState } from 'react';
import {
  FileText,
  Menu,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Settings,
  Sliders,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { MarkdownText } from './components/MarkdownText';
import {
  fetchAvailableModels,
  PRESET_GROQ_MODELS,
  streamChatCompletion,
  transcribeAudioWithGroq
} from './services/groq';
import { AppSettings, Attachment, ChatMessage, ChatSession, ModelOption } from './types';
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

function createNewChat(settings: AppSettings): ChatSession {
  return {
    id: uid(),
    title: 'Nuevo chat',
    systemPrompt: settings.defaultSystemPrompt,
    model: settings.defaultModel,
    messages: [],
    updatedAt: Date.now()
  };
}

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

  const [models, setModels] = useState<ModelOption[]>(PRESET_GROQ_MODELS);
  const [loadingModels, setLoadingModels] = useState(false);

  const [input, setInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [promptModalOpen, setPromptModalOpen] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeChat =
    chats.find((c) => c.id === activeChatId) ?? chats[0];

  useEffect(() => {
    if (!activeChatId && chats[0]) {
      setActiveChatId(chats[0].id);
    }
  }, [activeChatId, chats]);

  useEffect(() => {
    saveChats(chats);
  }, [chats]);

  useEffect(() => {
    saveActiveChatId(activeChat?.id ?? null);
  }, [activeChat?.id]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeChat?.messages.length, isStreaming]);

  const refreshModels = async () => {
    if (!settings.apiKey.trim()) return;
    setLoadingModels(true);
    try {
      const list = await fetchAvailableModels(settings.apiKey, settings.baseUrl);
      setModels(list);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error cargando modelos');
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    if (settings.apiKey.trim()) {
      refreshModels();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateActiveChat = (updater: (chat: ChatSession) => ChatSession) => {
    if (!activeChat) return;
    setChats((prev) =>
      prev.map((c) => (c.id === activeChat.id ? updater(c) : c))
    );
  };

  const handleNewChat = () => {
    const next = createNewChat(settings);
    setChats((prev) => [next, ...prev]);
    setActiveChatId(next.id);
    setSidebarOpen(false);
    setErrorMsg(null);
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

  const speakText = (text: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'es-ES';
    window.speechSynthesis.speak(utterance);
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const loaded: Attachment[] = [];
    for (const file of files) {
      if (file.type.startsWith('image/')) {
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.readAsDataURL(file);
        });
        loaded.push({
          id: uid(),
          name: file.name,
          type: 'image',
          mimeType: file.type,
          data: dataUrl,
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

    setPendingAttachments((prev) => [...prev, ...loaded]);
    e.target.value = '';
  };

  const toggleVoiceRecording = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }

    if (!settings.apiKey.trim()) {
      setSettingsOpen(true);
      setErrorMsg('Configura tu API key de Groq primero para usar voz.');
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
          const text = await transcribeAudioWithGroq(
            settings.apiKey,
            settings.baseUrl,
            blob
          );
          if (text) {
            setInput((prev) => (prev ? `${prev} ${text}` : text));
          }
          setErrorMsg(null);
        } catch (err) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Error al transcribir voz'
          );
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setErrorMsg(null);
    } catch {
      setErrorMsg('No se pudo acceder al micrófono. Revisa permisos.');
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

    if (!settings.apiKey.trim()) {
      setSettingsOpen(true);
      setErrorMsg('Agrega tu API key de Groq en Ajustes para chatear.');
      return;
    }

    setErrorMsg(null);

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
        ? trimmed.slice(0, 36) + (trimmed.length > 36 ? '…' : '')
        : activeChat.title;

    const historyForApi = [...activeChat.messages, userMsg];

    updateActiveChat((c) => ({
      ...c,
      title: nextTitle,
      updatedAt: Date.now(),
      messages: [...c.messages, userMsg, assistantMsg]
    }));

    setInput('');
    setPendingAttachments([]);
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const finalReply = await streamChatCompletion({
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        model: activeChat.model,
        systemPrompt: activeChat.systemPrompt,
        messages: historyForApi,
        temperature: settings.temperature,
        signal: controller.signal,
        onToken: (delta) => {
          updateActiveChat((c) => ({
            ...c,
            updatedAt: Date.now(),
            messages: c.messages.map((m) =>
              m.id === assistantId ? { ...m, content: m.content + delta } : m
            )
          }));
        }
      });

      if (settings.autoSpeak && finalReply) {
        speakText(finalReply);
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const msg = err instanceof Error ? err.message : 'Error de red';
        setErrorMsg(msg);
        updateActiveChat((c) => ({
          ...c,
          messages: c.messages.map((m) =>
            m.id === assistantId && !m.content
              ? { ...m, content: `⚠️ ${msg}` }
              : m
          )
        }));
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
    }
  };

  const handleSaveSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
    setSettingsOpen(false);
    if (next.apiKey.trim()) {
      fetchAvailableModels(next.apiKey, next.baseUrl)
        .then(setModels)
        .catch(() => {});
    }
  };

  return (
    <div className="app-shell">
      <div
        className={`sidebar-backdrop ${sidebarOpen ? 'open' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <span className="brand">XDR AI</span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSidebarOpen(false)}
            aria-label="Cerrar menú"
          >
            <X size={18} />
          </button>
        </div>

        <button type="button" className="new-chat-btn" onClick={handleNewChat}>
          <Plus size={16} />
          Nuevo chat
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
                aria-label="Eliminar chat"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            className="btn-secondary"
            style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}
            onClick={() => {
              setSettingsOpen(true);
              setSidebarOpen(false);
            }}
          >
            <Settings size={15} />
            API Key & Ajustes
          </button>
        </div>
      </aside>

      <main className="main-pane">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Abrir historial"
            >
              <Menu size={20} />
            </button>

            <select
              className="model-select"
              value={activeChat?.model ?? settings.defaultModel}
              onChange={(e) =>
                updateActiveChat((c) => ({ ...c, model: e.target.value }))
              }
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="icon-btn"
              onClick={refreshModels}
              title="Actualizar modelos desde Groq"
            >
              <RefreshCw size={15} className={loadingModels ? 'spin' : ''} />
            </button>
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className={`icon-btn ${settings.autoSpeak ? 'active' : ''}`}
              onClick={() => {
                const next = { ...settings, autoSpeak: !settings.autoSpeak };
                setSettings(next);
                saveSettings(next);
                if (!next.autoSpeak && 'speechSynthesis' in window) {
                  window.speechSynthesis.cancel();
                }
              }}
              title="Leer respuestas en voz alta"
            >
              {settings.autoSpeak ? <Volume2 size={18} /> : <VolumeX size={18} />}
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => setPromptModalOpen(true)}
              title="System prompt"
            >
              <Sliders size={18} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => setSettingsOpen(true)}
              title="Ajustes"
            >
              <Settings size={18} />
            </button>
          </div>
        </header>

        <div className="messages-scroll">
          {activeChat?.messages.length === 0 ? (
            <div className="empty-state">
              <h2>XDR AI listo</h2>
              <p>
                Conectado a modelos gratuitos en Groq. Adjunta imágenes, archivos
                de texto o usa el micrófono para dictar.
              </p>
              {!settings.apiKey.trim() && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setSettingsOpen(true)}
                >
                  Configurar API Key de Groq
                </button>
              )}
            </div>
          ) : (
            activeChat?.messages.map((msg) => (
              <div key={msg.id} className={`msg-row ${msg.role}`}>
                <div className="msg-bubble">
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="msg-attachments">
                      {msg.attachments.map((att) =>
                        att.type === 'image' ? (
                          <img
                            key={att.id}
                            src={att.data}
                            alt={att.name}
                            className="msg-image-thumb"
                          />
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
                    <MarkdownText
                      text={msg.content || (isStreaming ? '...' : '')}
                    />
                  ) : (
                    <span>{msg.content}</span>
                  )}
                </div>

                {msg.role === 'assistant' && msg.content && (
                  <div className="msg-actions">
                    <button
                      type="button"
                      className="icon-btn-xs"
                      onClick={() => speakText(msg.content)}
                    >
                      <Volume2 size={12} />
                      <span>Escuchar</span>
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
          <div ref={messagesEndRef} />
        </div>

        {errorMsg && <div className="error-banner">{errorMsg}</div>}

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
              title="Adjuntar imagen o archivo"
            >
              <Paperclip size={18} />
            </button>

            <textarea
              className="composer-input"
              rows={1}
              placeholder={
                isTranscribing
                  ? 'Transcribiendo voz...'
                  : 'Escribe un mensaje...'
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
              title={isRecording ? 'Detener grabación' : 'Dictar por voz'}
            >
              {isRecording ? <MicOff size={18} /> : <Mic size={18} />}
            </button>

            {isStreaming ? (
              <button
                type="button"
                className="send-btn stop"
                onClick={handleStopStreaming}
                title="Detener"
              >
                <Square size={15} />
              </button>
            ) : (
              <button
                type="button"
                className="send-btn"
                onClick={handleSend}
                disabled={!input.trim() && pendingAttachments.length === 0}
                title="Enviar"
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
          onClose={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
        />
      )}

      {promptModalOpen && activeChat && (
        <SystemPromptModal
          systemPrompt={activeChat.systemPrompt}
          onClose={() => setPromptModalOpen(false)}
          onSave={(sp) => {
            updateActiveChat((c) => ({ ...c, systemPrompt: sp }));
            setPromptModalOpen(false);
          }}
        />
      )}
    </div>
  );
}

function SettingsModal({
  settings,
  onClose,
  onSave
}: {
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
}) {
  const [draft, setDraft] = useState<AppSettings>(settings);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Ajustes de API</h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="field">
          <label>Groq API Key (o proveedor OpenAI-compatible)</label>
          <input
            type="password"
            placeholder="gsk_..."
            value={draft.apiKey}
            onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
          />
        </div>

        <div className="field">
          <label>Base URL</label>
          <input
            type="text"
            value={draft.baseUrl}
            onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
          />
        </div>

        <div className="field">
          <label>Temperatura ({draft.temperature})</label>
          <input
            type="range"
            min="0"
            max="1.5"
            step="0.1"
            value={draft.temperature}
            onChange={(e) =>
              setDraft({ ...draft, temperature: Number(e.target.value) })
            }
          />
        </div>

        <div className="field">
          <label>System Prompt por defecto</label>
          <textarea
            rows={3}
            value={draft.defaultSystemPrompt}
            onChange={(e) =>
              setDraft({ ...draft, defaultSystemPrompt: e.target.value })
            }
          />
        </div>

        <button
          type="button"
          className="btn-primary"
          onClick={() => onSave(draft)}
        >
          Guardar ajustes
        </button>
      </div>
    </div>
  );
}

function SystemPromptModal({
  systemPrompt,
  onClose,
  onSave
}: {
  systemPrompt: string;
  onClose: () => void;
  onSave: (sp: string) => void;
}) {
  const [text, setText] = useState(systemPrompt);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>System Prompt de este chat</h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="field">
          <label>Instrucciones de comportamiento</label>
          <textarea
            rows={5}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>

        <button
          type="button"
          className="btn-primary"
          onClick={() => onSave(text)}
        >
          Aplicar al chat
        </button>
      </div>
    </div>
  );
                      }
