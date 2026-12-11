import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Eye, Search, Sparkles } from 'lucide-react';
import { ModelOption } from '../types';
import { isVisionModel } from '../services/groq';

interface ModelSelectorProps {
  models: ModelOption[];
  selectedModel: string;
  onSelect: (modelId: string) => void;
}

export const ModelSelector: React.FC<ModelSelectorProps> = ({
  models,
  selectedModel,
  onSelect
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);

  const current = useMemo(
    () =>
      models.find((m) => m.id === selectedModel) ?? {
        id: selectedModel,
        label: selectedModel.split('/').pop() || selectedModel,
        providerId: 'groq' as const,
        providerName: selectedModel.endsWith(':free') ? 'OpenRouter' : 'Groq',
        vision: isVisionModel(selectedModel, models)
      },
    [models, selectedModel]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.label.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.providerName.toLowerCase().includes(q) ||
        (m.tag?.toLowerCase().includes(q) ?? false)
    );
  }, [models, query]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    if (open) {
      document.addEventListener('mousedown', onPointerDown);
    }
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  return (
    <div className="model-picker" ref={containerRef}>
      <button
        type="button"
        className={`model-pill ${open ? 'open' : ''}`}
        onClick={() => {
          setOpen((prev) => !prev);
          setQuery('');
        }}
        aria-expanded={open}
      >
        <Sparkles size={14} className="model-pill-spark" />
        <span className="model-pill-label">{current.label}</span>
        {(current.vision || isVisionModel(current.id, models)) && (
          <span className="vision-dot" title="Vision supported">
            <Eye size={12} />
          </span>
        )}
        <ChevronDown
          size={15}
          className={`model-pill-chevron ${open ? 'rotated' : ''}`}
        />
      </button>

      {open && (
        <div className="model-popover">
          {models.length > 5 && (
            <div className="model-search-box">
              <Search size={14} className="model-search-icon" />
              <input
                type="text"
                placeholder="Search Groq & OpenRouter..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoFocus
              />
            </div>
          )}

          <div className="model-list">
            {filtered.length === 0 ? (
              <div className="model-empty">No models found</div>
            ) : (
              filtered.map((m) => {
                const active = m.id === selectedModel;
                const vision = m.vision || isVisionModel(m.id, models);
                return (
                  <button
                    key={`${m.providerId}-${m.id}`}
                    type="button"
                    className={`model-option ${active ? 'active' : ''}`}
                    onClick={() => {
                      onSelect(m.id);
                      setOpen(false);
                    }}
                  >
                    <div className="model-option-main">
                      <div className="model-option-title">
                        <span>{m.label}</span>
                        <span
                          className={`model-badge provider-${m.providerId}`}
                        >
                          {m.providerName}
                        </span>
                        {vision && (
                          <span className="model-badge vision">
                            <Eye size={10} />
                            Vision
                          </span>
                        )}
                      </div>
                      <span className="model-option-id">{m.id}</span>
                    </div>
                    {active && <Check size={16} className="model-check" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
