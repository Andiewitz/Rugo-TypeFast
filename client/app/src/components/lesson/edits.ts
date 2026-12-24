/** Keep the cursor at a mistake until the learner edits or removes it. */
export function canApplyEdit(previous: string, next: string, target: string): boolean {
  const hasMistake = [...previous].some((character, index) => character !== target[index])
  return !hasMistake || !next.startsWith(previous) || next.length <= previous.length
}

// The visible exercise has a single, end-only caret. Keep native textarea
// selection aligned after Home, arrows, taps and select-all.
export function alignCaret(field: HTMLTextAreaElement) {
  const end = field.value.length
  if (field.selectionStart !== end || field.selectionEnd !== end) {
    field.setSelectionRange(end, end)
  }
}
