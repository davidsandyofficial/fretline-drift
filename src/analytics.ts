import { APP_CONFIG } from './config';

type GtagFn = (command: string, eventName: string, params?: Record<string, string | number | boolean>) => void;

function getGtag(): GtagFn | null {
  try {
    const parentWin = window.parent as unknown as { gtag?: GtagFn } | null;
    if (parentWin && parentWin !== (window as unknown) && typeof parentWin.gtag === 'function') {
      return parentWin.gtag;
    }
  } catch {
    // Cross-origin parent access blocked — fall back to local window
  }
  try {
    const selfWin = window as unknown as { gtag?: GtagFn };
    if (typeof selfWin.gtag === 'function') {
      return selfWin.gtag;
    }
  } catch {
    // Ignore restricted environments
  }
  return null;
}

export function trackEvent(
  eventName: string,
  params: Record<string, string | number | boolean> = {}
): void {
  const gtag = getGtag();
  if (!gtag) return;
  try {
    gtag('event', eventName, {
      ...params,
      game_version: APP_CONFIG.version,
    });
  } catch {
    // Never let telemetry errors affect gameplay
  }
}

export function accuracyBucket(accuracy: number): string {
  if (accuracy >= 95) return '95+';
  if (accuracy >= 80) return '80-94';
  if (accuracy >= 60) return '60-79';
  return '0-59';
}
