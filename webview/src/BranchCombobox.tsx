import { useId, useRef, useState } from 'react';

export function BranchCombobox({ branches, value, disabled, onChange }: {
  branches: string[];
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [showAll, setShowAll] = useState(false);
  const options = branches.filter((branch) =>
    showAll || branch.toLowerCase().includes(value.trim().toLowerCase()),
  );
  const expanded = open && !disabled;
  const choose = (branch: string) => {
    onChange(branch);
    setOpen(false);
    setActiveIndex(-1);
    input.current?.focus();
  };

  return (
    <div className="branch-combobox" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <input
        ref={input}
        autoFocus
        role="combobox"
        aria-label="Target branch"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={expanded && options[activeIndex] ? `${listId}-${activeIndex}` : undefined}
        autoComplete="off"
        value={value}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value);
          setShowAll(false);
          setActiveIndex(-1);
          setOpen(Boolean(event.target.value.trim()));
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!expanded) setShowAll(true);
            setOpen(true);
            setActiveIndex((index) => {
              const count = expanded ? options.length : branches.length;
              if (!count) return -1;
              if (index < 0) return event.key === 'ArrowDown' ? 0 : count - 1;
              return (index + (event.key === 'ArrowDown' ? 1 : count - 1)) % count;
            });
          } else if (event.key === 'Enter' && expanded) {
            event.preventDefault();
            if (options[activeIndex]) choose(options[activeIndex]);
            else setOpen(false);
          } else if (event.key === 'Escape' && expanded) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          }
        }}
      />
      <button
        type="button"
        className="branch-combobox-toggle"
        aria-label="Show target branches"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          setShowAll(true);
          setActiveIndex(-1);
          setOpen(!expanded);
          input.current?.focus();
        }}
      ><span className="remote-branch-chevron" aria-hidden="true" /></button>
      {expanded ? (
        <div className="branch-combobox-options" id={listId} role="listbox" aria-label="Target branches">
          {options.map((branch, index) => (
            <div
              key={branch}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(branch)}
              ref={(element) => {
                if (index === activeIndex) element?.scrollIntoView?.({ block: 'nearest' });
              }}
            >{branch}</div>
          ))}
          {!options.length ? <div className="branch-combobox-empty">No matching branches.</div> : null}
        </div>
      ) : null}
    </div>
  );
}
