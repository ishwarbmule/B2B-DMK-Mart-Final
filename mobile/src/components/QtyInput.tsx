/** Manual quantity box — native port of the website's QtyInput: the buyer
 *  types the exact number they need (e.g. 72) instead of tapping "+" 72
 *  times. Digits only, commits on every keystroke, normalises to ≥ 1 on
 *  blur. Used on product cards, product detail and cart lines. */
import React, { useEffect, useState } from "react";
import { StyleSheet, TextInput } from "react-native";
import { C } from "./ui";

export function QtyInput({
  value,
  onCommit,
  width = 46,
  fontSize = 13,
}: {
  value: number;
  onCommit: (n: number) => void;
  width?: number;
  fontSize?: number;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));

  // keep the box in sync with the external − / + steppers, but never fight
  // the buyer while they are typing
  useEffect(() => {
    if (!editing) setDraft(String(value));
  }, [value, editing]);

  return (
    <TextInput
      value={draft}
      keyboardType="number-pad"
      maxLength={6}
      accessibilityLabel="Quantity — type the exact number you need"
      onFocus={() => {
        setEditing(true);
        setDraft(String(value));
      }}
      onChangeText={(t) => {
        const digits = t.replace(/[^0-9]/g, "").slice(0, 6);
        setDraft(digits);
        const n = parseInt(digits, 10);
        if (Number.isFinite(n) && n >= 1) onCommit(n);
      }}
      onEndEditing={() => {
        setEditing(false);
        const n = parseInt(draft, 10);
        if (!Number.isFinite(n) || n < 1) {
          setDraft("1");
          onCommit(1);
        } else {
          setDraft(String(n));
        }
      }}
      textAlign="center"
      style={[st.box, { width, fontSize }]}
    />
  );
}

const st = StyleSheet.create({
  box: {
    fontWeight: "900",
    color: C.ink,
    paddingVertical: 0,
    minHeight: 24,
  },
});
