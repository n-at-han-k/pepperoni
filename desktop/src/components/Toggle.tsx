import React from "react";

export interface ToggleProps {
  checked: boolean;
  onChange(checked: boolean): void;
  label: string;
}

/** A labelled on/off switch. */
export const Toggle = ({checked, onChange, label}: ToggleProps) => (
  <label className="toggle">
    <input
      type="checkbox"
      role="switch"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
    <span className="slider" />
    {label}
  </label>
);
