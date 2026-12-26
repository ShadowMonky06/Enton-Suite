export type ApiLogDomain =
  | 'AUTH'
  | 'TENANT'
  | 'AGENCY'
  | 'TEAM'
  | 'COMPANIES'
  | 'CONTACTS'
  | 'PIPELINES'
  | 'DEALS'
  | 'ACTIVITIES'
  | 'TAGS'
  | 'SEARCH'
  | 'DASHBOARD'
  | 'INBOX'
  | 'MEDIA'
  | 'WEBHOOKS'
  | 'SETTINGS'
  | 'BRIDGE'
  | 'MODULES'
  | 'REPORTS'
  | 'CATALOG'
  | 'APPOINTMENTS'
  | 'ADDONS'
  | 'EXTENSIONS'
  | 'PROFITABILITY'
  | 'GROWTH'
  | 'WORKFLOWS'
  | 'COMMISSIONS'
  | 'BROADCASTS'
  | 'CONFIRMATIONS'
  | 'NOTIFICATIONS'
  | 'AI_SUITE'
  | 'HTTP';

export type ApiLogLevel = 'info' | 'warn' | 'error';

function emit(
  level: ApiLogLevel,
  domain: ApiLogDomain,
  event: string,
  meta?: Record<string, unknown>
): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    service: 'enton-crm-api',
    level,
    domain,
    event,
    ...(meta ?? {}),
  });

  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const apiLogger = {
  info: (domain: ApiLogDomain, event: string, meta?: Record<string, unknown>) =>
    emit('info', domain, event, meta),
  warn: (domain: ApiLogDomain, event: string, meta?: Record<string, unknown>) =>
    emit('warn', domain, event, meta),
  error: (domain: ApiLogDomain, event: string, meta?: Record<string, unknown>) =>
    emit('error', domain, event, meta),
};
