"use client";

import { M3eButton } from "@m3e/react/button";
import { M3eButtonGroup } from "@m3e/react/button-group";
import { moveButtonGroupSelection } from "@/app/components/button-group-keyboard";
import type { MessageKey } from "@/i18n/config";
import { useI18n } from "@/app/i18n/AppI18nProvider";

export function NotesModeGroup<Value extends string>({ label, value, options, onChange, size = "small" }: {
  label: MessageKey;
  size?: "small" | "medium";
  value: Value;
  options: ReadonlyArray<readonly [Value, MessageKey]>;
  onChange: (value: Value) => void;
}) {
  const { t } = useI18n();
  return (
    <M3eButtonGroup
      className="button-group notes-mode-group"
      variant="connected"
      size={size}
      role="radiogroup"
      aria-label={t(label)}
      onKeyDown={moveButtonGroupSelection}
    >
      {options.map(([option, text]) => {
        const selected = value === option;
        return (
          <M3eButton
            key={option}
            variant="tonal"
            shape="square"
            size={size}
            role="radio"
            toggle
            selected={selected}
            aria-checked={selected ? "true" : "false"}
            tabIndex={selected ? 0 : -1}
            onBeforeInput={(event) => { if (selected) event.preventDefault(); }}
            onClick={() => onChange(option)}
          >
            <span>{t(text)}</span>
          </M3eButton>
        );
      })}
    </M3eButtonGroup>
  );
}
