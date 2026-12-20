/** A label in kebab case: `Today’s Note` → `todays-note`, `Copy Settings…` → `copy-settings`. */
export function settingId(label: string): string {
  return label
    .toLowerCase()
    .replace(/[’'‘]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
