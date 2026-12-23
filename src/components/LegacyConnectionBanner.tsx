/**
 * Diagnostic & read-only banner permanently disabled from the UI.
 * Kept as a no-op export to preserve module compatibility without creating or deleting routes/pages.
 */
export function LegacyConnectionBanner(_props?: { isOwner?: boolean }) {
  return null;
}
