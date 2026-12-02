import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Popover } from '@peers-touch/ui';
import './thread-conversation.css';

export interface ThreadConversationMessage {
  id: string;
  role: string;
  content: string;
  timestamp?: number;
  timeLabel?: string;
  body: ReactNode;
}
export interface ThreadConversationSurfaceProps {
  messages: readonly ThreadConversationMessage[];
  label: string;
  navigationLabel: string;
  emptyLabel: string;
  attachmentLabel: string;
  locale: string;
}

/** Reading position is local UI state; message and Thread facts stay with the host. */
export function ThreadConversationSurface({
  messages, label, navigationLabel, emptyLabel, attachmentLabel, locale,
}: ThreadConversationSurfaceProps) {
  const scroll = useRef<HTMLDivElement>(null);
  const targets = useRef(new Map<string, HTMLDivElement>());
  const following = useRef(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [capacity, setCapacity] = useState(24);
  const rail = useRef<HTMLElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requests = useMemo(() => {
    const entries: {
      id: string; label: string; answer: string; timestamp?: number; timeLabel?: string;
    }[] = [];
    for (const message of messages) {
      if (message.role === 'user') {
        entries.push({ id: message.id, label: message.content || attachmentLabel, answer: '',
          timestamp: message.timestamp, timeLabel: message.timeLabel });
      } else if (message.role === 'assistant' && message.content && entries.length) {
        const entry = entries[entries.length - 1];
        entry.answer += `${entry.answer ? '\n' : ''}${message.content}`;
      }
    }
    return entries;
  }, [messages, attachmentLabel]);
  const active = Math.max(0, requests.findIndex(request => request.id === activeId));
  const preview = requests.find(request => request.id === previewId);
  const ticks = useMemo(() => {
    const count = Math.min(requests.length, capacity);
    const indexes = Array.from({ length: count }, (_, i) => count <= 1 ? 0
      : Math.round(i * (requests.length - 1) / (count - 1)));
    // Include the actual active and preview destination when history is sampled.
    for (const index of [active, requests.findIndex(request => request.id === previewId)]) {
      if (!indexes.length || index < 0 || indexes.includes(index)) continue;
      const nearest = indexes.reduce((a, b) => Math.abs(a - index) < Math.abs(b - index) ? a : b, indexes[0]);
      indexes[indexes.indexOf(nearest)] = index;
    }
    return [...new Set(indexes)].sort((a, b) => a - b);
  }, [requests, capacity, active, previewId]);

  const cancelClose = () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const close = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => { setPreviewId(null); closeTimer.current = null; }, 160);
  };
  useEffect(() => () => cancelClose(), []);
  useEffect(() => {
    const node = rail.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setCapacity(Math.max(1, Math.floor(node.clientHeight / 20))));
    observer.observe(node);
    return () => observer.disconnect();
  }, [requests.length > 0]);
  useEffect(() => {
    const node = scroll.current;
    if (!node) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const top = node.getBoundingClientRect().top + Math.min(80, node.clientHeight / 4);
        let current = requests[0]?.id ?? null;
        for (const request of requests) {
          const target = targets.current.get(request.id);
          if (target && target.getBoundingClientRect().top <= top) current = request.id;
        }
        setActiveId(current);
      });
    };
    const onScroll = () => {
      following.current = node.scrollHeight - node.scrollTop - node.clientHeight < 32;
      update();
    };
    const observer = new ResizeObserver(() => {
      if (following.current) node.scrollTop = node.scrollHeight;
      update();
    });
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    node.addEventListener('scroll', onScroll, { passive: true });
    if (following.current) node.scrollTop = node.scrollHeight;
    update();
    return () => { cancelAnimationFrame(frame); observer.disconnect(); node.removeEventListener('scroll', onScroll); };
  }, [requests, messages]);
  const navigate = (id: string) => {
    const node = scroll.current;
    const target = targets.current.get(id);
    if (!node || !target) return;
    following.current = false;
    cancelClose();
    setPreviewId(null);
    setActiveId(id);
    node.scrollTo({
      top: node.scrollTop + target.getBoundingClientRect().top - node.getBoundingClientRect().top - 12,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  };

  return <section className="ptc-agent-thread" aria-label={label} data-pt-agent-thread>
    {!!requests.length && <nav className="ptc-agent-thread-nav" ref={rail} aria-label={navigationLabel}
      role="slider" tabIndex={0} aria-orientation="vertical" aria-valuemin={1} aria-valuemax={requests.length}
      aria-valuenow={requests.findIndex(request => request.id === previewId) + 1 || active + 1}
      aria-valuetext={preview?.label ?? requests[active].label}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}
      onKeyDownCapture={event => {
        const selected = Math.max(0, requests.findIndex(request => request.id === previewId));
        const index = previewId ? selected : active;
        const destinations: Record<string, number> = {
          ArrowDown: index + 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowLeft: index - 1,
          Home: 0, End: requests.length - 1, PageDown: index + 8, PageUp: index - 8,
        };
        if (event.key in destinations) {
          event.preventDefault(); event.stopPropagation(); cancelClose();
          setPreviewId(requests[Math.max(0, Math.min(requests.length - 1, destinations[event.key]))].id);
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault(); event.stopPropagation(); navigate(requests[index].id);
        } else if (event.key === 'Escape') {
          event.preventDefault(); event.stopPropagation(); cancelClose(); setPreviewId(null);
        }
      }}>
      {ticks.map(index => {
        const request = requests[index];
        return <Popover key={request.id} open={previewId === request.id} placement="right"
          label={request.label} className="ptc-agent-thread-preview"
          onOpenChange={open => { cancelClose(); setPreviewId(open ? request.id : null); }}
          content={<div onPointerEnter={cancelClose} onPointerLeave={close}>
            <strong className="ptc-agent-thread-question">{request.label}</strong>
            {!!request.answer && <div className="ptc-agent-thread-answer">{request.answer}</div>}
            {(request.timeLabel || request.timestamp !== undefined && Number.isFinite(request.timestamp)) && <time
              dateTime={request.timestamp !== undefined && Number.isFinite(request.timestamp)
                ? new Date(request.timestamp).toISOString() : undefined} className="ptc-agent-thread-time">
              {request.timeLabel || new Intl.DateTimeFormat(locale, {
                weekday: 'short', hour: '2-digit', minute: '2-digit',
              }).format(request.timestamp)}
            </time>}
          </div>}>
          <button type="button" tabIndex={-1} className="ptc-agent-thread-tick"
            aria-label={request.label} data-pt-agent-thread-request={request.id}
            data-current={index === active || undefined} data-preview={previewId === request.id || undefined}
            onPointerDown={event => event.preventDefault()}
            onPointerEnter={() => { cancelClose(); setPreviewId(request.id); }}
            onPointerLeave={close} onClick={event => { event.preventDefault(); navigate(request.id); }}>
            <span aria-hidden="true" />
          </button>
        </Popover>;
      })}
    </nav>}
    <div ref={scroll} className="ptc-agent-thread-scroll" data-pt-agent-thread-scroll>
      <div className="ptc-agent-thread-messages">
        {messages.length ? messages.map(message => <div key={message.id}
          data-pt-agent-thread-message={message.id}
          ref={node => { if (node) targets.current.set(message.id, node); else targets.current.delete(message.id); }}>
          {message.body}
        </div>) : <p className="ptc-agent-thread-empty">{emptyLabel}</p>}
      </div>
    </div>
  </section>;
}
