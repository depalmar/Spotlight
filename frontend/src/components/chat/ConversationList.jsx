import { useEffect, useRef, useState } from 'react';
import { CalendarCheck, Loader2, MessageSquare, MoreHorizontal, Pencil, Trash2, UserRoundSearch } from 'lucide-react';
import ActionMenu from '../job/ActionMenu';
import { formatRelative } from '../../lib';
import { MAX_TITLE_LENGTH, conversationTitle } from '../../chatStorage';

const FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-focus';
const KINDS = {
  chat: { icon: MessageSquare, label: 'Chat' },
  interview: { icon: UserRoundSearch, label: 'Interview practice' },
  'check-in': { icon: CalendarCheck, label: 'Weekly check-in' },
};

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

/**
 * Saved conversations, newest first. Each row opens its conversation; the row
 * menu renames (inline, Enter saves, Escape cancels) or deletes it.
 * `headerAction` sits next to the History heading (the chat's collapse toggle).
 */
const ConversationList = ({ id, conversations = [], activeId = null, busyIds = {}, onOpen, onRename, onDelete, headerAction = null, className = '' }) => {
  const [renaming, setRenaming] = useState(null);
  const rowRefs = useRef({});
  const headingRef = useRef(null);

  const finishRename = (id, value) => {
    setRenaming(null);
    if (value !== null) onRename?.(id, value);
    // The row re-renders with its button; put the focus back on it.
    requestAnimationFrame(() => rowRefs.current[id]?.focus());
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
          No saved chats yet. Conversations are kept in this browser, up to 50.
        </p>
      ) : (
        <ul className="flex-1 min-h-0 overflow-y-auto px-2 pb-2 space-y-0.5">
          {conversations.map((c) => {
            const title = conversationTitle(c);
            const active = c.id === activeId;
            const kind = KINDS[c.type] || KINDS.chat;
            const Icon = kind.icon;
            return (
              <li
                key={c.id}
                className={`flex items-center rounded-lg border transition-colors ${active ? 'bg-info-soft border-info-line' : 'border-transparent hover:bg-surface-2'}`}
              >
                {renaming === c.id ? (
                  <RenameField title={title} onDone={(value) => finishRename(c.id, value)} />
                ) : (
                  <button
                    type="button"
                    ref={(el) => { rowRefs.current[c.id] = el; }}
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
                        {kind.label}
                        {' · '}
                        {busyIds[c.id] ? 'waiting for a reply' : formatRelative(c.updatedAt)}
                      </span>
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
                      { key: 'rename', label: 'Rename', icon: Pencil, onSelect: () => setRenaming(c.id) },
                      { key: 'delete', label: 'Delete', icon: Trash2, destructive: true, onSelect: () => { onDelete?.(c.id); headingRef.current?.focus(); } },
                    ]}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
};

export default ConversationList;
