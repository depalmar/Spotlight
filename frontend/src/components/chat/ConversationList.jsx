import { useEffect, useRef, useState } from 'react';
import { CalendarCheck, Loader2, MessageSquare, MoreHorizontal, Pencil, Pin, PinOff, Search, Trash2, UserRoundSearch } from 'lucide-react';
import ActionMenu from '../job/ActionMenu';
import { formatRelative } from '../../lib';
import { MAX_TITLE_LENGTH, conversationTitle, filterConversations } from '../../chatStorage';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const KINDS = {
  chat: { icon: MessageSquare, label: 'Chat' },
  interview: { icon: UserRoundSearch, label: 'Interview practice' },
  'check-in': { icon: CalendarCheck, label: 'Weekly check-in' },
};
const TYPE_OPTIONS = [
  { value: 'all', label: 'All types' },
  { value: 'chat', label: 'Chats' },
  { value: 'interview', label: 'Mock interviews' },
  { value: 'check-in', label: 'Check-ins' },
];

const RenameField = ({ title, onDone }) => {
  const ref = useRef(null);
  const settled = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = (value) => {
    if (settled.current) return;
    settled.current = true;
    onDone(value);
  };
  return (
    <form className="flex-1 min-w-0 p-1.5" onSubmit={(e) => { e.preventDefault(); finish(ref.current.value); }}>
      <input
        ref={ref}
        defaultValue={title}
        maxLength={MAX_TITLE_LENGTH}
        aria-label="Conversation name"
        onBlur={(e) => finish(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); finish(null); } }}
        className="w-full h-9 px-2 rounded-md bg-surface-2 border border-hairline-strong text-sm text-ink focus:outline-hidden focus:border-info focus-visible:ring-2 focus-visible:ring-focus"
      />
    </form>
  );
};

const Row = ({ c, activeId, busyIds, renaming, onOpen, onPin, onRenameStart, onRenameDone, setRowRef, onDelete }) => {
  const title = conversationTitle(c);
  const active = c.id === activeId;
  const kind = KINDS[c.type] || KINDS.chat;
  const Icon = kind.icon;
  return (
    <li className={`flex items-center rounded-lg border transition-colors ${active ? 'bg-info-soft border-info-line' : 'border-transparent hover:bg-surface-2'}`}>
      {renaming === c.id ? (
        <RenameField title={title} onDone={(value) => onRenameDone(c.id, value)} />
      ) : (
        <button
          type="button"
          ref={(el) => setRowRef(c.id, el)}
          onClick={() => onOpen?.(c.id)}
          aria-current={active ? 'true' : undefined}
          className={`flex-1 min-w-0 min-h-12 text-left pl-3 pr-1 py-2 rounded-lg ${FOCUS}`}
        >
          <span className="block truncate text-sm font-medium text-ink">{title}</span>
          <span className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-2">
            {busyIds[c.id]
              ? <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              : <Icon size={12} aria-hidden="true" />}
            <span className="truncate">
              {kind.label},{' '}
              {busyIds[c.id] ? 'waiting for a reply' : formatRelative(c.updatedAt)}
            </span>
            {c.pinned && <span className="sr-only">, pinned</span>}
          </span>
        </button>
      )}
      {renaming !== c.id && (
        <ActionMenu
          portal
          triggerLabel={`Actions for ${title}`}
          triggerContent={<MoreHorizontal size={16} aria-hidden="true" />}
          triggerClassName={`shrink-0 mr-1 w-9 h-9 inline-flex items-center justify-center rounded-lg text-ink-2 hover:text-ink hover:bg-hairline-strong transition-colors ${FOCUS}`}
          items={[
            onPin && (c.pinned
              ? { key: 'unpin', label: 'Unpin', icon: PinOff, onSelect: () => onPin(c.id, false) }
              : { key: 'pin', label: 'Pin to top', icon: Pin, onSelect: () => onPin(c.id, true) }),
            { key: 'rename', label: 'Rename', icon: Pencil, onSelect: () => onRenameStart(c.id) },
            { key: 'delete', label: 'Delete', icon: Trash2, destructive: true, onSelect: () => onDelete(c.id) },
          ].filter(Boolean)}
        />
      )}
    </li>
  );
};

/**
 * Saved conversations: pinned first, then the rest, newest first. A search box
 * (title and message text) and a type filter narrow the list. Each row opens
 * its conversation; the row menu pins, renames (inline, Enter saves, Escape
 * cancels) or deletes it. `headerAction` sits next to the History heading
 * (the chat's collapse toggle).
 */
const ConversationList = ({ id, conversations = [], activeId = null, busyIds = {}, onOpen, onRename, onPin, onDelete, headerAction = null, className = '' }) => {
  const [renaming, setRenaming] = useState(null);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('all');
  const { pinned, others } = filterConversations(conversations, { query, type });
  const narrowed = Boolean(query.trim()) || type !== 'all';
  const rowRefs = useRef({});
  const headingRef = useRef(null);

  const finishRename = (id, value) => {
    setRenaming(null);
    if (value !== null) onRename?.(id, value);
    // The row re-renders with its button; put the focus back on it.
    requestAnimationFrame(() => rowRefs.current[id]?.focus());
  };

  const rowProps = {
    activeId, busyIds, renaming, onOpen, onPin,
    onRenameStart: setRenaming,
    onRenameDone: finishRename,
    setRowRef: (rowId, el) => { rowRefs.current[rowId] = el; },
    onDelete: (rowId) => { onDelete?.(rowId); headingRef.current?.focus(); },
  };

  return (
    <nav id={id} aria-label="Chat history" className={`flex flex-col min-h-0 ${className}`}>
      <div className="shrink-0 flex items-center justify-between gap-2 pl-4 pr-2 pt-3 pb-1.5">
        <h2 ref={headingRef} tabIndex={-1} className="py-1 text-sm font-semibold text-ink focus:outline-hidden">
          History
        </h2>
        {headerAction}
      </div>
      {conversations.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-ink-2">
          No saved chats yet. Conversations are kept in this browser, up to 50 (pinned ones are always kept).
        </p>
      ) : (
        <>
          <div className="shrink-0 px-3 pb-2 space-y-2">
            <div className="relative">
              <Search size={14} aria-hidden="true" className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } }}
                placeholder="Search chats"
                aria-label="Search chat history"
                className="w-full h-9 pl-8 pr-2 rounded-lg bg-surface-2 border text-sm text-ink placeholder:text-ink-muted focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus"
              />
            </div>
            <select
              value={type}
              onChange={(e) => setType(e.target.value)}
              aria-label="Show conversation type"
              className="w-full h-9 px-2 rounded-lg bg-surface-2 border text-sm text-ink focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus"
            >
              {TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-2">
            {pinned.length === 0 && others.length === 0 && (
              <p className="px-2 py-2 text-sm text-ink-2" role="status">{narrowed ? 'No chats match.' : 'No saved chats yet.'}</p>
            )}
            {pinned.length > 0 && (
              <>
                <h3 className="px-2 pt-1 pb-1 text-xs font-semibold text-ink-2">Pinned</h3>
                <ul className="space-y-0.5">{pinned.map((c) => <Row key={c.id} c={c} {...rowProps} />)}</ul>
              </>
            )}
            {others.length > 0 && (
              <>
                {pinned.length > 0 && <h3 className="px-2 pt-3 pb-1 text-xs font-semibold text-ink-2">Recent</h3>}
                <ul className="space-y-0.5">{others.map((c) => <Row key={c.id} c={c} {...rowProps} />)}</ul>
              </>
            )}
          </div>
        </>
      )}
    </nav>
  );
};

export default ConversationList;
