/** The modifier key of keyboard shortcuts on this computer: ⌘ on Apple, else Ctrl. */
export const modifierKey = /Mac|iPhone|iPad/.test(navigator.userAgent)
  ? "⌘"
  : "Ctrl";
