import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, X } from "lucide-react";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectFieldProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  title?: string;
  ariaLabel?: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  leadingIcon?: React.ReactNode;
}

export const SelectField: React.FC<SelectFieldProps> = ({
  value,
  onChange,
  options,
  title,
  ariaLabel,
  placeholder = "请选择",
  className = "field-select",
  disabled = false,
  leadingIcon,
}) => {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const activeOptionRef = useRef<HTMLButtonElement>(null);

  const selected = options.find((opt) => opt.value === value);
  const displayLabel = selected ? selected.label : placeholder;
  const sheetTitle = title || ariaLabel || "请选择";

  useEffect(() => {
    if (!open) return;
    const el = dialogRef.current;
    if (!el) return;
    if (!el.open) {
      el.showModal();
    }
    activeOptionRef.current?.scrollIntoView({ block: "nearest" });
    return () => {
      if (el.open) el.close();
    };
  }, [open]);

  const close = () => setOpen(false);

  const handleSelect = (opt: SelectOption) => {
    if (opt.disabled) return;
    setOpen(false);
    if (opt.value !== value) {
      onChange(opt.value);
    }
  };

  return (
    <>
      <button
        type="button"
        className={`edca-select-trigger ${className}`.trim()}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel || title}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {leadingIcon && <span className="edca-select-lead">{leadingIcon}</span>}
        <span className="edca-select-value">{displayLabel}</span>
        <ChevronDown size={15} className="edca-select-chevron" aria-hidden="true" />
      </button>

      {open &&
        createPortal(
          <dialog
            ref={dialogRef}
            className="mc-sheet edca-select-sheet"
            aria-label={sheetTitle}
            onCancel={(e) => {
              e.preventDefault();
              close();
            }}
            onClick={(e) => {
              if (e.target === dialogRef.current) close();
            }}
          >
            <section>
              <header>
                <strong>{sheetTitle}</strong>
                <button type="button" aria-label="关闭" onClick={close}>
                  <X size={18} />
                </button>
              </header>
              <div className="edca-select-list" role="listbox" aria-label={sheetTitle}>
                {options.map((opt) => {
                  const isActive = opt.value === value;
                  return (
                    <button
                      key={opt.value}
                      ref={isActive ? activeOptionRef : undefined}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      disabled={opt.disabled}
                      className={`edca-select-opt ${isActive ? "active" : ""}`}
                      onClick={() => handleSelect(opt)}
                    >
                      <span className="edca-select-opt-label">{opt.label}</span>
                      <span className="edca-select-opt-mark" aria-hidden="true">
                        {isActive && <Check size={17} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          </dialog>,
          document.body
        )}
    </>
  );
};
