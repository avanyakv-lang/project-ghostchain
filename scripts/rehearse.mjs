// Run the same live judge flow as the dashboard regression, retaining screenshots.
process.env.GHOSTCHAIN_CAPTURE ??=
  process.env.GHOSTCHAIN_REHEARSAL_DIR ?? 'reports/rehearsal'
await import('./check-dashboard.mjs')
