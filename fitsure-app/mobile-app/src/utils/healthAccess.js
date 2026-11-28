// Which of the essential health metrics the phone is sharing, judged from what the native app reports.

export const ESSENTIAL_METRICS = [
  { metric: 'steps', icon: 'directions_walk', label: 'Steps' },
  { metric: 'heart_rate', icon: 'cardiology', label: 'Heart rate' },
  { metric: 'distance', icon: 'route', label: 'Distance' },
];

/** Metrics the member has switched on. Empty until the native app reports that access is granted. */
export function enabledMetrics(telemetry) {
  const sharing = Boolean(telemetry?.permissionGranted || telemetry?.healthAuthorized);
  if (!sharing) return [];
  const today = telemetry?.today;
  return ESSENTIAL_METRICS.map((e) => e.metric).filter((metric) => {
    if (metric === 'heart_rate') return today?.heartRate != null;
    if (metric === 'distance') return today?.distanceM != null;
    return true;
  });
}

/** True once the native app has told us anything about health access (so we are not still waiting). */
export const hasHealthReport = (telemetry) => telemetry?.healthStatus !== undefined;
